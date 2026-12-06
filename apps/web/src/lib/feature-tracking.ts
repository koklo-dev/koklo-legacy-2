/** Bornes et rythme du suivi d'un lot encore en file (TK-144) : l'index n'est plus attendu. */
export const FIRST_POLL_MS = 300;
export const POLL_FACTOR = 1.5;
export const POLL_MAX_MS = 2000;
export const TRACKING_LIMIT_MS = 60_000;
/** Indicateur de synchronisation : relecture d'un lot appliqué et de `spec.head`, 5 minutes au plus par lot. */
export const SYNC_POLL_MS = 2000;
export const SYNC_LIMIT_MS = 300_000;
/** Durée d'affichage de « Enregistré » avant « Synchronisation avec GitHub… ». */
export const SAVED_DWELL_MS = 2000;

/** Délai avant la relecture n° `attempt` (0 = la première) : 300 ms, ×1,5, plafonné à 2 s. */
export function pollDelay(attempt: number): number {
  return Math.min(FIRST_POLL_MS * POLL_FACTOR ** attempt, POLL_MAX_MS);
}
