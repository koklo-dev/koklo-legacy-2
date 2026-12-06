import type { ProjectScope } from "../tracker/scope.ts";
import type { SpecGitTarget } from "./spec-head-paths.ts";

export const SPEC_BATCH_REPOSITORY = Symbol("SPEC_BATCH_REPOSITORY");

/** `applied` (TK-143, contrat 3.21.0) : appliqué à la tête de travail en base, pas encore commité chez le fournisseur ; non terminal, mais `submit` n'attend plus. */
export type BatchStatus = "queued" | "committing" | "applied" | "committed" | "failed" | "conflict";

/** Opération telle que soumise, normalisée : `specId` est nul pour une création (attribué au submit). */
export interface PreparedOperation {
  kind: string;
  specId: string | null;
  payload: Record<string, unknown>;
}

/** Lot validé à l'entrée, prêt à être enregistré (branche résolue, chemins déjà contrôlés). */
export interface PreparedBatch {
  idempotencyKey: string;
  branch: string;
  baseSha: string | null;
  message: string | null;
  operations: PreparedOperation[];
  /**
   * Propositions de l'agent que le lot applique (TK-99a) : `accepted`, du projet, pas encore appliquées ou tenues par un lot
   * du projet en échec (`failed`, `conflict` : TK-114e, B673).
   */
  proposalIds?: readonly string[];
  /** Propositions écartées par la pré-vérification (TK-114e, B672) : remises à relire dans la transaction du lot. */
  returnedProposalIds?: readonly string[];
  /** Propositions écartées déjà présentes dans la spec (TK-114g, B698) : rejetées, `already_present`, dans la même transaction. */
  presentProposalIds?: readonly string[];
}

export interface BatchRecord {
  id: string;
  repoId: string;
  branch: string;
  status: BatchStatus;
  idempotencyKey: string;
  baseSha: string | null;
  commitSha: string | null;
  errorCode: string | null;
  report: unknown;
  message: string | null;
  enqueuedAt: Date;
  committedAt: Date | null;
  operations: { position: number; kind: string; specId: string | null; payload: unknown }[];
}

export interface SpecBatchPlan {
  repoId: string;
  defaultBranch: string;
}

/** Résultat de l'enregistrement : lot créé, lot rejoué (même clé, même contenu) ou clé réutilisée. */
export type CreateOutcome =
  | { kind: "created" | "replayed"; batch: BatchRecord }
  | { kind: "reused"; batchId: string };

/** Accès aux lots du projet ; chaque méthode est une requête ou une transaction courte, sans réseau. */
export interface SpecBatchRepository {
  /** Repo porteur de la spec ; `NOT_FOUND` si le projet n'est pas de l'organisation ou sans dépôt de spec. */
  plan(scope: ProjectScope): Promise<SpecBatchPlan>;
  /**
   * UNE transaction : lot, opérations, attribution des F-nnn (compteur du projet) et audit. Une clé
   * déjà connue rend le lot existant sans rien écrire.
   */
  create(
    scope: ProjectScope,
    role: string,
    plan: SpecBatchPlan,
    batch: PreparedBatch,
  ): Promise<CreateOutcome>;
  /** Lot du projet (`batchId` d'un autre projet : `null`), avec vérification du projet. */
  find(scope: ProjectScope, batchId: string): Promise<BatchRecord | null>;
  /** Lots du projet pas encore commités (`queued`, `applied`, `committing`) : une simple requête, sans transaction (B892). */
  countOpen(scope: ProjectScope): Promise<number>;
  /** Relecture de l'attente : une simple requête, sans transaction. */
  poll(scope: ProjectScope, batchId: string): Promise<BatchRecord | null>;
  /** Lot du projet enregistré sous cette clé d'idempotence, sinon `null` (rejeu d'un enregistrement pré-vérifié). */
  findByKey(scope: ProjectScope, idempotencyKey: string): Promise<BatchRecord | null>;
  /** Où lire la spec dans git (pré-vérification, TK-114e) ; `NOT_FOUND` sans dépôt de spec. */
  gitTarget(scope: ProjectScope): Promise<SpecGitTarget>;
  /**
   * Chemins (relatifs à la spec) de la tête de TRAVAIL de la branche, lus en base (TK-143) : ils portent les lots appliqués
   * pas encore commités, que git ne voit pas. `null` : branche jamais indexée ou sans arbre, la pré-vérification lit git.
   */
  workingPaths(scope: ProjectScope, branch: string): Promise<string[] | null>;
  /**
   * Propositions écartées, UNE transaction, sans ligne de décision : `toReview` remises à relire (`pending`), `present`
   * rejetées comme déjà présentes (TK-114g, B698), `appliedBatchId` nul. Chacune doit être acceptée, du projet, libre ou
   * tenue par un lot du projet en échec ; sinon 422 et rien ne change.
   */
  returnToReview(
    scope: ProjectScope,
    toReview: readonly string[],
    present: readonly string[],
  ): Promise<void>;
}
