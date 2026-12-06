import { withOrganization } from "@koklo/db";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.module.ts";
import { isIdeaOperation } from "../idea/idea-batch.ts";
import { carrierFilter } from "../repo/prisma-repo.repository.ts";
import { isMigrationOperation } from "../spec-migration/migration-batch.ts";

/** Mises en page (Données, Architecture) : un lot sans cible, jamais de numéro attribué. */
const isLayoutOperation = (kind: string): boolean =>
  kind === "layout.save" || kind === "architecture.layout.save";

import { isUniqueViolation, orNotFound, validation } from "../tracker/api-errors.ts";
import { recordAudit } from "../tracker/audit.ts";
import { ProjectTransactions, type Tx } from "../tracker/project-transactions.ts";
import type { ProjectScope } from "../tracker/scope.ts";
import { sameContent } from "./batch-content.ts";
import type {
  BatchRecord,
  CreateOutcome,
  PreparedBatch,
  SpecBatchPlan,
  SpecBatchRepository,
} from "./spec-batch.repository.ts";
import type { SpecGitTarget } from "./spec-head-paths.ts";
import { createdSpecId } from "./spec-ids.ts";

const WITH_OPERATIONS = { operations: { orderBy: { position: "asc" as const } } };

interface Row {
  id: string;
  repoId: string;
  branch: string;
  status: BatchRecord["status"];
  idempotencyKey: string;
  baseSha: string | null;
  commitSha: string | null;
  errorCode: string | null;
  report: unknown;
  message: string | null;
  enqueuedAt: Date;
  committedAt: Date | null;
  operations: { position: number; kind: string; targetSpecId: string | null; payload: unknown }[];
}

const recordOf = (row: Row): BatchRecord => ({
  id: row.id,
  repoId: row.repoId,
  branch: row.branch,
  status: row.status,
  idempotencyKey: row.idempotencyKey,
  baseSha: row.baseSha,
  commitSha: row.commitSha,
  errorCode: row.errorCode,
  report: row.report,
  message: row.message,
  enqueuedAt: row.enqueuedAt,
  committedAt: row.committedAt,
  operations: row.operations.map((operation) => ({
    position: operation.position,
    kind: operation.kind,
    specId: operation.targetSpecId,
    payload: operation.payload,
  })),
});

const rowByKey = (tx: Tx, scope: ProjectScope, idempotencyKey: string) =>
  tx.specWriteBatch.findFirst({
    where: { projectId: scope.projectId, idempotencyKey },
    include: WITH_OPERATIONS,
  });

/** Lots du projet en échec (`failed`, `conflict`, terminaux) qui tiennent l'une de ces propositions (TK-114e, B673). */
async function failedLocks(tx: Tx, scope: ProjectScope, ids: readonly string[]): Promise<string[]> {
  const held = await tx.agentProposal.findMany({
    where: { id: { in: [...ids] }, projectId: scope.projectId, appliedBatchId: { not: null } },
    select: { appliedBatchId: true },
  });
  const locks = [...new Set(held.map((row) => row.appliedBatchId ?? ""))];
  if (locks.length === 0) return [];
  const failed = await tx.specWriteBatch.findMany({
    where: {
      id: { in: locks },
      projectId: scope.projectId,
      status: { in: ["failed", "conflict"] },
    },
    select: { id: true },
  });
  return failed.map((row) => row.id);
}

/**
 * Propositions du projet, acceptées, libres ou tenues par un lot du projet en échec, mises à jour en une requête : le compte
 * doit être exact (tout ou rien). Une course entre deux lots sur la même proposition est tranchée par la condition de
 * l'écriture : le second ne trouve plus la proposition libre ni tenue par le lot en échec.
 */
async function claimProposals(
  tx: Tx,
  scope: ProjectScope,
  ids: readonly string[],
  data: {
    appliedBatchId: string | null;
    status?: "pending" | "rejected";
    discardReason?: "already_present";
  },
): Promise<void> {
  if (ids.length === 0) return;
  const failed = await failedLocks(tx, scope, ids);
  const where = {
    id: { in: [...ids] },
    projectId: scope.projectId,
    status: "accepted",
    OR: [
      { appliedBatchId: null },
      ...(failed.length === 0 ? [] : [{ appliedBatchId: { in: failed } }]),
    ],
  };
  const claimed = await tx.agentProposal.updateMany({ where, data });
  if (claimed.count !== ids.length) {
    throw validation(
      "proposalIds",
      "Chaque proposition doit être acceptée, du projet et pas déjà appliquée.",
    );
  }
}

/**
 * Preuve serveur que les opérations viennent de propositions acceptées (TK-99a) : chacune est du projet, `accepted`, pas
 * déjà appliquée ou tenue par un lot du projet en échec (rejeu, TK-114e, B673 ; le lot échoué reste en base) ; elle reçoit
 * le lot dans la transaction de l'enfilage.
 */
const applyProposals = (tx: Tx, scope: ProjectScope, batchId: string, ids: readonly string[]) =>
  claimProposals(tx, scope, ids, { appliedBatchId: batchId });

/** Propositions écartées par la pré-vérification (TK-114e, B672) : « à relire », sans ligne de décision. */
const returnProposals = (tx: Tx, scope: ProjectScope, ids: readonly string[]) =>
  claimProposals(tx, scope, ids, { appliedBatchId: null, status: "pending" });

/** Propositions écartées déjà présentes dans la spec (TK-114g, B698) : rejetées, terminal, sans ligne de décision. */
const settlePresent = (tx: Tx, scope: ProjectScope, ids: readonly string[]) =>
  claimProposals(tx, scope, ids, {
    appliedBatchId: null,
    status: "rejected",
    discardReason: "already_present",
  });

/** Écartées d'un enregistrement pré-vérifié : remises à relire, puis déjà présentes. */
async function setAside(
  tx: Tx,
  scope: ProjectScope,
  toReview: readonly string[],
  present: readonly string[],
): Promise<void> {
  await returnProposals(tx, scope, toReview);
  await settlePresent(tx, scope, present);
}

@Injectable()
export class PrismaSpecBatchRepository implements SpecBatchRepository {
  constructor(
    @Inject(ProjectTransactions) private readonly transactions: ProjectTransactions,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  plan(scope: ProjectScope): Promise<SpecBatchPlan> {
    return this.transactions.run(scope, async (tx) => {
      const repo = orNotFound(
        await tx.projectRepo.findFirst({
          where: { projectId: scope.projectId, ...carrierFilter },
          select: { id: true, defaultBranch: true },
        }),
      );
      return { repoId: repo.id, defaultBranch: repo.defaultBranch };
    });
  }

  async create(
    scope: ProjectScope,
    role: string,
    plan: SpecBatchPlan,
    batch: PreparedBatch,
  ): Promise<CreateOutcome> {
    try {
      return await this.transactions.run(scope, async (tx) => {
        const known = await this.known(tx, scope, batch);
        return known ?? { kind: "created", batch: await this.insert(tx, scope, role, plan, batch) };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Course entre deux soumissions de la même clé : l'unicité a tranché, on relit le gagnant.
      const known = await this.transactions.run(scope, (tx) => this.known(tx, scope, batch));
      if (!known) throw error;
      return known;
    }
  }

  find(scope: ProjectScope, batchId: string): Promise<BatchRecord | null> {
    return this.transactions.run(scope, async (tx) => {
      const row = await tx.specWriteBatch.findFirst({
        where: { id: batchId, projectId: scope.projectId },
        include: WITH_OPERATIONS,
      });
      return row ? recordOf(row) : null;
    });
  }

  countOpen(scope: ProjectScope): Promise<number> {
    return withOrganization(scope.organizationId, () =>
      this.database.client.specWriteBatch.count({
        where: { projectId: scope.projectId, status: { in: ["queued", "applied", "committing"] } },
      }),
    );
  }

  poll(scope: ProjectScope, batchId: string): Promise<BatchRecord | null> {
    return withOrganization(scope.organizationId, async () => {
      const row = await this.database.client.specWriteBatch.findFirst({
        where: { id: batchId, projectId: scope.projectId },
        include: WITH_OPERATIONS,
      });
      return row ? recordOf(row) : null;
    });
  }

  findByKey(scope: ProjectScope, idempotencyKey: string): Promise<BatchRecord | null> {
    return this.transactions.run(scope, async (tx) => {
      const row = await rowByKey(tx, scope, idempotencyKey);
      return row ? recordOf(row) : null;
    });
  }

  gitTarget(scope: ProjectScope): Promise<SpecGitTarget> {
    return this.transactions.run(scope, async (tx) => {
      const repo = orNotFound(
        await tx.projectRepo.findFirst({
          where: { projectId: scope.projectId, ...carrierFilter },
          select: { name: true, ownerLogin: true, specPath: true, installationId: true },
        }),
      );
      const installation = await tx.providerInstallation.findFirst({
        where: { id: repo.installationId },
      });
      return {
        specPath: repo.specPath,
        repoName: repo.name,
        owner: { kind: installation?.ownerKind ?? "organization", login: repo.ownerLogin },
        installation: {
          id: installation?.id ?? "",
          externalId: installation?.externalId ?? "",
          active: installation?.status === "active",
        },
      };
    });
  }

  workingPaths(scope: ProjectScope, branch: string): Promise<string[] | null> {
    return this.transactions.run(scope, async (tx) => {
      const head = await tx.specHead.findFirst({
        where: { branch, repo: { projectId: scope.projectId, ...carrierFilter } },
        select: { snapshot: { select: { files: true } } },
      });
      const files = head?.snapshot.files;
      return files !== null &&
        files !== undefined &&
        typeof files === "object" &&
        !Array.isArray(files)
        ? Object.keys(files)
        : null;
    });
  }

  returnToReview(
    scope: ProjectScope,
    toReview: readonly string[],
    present: readonly string[],
  ): Promise<void> {
    return this.transactions.run(scope, (tx) => setAside(tx, scope, toReview, present));
  }

  /** Le lot déjà enregistré sous cette clé : rejeu à l'identique, ou clé réutilisée avec un autre contenu. */
  private async known(
    tx: Tx,
    scope: ProjectScope,
    batch: PreparedBatch,
  ): Promise<CreateOutcome | null> {
    const row = await rowByKey(tx, scope, batch.idempotencyKey);
    if (!row) return null;
    const record = recordOf(row);
    return sameContent(record, batch)
      ? { kind: "replayed", batch: record }
      : { kind: "reused", batchId: record.id };
  }

  /** Lot, opérations, identifiants des créations (compteurs du projet, `RL-` et `P-` d'après le texte) et audit : tout ou rien. */
  private async insert(
    tx: Tx,
    scope: ProjectScope,
    role: string,
    plan: SpecBatchPlan,
    batch: PreparedBatch,
  ): Promise<BatchRecord> {
    const { organizationId, projectId, userId } = scope;
    const row = await tx.specWriteBatch.create({
      data: {
        organizationId,
        projectId,
        repoId: plan.repoId,
        branch: batch.branch,
        authorUserId: userId,
        authorRole: role,
        idempotencyKey: batch.idempotencyKey,
        baseSha: batch.baseSha,
        message: batch.message,
        status: "queued",
      },
    });
    const operations = [];
    for (const [index, operation] of batch.operations.entries()) {
      // Les opérations de l'espace Idée, de migration et de mise en page ne ciblent aucun élément : aucun F-nnn (compteur intact).
      const targetSpecId =
        isIdeaOperation(operation.kind) ||
        isMigrationOperation(operation.kind) ||
        isLayoutOperation(operation.kind)
          ? null
          : (operation.specId ?? (await createdSpecId(tx, scope, operation)));
      operations.push({
        organizationId,
        batchId: row.id,
        position: index + 1,
        kind: operation.kind,
        targetSpecId,
        payload: operation.payload as object,
      });
    }
    await tx.specWriteOperation.createMany({ data: operations });
    await setAside(tx, scope, batch.returnedProposalIds ?? [], batch.presentProposalIds ?? []);
    await applyProposals(tx, scope, row.id, batch.proposalIds ?? []);
    await recordAudit(tx, scope, {
      action: "spec.batch.submit",
      targetKind: "spec_batch",
      targetId: row.id,
    });
    return recordOf({ ...row, operations });
  }
}
