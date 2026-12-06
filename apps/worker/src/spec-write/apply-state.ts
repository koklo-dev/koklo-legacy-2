import { provisionalRevision, revisionOf } from "@koklo/db";
import type { FileChange } from "@koklo/domain";
import type { SpecFile } from "@koklo/schema";
import { recognizedSpecPaths } from "../spec-read/read-spec.ts";
import { gitBlobSha, type SpecBlobRow, type SpecTree } from "../webhook/tree-blobs.ts";
import type { ApplyStore, ChainNode } from "./apply-store.ts";
import type { LoadedBatch } from "./types.ts";

/**
 * Lectures git de `spec-apply`, seulement quand la base ne suffit pas : compléter l'arbre d'un dépôt jamais indexé avec
 * lui, readFromGit un fichier dont le blob n'a jamais été stocké (extras de migration), retrouver l'état au parent d'une migration.
 */
export interface ApplyGit {
  complete(batch: LoadedBatch): Promise<void>;
  readAt(batch: LoadedBatch, sha: string, paths: readonly string[]): Promise<SpecFile[]>;
  parentFiles(batch: LoadedBatch): Promise<SpecFile[] | undefined>;
}

/**
 * Lots appliqués (et pas encore commités) depuis la base `baseSha`, du plus récent au plus ancien ; `undefined` si la base
 * n'est pas dans la chaîne (tête déplacée par un push étranger, base trop ancienne) : le lot est périmé.
 */
export function appliedSince(chain: readonly ChainNode[], baseSha: string): string[] | undefined {
  const batchIds: string[] = [];
  for (const node of chain) {
    // Un lot commité garde sa révision provisoire comme alias : la page qui l'a lue avant le commit reste à jour (même auteur).
    const alias = node.batchId === null ? undefined : provisionalRevision(node.batchId);
    if (revisionOf(node) === baseSha || alias === baseSha) return batchIds;
    if (node.commitSha !== null) return undefined;
    if (node.batchId !== null) batchIds.push(node.batchId);
  }
  return undefined;
}

/**
 * Péremption entre auteurs (B890) : une base dépassée ne périme le lot que si un AUTRE auteur a appliqué un lot depuis ; les lots
 * enchaînés du même auteur (la page n'a pas encore relu la tête) passent. Une base absente ne périme jamais.
 */
export async function isStale(
  store: ApplyStore,
  batch: LoadedBatch,
  head: { snapshotId: string; revision: string },
): Promise<boolean> {
  if (batch.baseSha === null || batch.baseSha === head.revision) return false;
  const since = appliedSince(await store.chain(batch, head.snapshotId), batch.baseSha);
  if (since === undefined) return true;
  const authors = await store.authorsOf(batch, since);
  return authors.some((author) => author === null || author !== batch.authorUserId);
}

/** Arbre après les changements du plan (chemins relatifs à la spec), et les blobs nouveaux qu'ils créent. */
export function nextTree(
  tree: SpecTree,
  changes: readonly FileChange[],
): { tree: SpecTree; blobs: SpecBlobRow[] } {
  const next: Record<string, string> = { ...tree };
  const blobs: SpecBlobRow[] = [];
  for (const change of changes) {
    if (change.delete === true) {
      delete next[change.path];
      continue;
    }
    const sha = gitBlobSha(change.content);
    next[change.path] = sha;
    blobs.push({ sha, content: change.content });
  }
  return { tree: next, blobs };
}

/**
 * Contenu des fichiers de la spec lu en base d'après l'arbre (B894) : jamais d'appel git pour un blob stocké. Un blob absent
 * (fichier jamais lu à l'indexation) est relu une fois chez git à la dernière révision commitée, vérifié par son sha.
 */
export class SpecContents {
  private readonly cache = new Map<string, string>();

  /** Blobs relus chez git : à ranger avec l'instantané provisoire. */
  readonly learned: SpecBlobRow[] = [];

  private readonly store: ApplyStore;
  private readonly batch: LoadedBatch;
  private readonly git: ApplyGit | null;
  private readonly committedSha: string | null;
  private tree: SpecTree;

  constructor(
    store: ApplyStore,
    batch: LoadedBatch,
    tree: SpecTree,
    git: ApplyGit | null,
    committedSha: string | null,
  ) {
    this.store = store;
    this.batch = batch;
    this.tree = tree;
    this.git = git;
    this.committedSha = committedSha;
  }

  /** Les changements du plan deviennent l'état courant : les lectures suivantes les voient. */
  advance(tree: SpecTree, changes: readonly FileChange[]): void {
    this.tree = tree;
    for (const change of changes) {
      if (change.delete === true) this.cache.delete(change.path);
      else this.cache.set(change.path, change.content);
    }
  }

  /** Fichiers reconnus de l'arbre courant (mêmes options que `readSpecFiles`), contenus lus en base. */
  async read(options: {
    flows?: boolean;
    migration?: boolean;
    docs?: boolean;
  }): Promise<SpecFile[]> {
    const paths = recognizedSpecPaths(
      null,
      Object.keys(this.tree).map((path) => ({ path })),
      options,
    );
    const wanted = paths.filter((path) => !this.cache.has(path));
    const stored = await this.store.blobs(this.batch, [
      ...new Set(wanted.map((path) => this.tree[path] ?? "")),
    ]);
    const missing: string[] = [];
    for (const path of wanted) {
      const content = stored.get(this.tree[path] ?? "");
      if (content === undefined) missing.push(path);
      else this.cache.set(path, content);
    }
    await this.readFromGit(missing);
    return paths.map((path) => ({ path, content: this.cache.get(path) ?? "" }));
  }

  private async readFromGit(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) return;
    if (this.git === null || this.committedSha === null)
      throw new Error("blob de spec introuvable");
    for (const file of await this.git.readAt(this.batch, this.committedSha, paths)) {
      const sha = this.tree[file.path];
      if (sha === undefined || gitBlobSha(file.content) !== sha) {
        throw new Error("blob de spec introuvable");
      }
      this.cache.set(file.path, file.content);
      this.learned.push({ sha, content: file.content });
    }
  }
}
