const RTF = new Intl.RelativeTimeFormat("fr", { numeric: "always" });
const MINUTE = 60_000;

/** Âge de la spec pour l'en-tête (« il y a 3 minutes ») ; moins d'une minute : « à l'instant ». */
export function ageOf(iso: string, now = Date.now()): string {
  const elapsed = Math.max(0, now - new Date(iso).getTime());
  const minutes = Math.floor(elapsed / MINUTE);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return RTF.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return RTF.format(-hours, "hour");
  return RTF.format(-Math.floor(hours / 24), "day");
}

/** Ce que l'en-tête lit de `spec.head` pour la version affichée (`pending` et `committedSha` : contrat 3.21.0). */
export interface HeaderHead {
  commitSha: string;
  indexedAt: string;
  pending?: boolean | undefined;
  committedSha?: string | null | undefined;
}

/**
 * Version de la spec d'un en-tête : tant que des lots attendent leur commit (`pending`), `commitSha` n'est qu'une
 * empreinte qui ne désigne aucun commit, jamais montrée ni liée (B906) : on affiche `committedSha`, ou rien s'il est nul.
 */
export function shaProps(head: HeaderHead): { sha?: { value: string; age: string } } {
  const sha = head.pending ? head.committedSha : head.commitSha;
  return sha ? { sha: { value: sha.slice(0, 7), age: ageOf(head.indexedAt) } } : {};
}
