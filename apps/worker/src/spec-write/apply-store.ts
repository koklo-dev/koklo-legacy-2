import {
  type PrismaClient,
  type TenantClient,
  withOrganization,
  withTenantIsolation,
} from "@koklo/db";
import { isRecord } from "../job-support.ts";
import type { IndexRows } from "../webhook/index-rows.ts";
import { insertBlobs, insertEntities } from "../webhook/index-writer.ts";
import type { SpecBlobRow, SpecTree } from "../webhook/tree-blobs.ts";
import type { Target } from "../webhook/types.ts";
import type { LoadedBatch, StoredReport } from "./types.ts";

/** Instantané de la tête de travail d'une branche, tel que lu en base. */
export interface HeadState {
  readonly snapshotId: string;
  readonly commitSha: string | null;
  readonly batchId: string | null;
  /** Arbre de la spec (B894) ; `null` : instantané indexé avant l'arbre, à compléter. */
  readonly tree: SpecTree | null;
  /** SHA du dernier commit connu de la branche (tête commitée), pour relire un fichier sans blob. */
  readonly committedSha: string | null;
}

/** Maillon de la chaîne des instantanés (du plus récent au plus ancien) : de quoi calculer la péremption (B890). */
export interface ChainNode {
  readonly commitSha: string | null;
  readonly batchId: string | null;
}

/** La tête de travail a bougé pendant l'application (webhook, autre écriture) : le job rejoue. */
export class HeadMovedError extends Error {
  constructor() {
    super("spec-apply: la tête de travail a bougé");
    this.name = "HeadMovedError";
  }
}

const MAX_CHAIN = 200;
const BLOB_CHUNK = 500;

const treeOfJson = (value: unknown): SpecTree | null =>
  isRecord(value) && Object.values(value).every((sha) => typeof sha === "string")
    ? (value as SpecTree)
    : null;

/** Ce qu'il faut écrire pour un lot appliqué : l'instantané provisoire, sa tête de travail, le lot `applied`. */
export interface ProvisionalWrite {
  readonly expectedHeadId: string;
  readonly tree: SpecTree;
  readonly blobs: readonly SpecBlobRow[];
  readonly rows: IndexRows;
  readonly report: StoredReport | undefined;
  /** Statut attendu du lot : `queued` à l'application, `applied` au rejeu après une tête étrangère. */
  readonly from: "queued" | "applied";
}

/**
 * Accès base de `spec-apply` : tête de travail, chaîne des instantanés, blobs, et l'écriture atomique de l'instantané
 * provisoire. Tout passe par le client multi-tenant sous `withOrganization` (isolation par organisation).
 */
export class ApplyStore {
  private readonly raw: PrismaClient;

  private readonly client: TenantClient;

  constructor(raw: PrismaClient) {
    this.raw = raw;
    this.client = withTenantIsolation(raw);
  }

  /** La tête de travail de la branche du lot, `null` si la branche n'a jamais été indexée. */
  async head(batch: LoadedBatch): Promise<HeadState | null> {
    const row = await withOrganization(batch.organizationId, () =>
      this.client.specHead.findFirst({
        where: { repoId: batch.repo.id, branch: batch.branch },
        include: {
          snapshot: { select: { id: true, commitSha: true, batchId: true, files: true } },
          committedSnapshot: { select: { commitSha: true } },
        },
      }),
    );
    if (!row) return null;
    return {
      snapshotId: row.snapshot.id,
      commitSha: row.snapshot.commitSha,
      batchId: row.snapshot.batchId,
      tree: treeOfJson(row.snapshot.files),
      committedSha: row.committedSnapshot?.commitSha ?? null,
    };
  }

  /** Les instantanés de la tête vers leurs parents, jusqu'à `until` maillons ou la racine de la chaîne. */
  async chain(batch: LoadedBatch, headId: string): Promise<ChainNode[]> {
    const nodes: ChainNode[] = [];
    let next: string | null = headId;
    while (next !== null && nodes.length < MAX_CHAIN) {
      const id: string = next;
      const row = await withOrganization(batch.organizationId, () =>
        this.client.specSnapshot.findFirst({
          where: { id },
          select: { commitSha: true, batchId: true, parentSnapshotId: true },
        }),
      );
      if (!row) break;
      nodes.push({ commitSha: row.commitSha, batchId: row.batchId });
      next = row.parentSnapshotId;
    }
    return nodes;
  }

  /** Auteurs (utilisateur de la session) des lots donnés ; `null` : utilisateur supprimé. */
  async authorsOf(batch: LoadedBatch, batchIds: readonly string[]): Promise<(string | null)[]> {
    if (batchIds.length === 0) return [];
    const rows = await withOrganization(batch.organizationId, () =>
      this.client.specWriteBatch.findMany({
        where: { id: { in: [...batchIds] }, repoId: batch.repo.id },
        select: { authorUserId: true },
      }),
    );
    return rows.map((row) => row.authorUserId);
  }

  /** Contenu des blobs du dépôt du lot, par sha ; un sha inconnu est absent du résultat. */
  async blobs(batch: LoadedBatch, shas: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (let start = 0; start < shas.length; start += BLOB_CHUNK) {
      const rows = await withOrganization(batch.organizationId, () =>
        this.client.specBlob.findMany({
          where: { repoId: batch.repo.id, sha: { in: shas.slice(start, start + BLOB_CHUNK) } },
          select: { sha: true, content: true },
        }),
      );
      for (const row of rows) found.set(row.sha, row.content);
    }
    return found;
  }

  /** Cible webhook du dépôt du lot (installation et dépôt relus en base), pour compléter l'arbre par `indexBranch`. */
  async target(batch: LoadedBatch): Promise<Target | null> {
    const repo = await this.raw.projectRepo.findUnique({
      where: { id: batch.repo.id },
      include: { installation: true },
    });
    if (!repo) return null;
    const { installation } = repo;
    return {
      installation: {
        id: installation.id,
        organizationId: installation.organizationId,
        externalId: installation.externalId,
        status: installation.status,
        ownerKind: installation.ownerKind,
        ownerLogin: installation.ownerLogin,
      },
      repo: {
        id: repo.id,
        projectId: repo.projectId,
        name: repo.name,
        ownerLogin: repo.ownerLogin,
        role: repo.role,
        specPath: repo.specPath,
      },
    };
  }

  /**
   * Une transaction, sans appel réseau : instantané provisoire (arbre, entités, jointures), blobs nouveaux, tête de
   * travail déplacée vers lui SI elle n'a pas bougé, lot `applied`. Tout ou rien ; la tête commitée n'est pas touchée.
   */
  async applyProvisional(batch: LoadedBatch, write: ProvisionalWrite): Promise<void> {
    const { organizationId } = batch;
    const repoId = batch.repo.id;
    await withOrganization(organizationId, () =>
      this.client.$transaction(
        async (tx) => {
          const now = new Date();
          const snapshot = await tx.specSnapshot.create({
            data: {
              organizationId,
              repoId,
              commitSha: null,
              status: "ready",
              indexedAt: now,
              entitiesIndexedAt: now,
              files: write.tree,
              pending: true,
              batchId: batch.id,
              parentSnapshotId: write.expectedHeadId,
            },
            select: { id: true },
          });
          await insertEntities(tx, organizationId, snapshot.id, write.rows);
          await insertBlobs(tx, { organizationId, repoId }, write.blobs);
          const moved = await tx.specHead.updateMany({
            where: { repoId, branch: batch.branch, snapshotId: write.expectedHeadId },
            data: { snapshotId: snapshot.id },
          });
          if (moved.count !== 1) throw new HeadMovedError();
          const applied = await tx.specWriteBatch.updateMany({
            where: { id: batch.id, status: write.from },
            data: write.report
              ? { status: "applied", report: write.report as object }
              : { status: "applied" },
          });
          // Lot déjà réglé (rejeu d'un job) : rien n'est écrit, la transaction est annulée.
          if (applied.count !== 1) throw new Error("spec-apply: lot déjà réglé");
        },
        { timeout: 30_000 },
      ),
    );
  }
}
