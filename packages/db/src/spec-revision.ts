import { createHash } from "node:crypto";

/**
 * Révision d'un instantané provisoire (TK-143, B891) : le lot n'est pas encore commité, il n'a donc pas de SHA de git.
 * L'empreinte `sha1("koklo-pending:" + lot)` a la forme d'un SHA (40 hexadécimaux) pour traverser sans changement les
 * lecteurs, le contrat et les liens ; elle ne désigne aucun commit chez le fournisseur.
 */
export const provisionalRevision = (batchId: string): string =>
  createHash("sha1").update(`koklo-pending:${batchId}`).digest("hex");

/** Ce qu'il faut d'un instantané pour en dire la révision. */
export interface RevisionSource {
  readonly commitSha: string | null;
  readonly batchId: string | null;
}

/** Révision d'un instantané (B893) : son SHA de commit, ou l'empreinte de son lot tant qu'il est provisoire. */
export function revisionOf(snapshot: RevisionSource): string {
  if (snapshot.commitSha !== null) return snapshot.commitSha;
  if (snapshot.batchId === null) throw new Error("instantané sans SHA ni lot");
  return provisionalRevision(snapshot.batchId);
}
