import { isIdeaKind, isMigrationKind } from "./paths.ts";
import type { BatchAuthor, BatchOperation } from "./types.ts";

const MAX_SUBJECT = 200;
const MAX_NAME = 100;
const EMAIL = /^[^\s<>@\p{Cc}]+@[^\s<>@\p{Cc}]+$/u;
const VERBS: Record<string, string> = { create: "créé", update: "modifié", delete: "supprimé" };

const CONTROL = /\p{Cc}/gu;
const LINE_BREAK = /[\r\n\u2028\u2029]/;
const firstLine = (text: string): string => text.split(LINE_BREAK, 1)[0] ?? "";

/** Nom d'affichage sur une seule ligne, sans `<`/`>` : un nom multi-lignes ne forge aucun trailer. */
function cleanName(name: string): string {
  return firstLine(name).replace(/[<>]/g, "").replace(CONTROL, "").trim().slice(0, MAX_NAME).trim();
}

/** `Co-authored-by` de l'auteur de la session, ou `undefined` (utilisateur supprimé, e-mail douteux). */
export function coAuthorLine(author: BatchAuthor | null): string | undefined {
  if (author === null) return undefined;
  const email = author.email.trim();
  if (!EMAIL.test(email)) return undefined;
  return `Co-authored-by: ${cleanName(author.name) || email} <${email}>`;
}

/** Nom d'une opération sans cible, dans l'objet du commit. */
const TARGETLESS_LABELS: Readonly<Record<string, string>> = {
  sensitive: "données",
  right: "droits",
  asvs: "exigences",
  summary: "résumé client",
};
const labelOf = ({ kind, targetSpecId }: BatchOperation): string =>
  targetSpecId ?? TARGETLESS_LABELS[kind.split(".")[0] ?? ""] ?? "";

const plural = (count: number): string => `${count} page${count > 1 ? "s" : ""}`;

/** Objet par défaut : `spec: créé F-001, F-002 ; modifié F-003`, ou `idea: publié 3 pages`. */
export function defaultSubject(operations: readonly BatchOperation[]): string {
  if (operations.some((operation) => isIdeaKind(operation.kind))) {
    const written = operations.filter((operation) => operation.kind === "idea.page.write");
    return `idea: publié ${plural(written.length)}`;
  }
  if (operations.some((operation) => isMigrationKind(operation.kind))) {
    const back = operations.some((operation) => operation.kind === "spec.migrate.revert");
    return back ? "spec: retour arrière de la migration v2" : "spec: migration vers le format v2";
  }
  const byVerb = new Map<string, string[]>();
  for (const operation of operations) {
    const verb = VERBS[operation.kind.split(".").pop() ?? ""] ?? "modifié";
    byVerb.set(verb, [...(byVerb.get(verb) ?? []), labelOf(operation)]);
  }
  const groups = [...byVerb].map(([verb, ids]) => `${verb} ${[...new Set(ids)].join(", ")}`);
  return `spec: ${groups.join(" ; ")}`;
}

/** Une ligne par e-mail (casse ignorée), l'utilisateur de la session d'abord, puis les contributeurs. */
function coAuthorLines(authors: readonly (BatchAuthor | null)[]): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const author of authors) {
    const line = coAuthorLine(author);
    const key = author?.email.trim().toLowerCase() ?? "";
    if (line === undefined || seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  return lines;
}

/**
 * Message du commit : objet sur une ligne, ligne vide, puis le bloc de trailers écrit par le seul
 * serveur (`Koklo-Ops`, puis `Co-authored-by` de l'utilisateur de la session et des contributeurs).
 */
export function buildCommitMessage(input: {
  batchId: string;
  message: string | null;
  operations: readonly BatchOperation[];
  author: BatchAuthor | null;
  coAuthors?: readonly BatchAuthor[];
}): string {
  const custom = input.message === null ? "" : firstLine(input.message).replace(CONTROL, "").trim();
  const subject = (custom || defaultSubject(input.operations)).slice(0, MAX_SUBJECT);
  const trailers = [
    `Koklo-Ops: ${input.batchId}`,
    ...coAuthorLines([input.author, ...(input.coAuthors ?? [])]),
  ];
  return `${subject}\n\n${trailers.join("\n")}\n`;
}

/** Un lot d'une rafale commitée en une fois : ses opérations, son message libre et les personnes à créditer. */
export interface GroupedBatch {
  readonly batchId: string;
  readonly message: string | null;
  readonly operations: readonly BatchOperation[];
  readonly author: BatchAuthor | null;
  readonly coAuthors?: readonly BatchAuthor[];
}

/**
 * Message du commit d'une rafale (TK-143) : un lot seul garde son message (`buildCommitMessage`) ; plusieurs lots donnent
 * l'objet `spec: N lots`, un trailer `Koklo-Ops` par lot (dans l'ordre d'application) puis les `Co-authored-by` dédoublonnés
 * de tous les auteurs et contributeurs.
 */
export function buildGroupedMessage(batches: readonly GroupedBatch[]): string {
  const [only] = batches;
  if (only !== undefined && batches.length === 1) {
    return buildCommitMessage({
      batchId: only.batchId,
      message: only.message,
      operations: only.operations,
      author: only.author,
      ...(only.coAuthors === undefined ? {} : { coAuthors: only.coAuthors }),
    });
  }
  const trailers = [
    ...batches.map((batch) => `Koklo-Ops: ${batch.batchId}`),
    ...coAuthorLines(batches.flatMap((batch) => [batch.author, ...(batch.coAuthors ?? [])])),
  ];
  return `spec: ${batches.length} lots\n\n${trailers.join("\n")}\n`;
}

/**
 * Le trailer `Koklo-Ops: <batchId>` n'est reconnu que dans le dernier paragraphe d'un message qui
 * en compte au moins deux : l'objet d'un commit ne peut pas en forger un.
 */
export function hasOpsTrailer(message: string, batchId: string): boolean {
  return opsTrailersOf(message).includes(batchId);
}

/** Identifiants des lots cités par les trailers `Koklo-Ops` du dernier paragraphe (mêmes règles que `hasOpsTrailer`). */
export function opsTrailersOf(message: string): string[] {
  const paragraphs = message.trimEnd().split(/\n[ \t]*\n/);
  if (paragraphs.length < 2) return [];
  return (paragraphs.at(-1) ?? "").split("\n").flatMap((line) => {
    const match = /^Koklo-Ops: (\S+)$/.exec(line.trimEnd());
    return match?.[1] === undefined ? [] : [match[1]];
  });
}
