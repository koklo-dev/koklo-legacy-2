import {
  Prisma,
  raiseCounterTo,
  type TenantClient,
  type TenantTx,
  withOrganization,
} from "@koklo/db";
import type { ParsedSpec, SpecFile } from "@koklo/schema";
import {
  adrCounterOf,
  featureCounterOf,
  type IndexRows,
  nfrCounterOf,
  rowsOf,
  ruleCounterOf,
  threatCounterOf,
} from "./index-rows.ts";
import type { SpecBlobRow, SpecTree } from "./tree-blobs.ts";
import type { Target } from "./types.ts";

/** Une transaction d'écriture d'index dure quelques requêtes en lot, sans réseau : 30 s au plus. */
const TRANSACTION_TIMEOUT_MS = 30_000;
/** Lignes par `createMany` : reste sous la limite de paramètres liés d'une requête. */
const CHUNK = 1000;

/** Ce qu'il faut écrire pour un commit : un snapshot lisible avec ses entités, ou un snapshot en échec. */
export type SnapshotWrite =
  | {
      readonly status: "ready";
      readonly spec: ParsedSpec;
      /** Parcours `design/flows/P-*.json` lus (JSON brut, sans schéma) : indexés comme entités. */
      readonly flows?: readonly SpecFile[];
      /** Arbre de la tête et blobs des fichiers lus (TK-143, B894) ; absents : instantané sans arbre. */
      readonly tree?: SpecTree;
      readonly blobs?: readonly SpecBlobRow[];
    }
  | { readonly status: "failed"; readonly errorCode: string };

export interface WriteResult {
  /** Plus grand `F-nnn` relevé dans le compteur, s'il y en avait un. */
  readonly counterRaisedTo: number | undefined;
  /** Identifiants `F-nnn` trop grands, indexés mais écartés du compteur. */
  readonly counterSkipped: number;
}

const chunks = <T>(rows: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let start = 0; start < rows.length; start += CHUNK)
    out.push(rows.slice(start, start + CHUNK));
  return out;
};

/**
 * Mise à jour de la tête d'une branche indexée depuis le fournisseur : la tête commitée avance toujours ; la tête de travail
 * ne recule jamais tant qu'un lot `applied` n'est pas commité (TK-143) : ses lots sont au-dessus de ce commit.
 */
export async function headUpdate(
  tx: TenantTx,
  key: { repoId: string; branch: string },
  snapshotId: string,
): Promise<{ snapshotId?: string; committedSnapshotId: string }> {
  const open = await tx.specWriteBatch.count({ where: { ...key, status: "applied" } });
  return open > 0
    ? { committedSnapshotId: snapshotId }
    : { snapshotId, committedSnapshotId: snapshotId };
}

/** `INSERT … ON CONFLICT DO NOTHING` des blobs d'un dépôt : un même contenu n'est stocké qu'une fois. */
export async function insertBlobs(
  tx: TenantTx,
  key: { organizationId: string; repoId: string },
  blobs: readonly SpecBlobRow[],
): Promise<void> {
  for (const part of chunks(blobs)) {
    await tx.specBlob.createMany({
      data: part.map((blob) => ({ ...key, ...blob })),
      skipDuplicates: true,
    });
  }
}

export async function insertEntities(
  tx: TenantTx,
  organizationId: string,
  snapshotId: string,
  rows: IndexRows,
): Promise<void> {
  const scoped = <T extends object>(row: T) => ({ ...row, organizationId });
  for (const part of chunks(rows.features)) {
    await tx.specFeature.createMany({
      data: part.map((row) => scoped({ ...row, snapshotId })),
    });
  }
  for (const part of chunks(rows.criteria)) {
    await tx.specCriterion.createMany({ data: part.map(scoped) });
  }
  for (const part of chunks(rows.tableLinks)) {
    await tx.specFeatureTable.createMany({ data: part.map(scoped) });
  }
  for (const part of chunks(rows.endpointLinks)) {
    await tx.specFeatureEndpoint.createMany({ data: part.map(scoped) });
  }
  for (const part of chunks(rows.tables)) {
    await tx.specTable.createMany({ data: part.map((row) => scoped({ ...row, snapshotId })) });
  }
  for (const part of chunks(rows.endpoints)) {
    await tx.specEndpoint.createMany({ data: part.map((row) => scoped({ ...row, snapshotId })) });
  }
  for (const part of chunks(rows.entities)) {
    await tx.specEntity.createMany({
      data: part.map((row) => scoped({ ...row, data: row.data as object, snapshotId })),
    });
  }
}

/** Compteurs du projet relevés depuis les identifiants de la spec indexée ; `feature` en tête. */
const COUNTERS = [
  ["feature", featureCounterOf],
  ["rule", ruleCounterOf],
  ["adr", adrCounterOf],
  ["nfr", nfrCounterOf],
  ["threat", threatCounterOf],
] as const;
const countersOf = (snapshot: SnapshotWrite) =>
  COUNTERS.map(([name, counterOf]) => {
    const counter: { raiseTo?: number; skipped: number } =
      snapshot.status === "ready" ? counterOf(snapshot.spec) : { skipped: 0 };
    return [name, counter] as const;
  });

/**
 * Écrit l'index d'un commit. Une seule transaction, sans appel réseau : snapshot (créé, ou repris
 * s'il était `building|failed` après purge de ses entités), entités, jointures, déplacement de la
 * tête de branche et relevé du compteur `feature`. Tout ou rien.
 */
export class IndexWriter {
  private readonly client: TenantClient;
  constructor(client: TenantClient) {
    this.client = client;
  }

  async write(
    target: Target,
    branch: string,
    commitSha: string,
    snapshot: SnapshotWrite,
  ): Promise<WriteResult> {
    const { organizationId } = target.installation;
    const { id: repoId, projectId } = target.repo;
    const rows = snapshot.status === "ready" ? rowsOf(snapshot.spec, snapshot.flows) : undefined;
    const counters = countersOf(snapshot);
    await withOrganization(organizationId, () =>
      this.client.$transaction(
        async (tx) => {
          const snapshotId = await this.reset(tx, { organizationId, repoId, commitSha }, snapshot);
          if (rows) await insertEntities(tx, organizationId, snapshotId, rows);
          if (snapshot.status === "ready" && snapshot.blobs) {
            await insertBlobs(tx, { organizationId, repoId }, snapshot.blobs);
          }
          await tx.specHead.upsert({
            where: { repoId_branch: { repoId, branch } },
            create: { organizationId, repoId, branch, snapshotId, committedSnapshotId: snapshotId },
            update: await headUpdate(tx, { repoId, branch }, snapshotId),
          });
          for (const [name, { raiseTo }] of counters) {
            if (raiseTo !== undefined) {
              await raiseCounterTo(tx, { organizationId, projectId }, name, raiseTo);
            }
          }
        },
        { timeout: TRANSACTION_TIMEOUT_MS },
      ),
    );
    const feature = counters[0]?.[1];
    return { counterRaisedTo: feature?.raiseTo, counterSkipped: feature?.skipped ?? 0 };
  }

  /**
   * Complète un instantané déjà indexé qui n'a pas d'arbre (TK-143) : arbre et blobs seulement, les entités ne sont pas
   * touchées. Rejouable : l'arbre est remplacé, les blobs connus sont ignorés.
   */
  async completeTree(
    target: Target,
    snapshotId: string,
    tree: SpecTree,
    blobs: readonly SpecBlobRow[],
  ): Promise<void> {
    const { organizationId } = target.installation;
    await withOrganization(organizationId, () =>
      this.client.$transaction(
        async (tx) => {
          await insertBlobs(tx, { organizationId, repoId: target.repo.id }, blobs);
          await tx.specSnapshot.updateMany({
            where: { id: snapshotId },
            data: { files: tree },
          });
        },
        { timeout: TRANSACTION_TIMEOUT_MS },
      ),
    );
  }

  /** Crée le snapshot du commit, ou reprend celui qui existe en le vidant de ses entités. */
  private async reset(
    tx: TenantTx,
    key: { organizationId: string; repoId: string; commitSha: string },
    snapshot: SnapshotWrite,
  ): Promise<string> {
    const state = {
      status: snapshot.status,
      errorCode: snapshot.status === "failed" ? snapshot.errorCode : null,
      indexedAt: new Date(),
      // Marqueur TK-100 : posé avec les entités, dans la même transaction ; absent = la réconciliation réindexe.
      entitiesIndexedAt: snapshot.status === "ready" ? new Date() : null,
      files: snapshot.status === "ready" ? (snapshot.tree ?? Prisma.DbNull) : Prisma.DbNull,
    };
    const existing = await tx.specSnapshot.findFirst({
      where: { repoId: key.repoId, commitSha: key.commitSha },
      select: { id: true },
    });
    if (!existing) {
      const created = await tx.specSnapshot.create({
        data: { ...key, ...state },
        select: { id: true },
      });
      return created.id;
    }
    await tx.specFeature.deleteMany({ where: { snapshotId: existing.id } });
    await tx.specTable.deleteMany({ where: { snapshotId: existing.id } });
    await tx.specEndpoint.deleteMany({ where: { snapshotId: existing.id } });
    await tx.specEntity.deleteMany({ where: { snapshotId: existing.id } });
    await tx.specSnapshot.updateMany({ where: { id: existing.id }, data: state });
    return existing.id;
  }
}
