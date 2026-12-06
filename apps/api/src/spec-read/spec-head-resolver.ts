import { revisionOf } from "@koklo/db";
import { Injectable } from "@nestjs/common";
import { carrierFilter } from "../repo/prisma-repo.repository.ts";
import type { Tx } from "../tracker/project-transactions.ts";
import type { ProjectScope } from "../tracker/scope.ts";
import type { Revision } from "./spec-read.repository.ts";

/** Branche de travail de la spec (cadrage), lue avant la branche par défaut du dépôt. */
const WORKING_BRANCH = "cadrage";

type SnapshotRow = NonNullable<Awaited<ReturnType<Tx["specSnapshot"]["findFirst"]>>>;

/**
 * Instantané lu : son `commitSha` est déjà la RÉVISION (B893) : le SHA du commit, ou l'empreinte de son lot tant qu'il est
 * provisoire. Les lecteurs n'ont donc pas à connaître l'instantané provisoire.
 */
export type Snapshot = Omit<SnapshotRow, "commitSha"> & { commitSha: string };

const withRevision = (row: SnapshotRow): Snapshot => ({ ...row, commitSha: revisionOf(row) });

export interface Resolved {
  repo: NonNullable<Awaited<ReturnType<Tx["projectRepo"]["findFirst"]>>>;
  branch: string;
  snapshot: Snapshot;
}

const carrierRepo = (tx: Tx, scope: ProjectScope) =>
  tx.projectRepo.findFirst({ where: { projectId: scope.projectId, ...carrierFilter } });

/** Tête de travail (ce que lit l'équipe : le dernier lot appliqué) ou tête commitée (ce que lit le client, B889). */
export type HeadView = "working" | "committed";

const headOf = async (
  tx: Tx,
  repoId: string,
  branch: string,
  view: HeadView,
): Promise<SnapshotRow | null> => {
  const head = await tx.specHead.findFirst({
    where: { repoId, branch },
    include: { snapshot: true, committedSnapshot: true },
  });
  if (!head) return null;
  if (view === "working") return head.snapshot;
  // Le client ne retombe jamais sur la tête de travail si elle est provisoire (B889).
  return head.committedSnapshot ?? (head.snapshot.pending ? null : head.snapshot);
};

/**
 * Instantané d'une révision donnée : un SHA de commit, ou l'empreinte d'un lot encore provisoire (B893, repli sur les
 * instantanés provisoires du dépôt, peu nombreux). Un client ne lit jamais un instantané provisoire (B889).
 */
async function snapshotOfRevision(
  tx: Tx,
  repoId: string,
  commitSha: string,
  view: HeadView,
): Promise<SnapshotRow | null> {
  const row = await tx.specSnapshot.findFirst({ where: { repoId, commitSha } });
  if (row || view === "committed") return row;
  const pending = await tx.specSnapshot.findMany({ where: { repoId, pending: true } });
  return pending.find((candidate) => revisionOf(candidate) === commitSha) ?? null;
}

/**
 * Résolveur de la tête de spec, partagé par `spec.*` et `clientSpace.*` (TK-55b) : une seule
 * définition de la branche de travail et de la résolution d'une révision.
 */
@Injectable()
export class SpecHeadResolver {
  /**
   * Instantané de la révision et sa branche (`""` quand un `commitSha` n'est pointé par aucune).
   * Un `commitSha` pointé par plusieurs branches rend la première par ordre alphabétique
   * (déterministe). `view` : `working` (équipe, défaut) ou `committed` (client et revues client, B889). Le statut `building` n'est jamais écrit par le worker (instantané créé
   * directement `ready|failed`) : il est lu comme `ready` et `head` le rend tel que stocké.
   */
  async resolve(
    tx: Tx,
    scope: ProjectScope,
    revision: Revision,
    view: HeadView = "working",
  ): Promise<Resolved | null> {
    const repo = await carrierRepo(tx, scope);
    if (!repo) return null;
    if (revision.commitSha !== undefined) {
      const row = await snapshotOfRevision(tx, repo.id, revision.commitSha, view);
      if (!row) return null;
      const snapshot = withRevision(row);
      const pointing = await tx.specHead.findFirst({
        where: { repoId: repo.id, snapshotId: snapshot.id },
        orderBy: { branch: "asc" },
      });
      return { repo, snapshot, branch: pointing?.branch ?? "" };
    }
    const branches =
      revision.branch === undefined ? [WORKING_BRANCH, repo.defaultBranch] : [revision.branch];
    for (const branch of branches) {
      const head = await headOf(tx, repo.id, branch, view);
      if (head) return { repo, snapshot: withRevision(head), branch };
    }
    return null;
  }
}
