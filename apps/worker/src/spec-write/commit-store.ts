import {
  type PrismaClient,
  type TenantClient,
  type TenantTx,
  withOrganization,
  withTenantIsolation,
} from "@koklo/db";
import { isRecord } from "../job-support.ts";
import type { SpecTree } from "../webhook/tree-blobs.ts";

/** Maillon provisoire de la chaîne : l'instantané d'un lot appliqué, pas encore commité. */
export interface PendingLink {
  readonly snapshotId: string;
  readonly batchId: string;
}

/** Les lots appliqués d'une branche, du plus ancien au plus récent, et l'instantané commité sur lequel ils reposent. */
export interface PendingChain {
  readonly headId: string;
  /** Premier ancêtre non provisoire ; `null` : chaîne rompue (parent purgé), le rejeu repart de la tête commitée. */
  readonly base: { readonly id: string; readonly commitSha: string } | null;
  readonly pending: readonly PendingLink[];
}

/** Branche d'un dépôt dans son organisation : la portée de toute lecture ou écriture de ce fichier. */
export interface BranchScope {
  readonly organizationId: string;
  readonly repoId: string;
  readonly branch: string;
}

/** Ce que `finalize` écrit pour un commit réussi. */
export interface Finalization {
  readonly sha: string;
  /** Dernier instantané provisoire du groupe : il devient (ou rejoint) l'instantané du commit. */
  readonly lastSnapshotId: string;
  /** Instantanés provisoires précédents du groupe, purgés. */
  readonly intermediateIds: readonly string[];
  readonly committedIds: readonly string[];
  /** Lots dont le tag de version existe déjà sur un autre commit : réglés en conflit malgré le commit. */
  readonly conflictIds: readonly string[];
}

const MAX_CHAIN = 500;

const treeOfJson = (value: unknown): SpecTree | null =>
  isRecord(value) && Object.values(value).every((sha) => typeof sha === "string")
    ? (value as SpecTree)
    : null;

interface SnapshotLink {
  id: string;
  commitSha: string | null;
  pending: boolean;
  batchId: string | null;
  parentSnapshotId: string | null;
}

/**
 * Accès base du commit groupé (TK-143) : chaîne des lots appliqués, arbres, remise de la tête de travail sur la tête
 * commitée et règlement d'un commit. Tout passe par le client multi-tenant sous `withOrganization`.
 */
export class CommitStore {
  private readonly client: TenantClient;

  constructor(raw: PrismaClient) {
    this.client = withTenantIsolation(raw);
  }

  private inOrg<T>(scope: BranchScope, work: () => Promise<T>): Promise<T> {
    return withOrganization(scope.organizationId, work);
  }

  /** Les lots appliqués de la branche : on remonte de la tête de travail tant que les instantanés sont provisoires. */
  async chain(scope: BranchScope): Promise<PendingChain | null> {
    return this.inOrg(scope, async () => {
      const head = await this.client.specHead.findFirst({
        where: { repoId: scope.repoId, branch: scope.branch },
        select: { snapshotId: true },
      });
      if (!head) return null;
      return this.walk(head.snapshotId);
    });
  }

  /** Remonte les parents depuis la tête de travail jusqu'au premier instantané commité (ou à la fin de la chaîne). */
  private async walk(headId: string): Promise<PendingChain> {
    const pending: PendingLink[] = [];
    let next: string | null = headId;
    while (next !== null && pending.length < MAX_CHAIN) {
      const row: SnapshotLink | null = await this.linkOf(next);
      if (!row) break;
      if (!row.pending || row.commitSha !== null) {
        const base = row.commitSha === null ? null : { id: row.id, commitSha: row.commitSha };
        return { headId, base, pending: pending.reverse() };
      }
      if (row.batchId === null) break;
      pending.push({ snapshotId: row.id, batchId: row.batchId });
      next = row.parentSnapshotId;
    }
    return { headId, base: null, pending: pending.reverse() };
  }

  private linkOf(id: string): Promise<SnapshotLink | null> {
    return this.client.specSnapshot.findFirst({
      where: { id },
      select: { id: true, commitSha: true, pending: true, batchId: true, parentSnapshotId: true },
    });
  }

  /** Arbre d'un instantané, `null` s'il n'en a pas. */
  async treeOf(scope: BranchScope, snapshotId: string): Promise<SpecTree | null> {
    const row = await this.inOrg(scope, () =>
      this.client.specSnapshot.findFirst({ where: { id: snapshotId }, select: { files: true } }),
    );
    return treeOfJson(row?.files ?? null);
  }

  /** Lots `applied` de la branche, par ordre d'enfilage : ce qu'il reste à commiter. */
  async appliedIds(scope: BranchScope): Promise<string[]> {
    const rows = await this.inOrg(scope, () =>
      this.client.specWriteBatch.findMany({
        where: { repoId: scope.repoId, branch: scope.branch, status: "applied" },
        select: { id: true },
        orderBy: [{ enqueuedAt: "asc" }, { id: "asc" }],
      }),
    );
    return rows.map((row) => row.id);
  }

  /**
   * Remet la tête de travail sur la tête commitée : les instantanés provisoires de la chaîne sont purgés. Rend les lots
   * `applied` de la chaîne (puis ceux de la base qui n'y figurent pas), du plus ancien au plus récent, à rejouer. Une seule
   * transaction : un `spec-apply` concurrent voit la tête bouger (`HeadMovedError`) et rejoue.
   */
  async reset(scope: BranchScope): Promise<string[]> {
    return this.inOrg(scope, () =>
      this.client.$transaction(async (tx) => {
        const head = await tx.specHead.findFirst({
          where: { repoId: scope.repoId, branch: scope.branch },
          select: { snapshotId: true, committedSnapshotId: true },
        });
        if (!head?.committedSnapshotId) return [];
        const ordered = await this.pendingOf(tx, head.snapshotId);
        await tx.specHead.updateMany({
          where: { repoId: scope.repoId, branch: scope.branch },
          data: { snapshotId: head.committedSnapshotId },
        });
        await tx.specSnapshot.deleteMany({ where: { id: { in: ordered.snapshotIds } } });
        const applied = await tx.specWriteBatch.findMany({
          where: { repoId: scope.repoId, branch: scope.branch, status: "applied" },
          select: { id: true },
          orderBy: [{ enqueuedAt: "asc" }, { id: "asc" }],
        });
        const known = new Set(ordered.batchIds);
        const open = new Set(applied.map((row) => row.id));
        return [
          ...ordered.batchIds.filter((id) => open.has(id)),
          ...[...open].filter((id) => !known.has(id)),
        ];
      }),
    );
  }

  private async pendingOf(
    tx: TenantTx,
    headId: string,
  ): Promise<{ snapshotIds: string[]; batchIds: string[] }> {
    const snapshotIds: string[] = [];
    const batchIds: string[] = [];
    let next: string | null = headId;
    while (next !== null && snapshotIds.length < MAX_CHAIN) {
      const row: {
        pending: boolean;
        batchId: string | null;
        parentSnapshotId: string | null;
      } | null = await tx.specSnapshot.findFirst({
        where: { id: next },
        select: { pending: true, batchId: true, parentSnapshotId: true },
      });
      if (!row?.pending) break;
      snapshotIds.push(next);
      if (row.batchId !== null) batchIds.unshift(row.batchId);
      next = row.parentSnapshotId;
    }
    return { snapshotIds, batchIds };
  }

  /**
   * Règle un commit réussi, en une transaction : le dernier instantané du groupe devient celui du commit (ou, si le webhook
   * l'a déjà indexé, lui cède sa place : enfants, tête de travail et lots pointent vers l'existant), les instantanés
   * intermédiaires sont purgés, la tête commitée avance, les lots passent `committed` (ou `conflict` pour un tag pris).
   */
  async finalize(scope: BranchScope, done: Finalization): Promise<void> {
    await this.inOrg(scope, () =>
      this.client.$transaction(async (tx) => {
        const existing = await tx.specSnapshot.findFirst({
          where: { repoId: scope.repoId, commitSha: done.sha, status: "ready" },
          select: { id: true },
        });
        let finalId = done.lastSnapshotId;
        if (existing && existing.id !== done.lastSnapshotId) {
          finalId = existing.id;
          await tx.specSnapshot.updateMany({
            where: { parentSnapshotId: done.lastSnapshotId },
            data: { parentSnapshotId: existing.id },
          });
          await tx.specHead.updateMany({
            where: { repoId: scope.repoId, branch: scope.branch, snapshotId: done.lastSnapshotId },
            data: { snapshotId: existing.id },
          });
          await tx.specSnapshot.deleteMany({ where: { id: done.lastSnapshotId } });
        } else {
          await tx.specSnapshot.updateMany({
            where: { id: done.lastSnapshotId },
            data: { commitSha: done.sha, pending: false },
          });
        }
        await tx.specSnapshot.deleteMany({ where: { id: { in: [...done.intermediateIds] } } });
        await tx.specHead.updateMany({
          where: { repoId: scope.repoId, branch: scope.branch },
          data: { committedSnapshotId: finalId },
        });
        const now = new Date();
        await tx.specWriteBatch.updateMany({
          where: { id: { in: [...done.committedIds] }, status: { in: ["applied", "committing"] } },
          data: { status: "committed", commitSha: done.sha, committedAt: now },
        });
        await tx.specWriteBatch.updateMany({
          where: { id: { in: [...done.conflictIds] }, status: { in: ["applied", "committing"] } },
          data: { status: "conflict", errorCode: "write_conflict" },
        });
      }),
    );
  }
}
