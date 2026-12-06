import type { FileChange } from "@koklo/domain";
import type { SpecTree } from "../webhook/tree-blobs.ts";

/** Différence de deux arbres de spec (B894) : fichiers ajoutés ou modifiés (sha du blob à lire) et fichiers supprimés. */
export interface TreeDiff {
  readonly upserts: readonly { readonly path: string; readonly sha: string }[];
  readonly deletes: readonly string[];
}

/** Ce qui sépare `from` de `to`, par comparaison des sha de blob : aucun contenu n'est lu. Chemins triés, résultat stable. */
export function diffTrees(from: SpecTree, to: SpecTree): TreeDiff {
  const upserts = Object.entries(to)
    .filter(([path, sha]) => from[path] !== sha)
    .map(([path, sha]) => ({ path, sha }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const deletes = Object.keys(from)
    .filter((path) => to[path] === undefined)
    .sort((a, b) => a.localeCompare(b));
  return { upserts, deletes };
}

/** Les changements de fichiers du commit : contenus des blobs en base, chemins préfixés par le dossier de la spec. */
export function changesOf(
  diff: TreeDiff,
  contents: ReadonlyMap<string, string>,
  prefix: (path: string) => string,
): FileChange[] {
  const written = diff.upserts.map(({ path, sha }) => {
    const content = contents.get(sha);
    if (content === undefined) throw new Error("blob de spec introuvable");
    return { path: prefix(path), content };
  });
  return [
    ...written,
    ...diff.deletes.map((path) => ({ path: prefix(path), delete: true as const })),
  ];
}
