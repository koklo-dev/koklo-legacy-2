import { createHash } from "node:crypto";
import type { SpecFile } from "@koklo/schema";
import { relativeToSpec } from "../spec-write/paths.ts";

/** Arbre de la spec (B894) : chemin relatif à sa racine -> sha de blob git, pour tous les fichiers listés. */
export type SpecTree = Readonly<Record<string, string>>;

/** Contenu d'un fichier lu, adressé par son sha de blob. */
export interface SpecBlobRow {
  readonly sha: string;
  readonly content: string;
}

/** Sha de blob git d'un contenu : `sha1("blob <octets>\0<contenu>")`, identique à celui du fournisseur. */
export const gitBlobSha = (content: string): string =>
  createHash("sha1")
    .update(`blob ${Buffer.byteLength(content)}\0`)
    .update(content)
    .digest("hex");

/** Arbre de la spec d'un listage git : les fichiers du dossier de spec (monorepo) ou tous, chemins relatifs à la spec. */
export function treeOf(
  files: readonly { path: string; sha: string }[],
  specPath: string | null,
): SpecTree {
  const tree: Record<string, string> = {};
  for (const file of files) {
    const path = relativeToSpec(specPath, file.path);
    if (path !== undefined) tree[path] = file.sha;
  }
  return tree;
}

/** Blobs des fichiers lus, un par sha distinct, au sha que l'arbre donne au chemin ; un fichier hors arbre est ignoré. */
export function blobsOf(tree: SpecTree, read: readonly SpecFile[]): SpecBlobRow[] {
  const blobs = new Map<string, string>();
  for (const file of read) {
    const sha = tree[file.path];
    if (sha !== undefined && !blobs.has(sha)) blobs.set(sha, file.content);
  }
  return [...blobs].map(([sha, content]) => ({ sha, content }));
}
