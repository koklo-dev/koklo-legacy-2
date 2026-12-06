import {
  type FileContent,
  type FileListing,
  type GitAuth,
  GitNotFoundError,
  type GitOwner,
  type GitProvider,
  GitProviderError,
  type RepoRef,
} from "@koklo/domain";
import { cachedGitReads, type GitReadCache } from "@koklo/github";
import type { GitAccess } from "../repo/git-access.ts";
import { mapProviderError } from "../repo/provider-errors.ts";
import type { GitProviderBinding } from "../repo/tokens.ts";

/**
 * Arbre indexé de l'instantané lu (TK-143, B894) : `files` associe chaque chemin relatif à la spec au sha de son blob ;
 * `null` pour un instantané ancien, lu alors chez le fournisseur. Les contenus sont dans `spec_blobs` (dépôt, sha).
 */
export interface IndexedTree {
  readonly organizationId: string;
  readonly repoId: string;
  readonly files: Readonly<Record<string, string>> | null;
}

/** Arbre indexé d'un instantané lu (`spec_snapshots.files`), `files` nul pour un instantané ancien. */
export function indexedTreeOf(
  repo: { readonly organizationId: string; readonly id: string },
  snapshot: { readonly files: unknown },
): IndexedTree {
  const { files } = snapshot;
  const isTree = typeof files === "object" && files !== null && !Array.isArray(files);
  return {
    organizationId: repo.organizationId,
    repoId: repo.id,
    files: isTree ? (files as Record<string, string>) : null,
  };
}

/** Ce qu'un lecteur git de l'API sait de la source indexée (dépôt, installation, commit). */
export interface CommittedSource {
  readonly installation: {
    readonly id: string;
    readonly externalId: string;
    readonly active: boolean;
  };
  readonly owner: GitOwner;
  readonly repoName: string;
  readonly specPath: string | null;
  readonly commitSha: string;
  /** Arbre et blobs de l'instantané : lus avant git, sans appel au fournisseur. */
  readonly index?: IndexedTree;
}

/** Lecteur au commit indexé : `reads` passe par le cache de l'installation, `at` porte jeton, dépôt et SHA. */
export interface CommittedReads {
  readonly reads: GitProvider;
  readonly at: { readonly auth: GitAuth; readonly repo: RepoRef; readonly ref: string };
}

/** Chemin git d'un fichier relatif à la spec. */
export const specFilePath = (source: Pick<CommittedSource, "specPath">, file: string): string =>
  source.specPath === null ? file : `${source.specPath}/${file}`;

/** Jeton sans valeur : `at.auth` d'un lecteur servi par la base, qui n'en a pas besoin ; le repli sur git s'authentifie lui-même. */
const NO_AUTH: GitAuth = { kind: "installation", token: "", expiresAt: "" };

/**
 * Lecteur qui répond depuis l'arbre indexé en base : `listFiles` rend l'arbre, `readFile` le blob stocké. Un chemin absent
 * de l'arbre est introuvable (comme chez le fournisseur) ; un fichier de l'arbre dont le contenu n'est pas stocké est lu
 * chez le fournisseur au même commit, avec un jeton demandé à ce moment-là. Le fournisseur n'est jamais appelé autrement.
 */
function treeReads(
  fallback: GitProvider,
  access: Pick<GitAccess, "installationAuth" | "committedBlob">,
  source: CommittedSource,
  index: IndexedTree & { files: Readonly<Record<string, string>> },
  authenticate: () => Promise<GitAuth>,
): GitProvider {
  const prefix = source.specPath === null ? "" : `${source.specPath}/`;
  const shaOf = (path: string) =>
    path.startsWith(prefix) ? index.files[path.slice(prefix.length)] : undefined;
  const listFiles = async (): Promise<FileListing> => ({
    ref: source.commitSha,
    files: Object.entries(index.files).map(([path, sha]) => ({ path: `${prefix}${path}`, sha })),
  });
  const readFile = async (request: { path: string; ref: string }): Promise<FileContent> => {
    const sha = shaOf(request.path);
    if (sha === undefined) {
      throw new GitNotFoundError({
        operation: "readFile",
        resource: "file",
        identifier: request.path,
      });
    }
    const content = await access.committedBlob(index.organizationId, index.repoId, sha);
    if (content !== undefined) return { path: request.path, ref: request.ref, content, sha };
    return fallback.readFile({ ...request, auth: await authenticate() } as never);
  };
  return new Proxy(fallback, {
    get: (target, name, receiver) =>
      name === "listFiles"
        ? listFiles
        : name === "readFile"
          ? readFile
          : Reflect.get(target, name, receiver),
  });
}

/**
 * Lecteur au commit indexé. Avec un arbre en base : lectures servies par la base, aucun jeton ni appel au fournisseur tant
 * qu'un contenu est stocké (TK-143). Sans arbre : jeton d'installation puis lectures en cache, dans cet ordre (B693) ;
 * l'appelant a vérifié l'index sous `ProjectScope` et `installation.active` ; la portée du cache est l'installation Koklo
 * de la source (B688).
 */
export async function committedReads(
  provider: GitProvider,
  access: Pick<GitAccess, "installationAuth" | "committedBlob">,
  cache: GitReadCache,
  source: CommittedSource,
): Promise<CommittedReads> {
  const repo: RepoRef = { owner: source.owner, name: source.repoName };
  const authenticate = () =>
    access.installationAuth(provider, {
      id: source.installation.id,
      externalId: source.installation.externalId,
      ownerKind: source.owner.kind,
      ownerLogin: source.owner.login,
    });
  const cached = cachedGitReads(provider, cache, { installationId: source.installation.id });
  const files = source.index?.files ?? null;
  if (source.index === undefined || files === null) {
    return { reads: cached, at: { auth: await authenticate(), repo, ref: source.commitSha } };
  }
  let auth: Promise<GitAuth> | undefined;
  const lazyAuth = () => (auth ??= authenticate());
  return {
    reads: treeReads(cached, access, source, { ...source.index, files }, lazyAuth),
    at: { auth: NO_AUTH, repo, ref: source.commitSha },
  };
}

/** Arbre trop gros (liste tronquée) : erreur non typée de `listFiles`, on lit alors le fichier sans arbre. */
const isUnlistable = (error: unknown): boolean =>
  error instanceof GitProviderError &&
  error.constructor === GitProviderError &&
  error.operation === "listFiles";

/** Range l'arbre du commit (un chemin absent ne coûte alors aucun appel), sauf arbre non listable. */
async function warmTree({ reads, at }: CommittedReads): Promise<void> {
  try {
    await reads.listFiles(at);
  } catch (error) {
    if (!isUnlistable(error)) throw error;
  }
}

/**
 * Fichier de la spec au commit indexé (Données et Architecture) ; `undefined` : absent du dépôt, ou aucun fournisseur
 * utilisable. Lu hors transaction : le commit et le dépôt viennent de l'index, le réseau n'est touché qu'ensuite (et pas du
 * tout quand l'arbre indexé porte le contenu).
 */
export async function readCommittedFile(
  provider: GitProviderBinding,
  access: Pick<GitAccess, "installationAuth" | "committedBlob">,
  cache: GitReadCache,
  source: CommittedSource,
  file: string,
): Promise<string | undefined> {
  const indexed = source.index?.files != null;
  if (provider === null && !indexed) return undefined;
  if (!source.installation.active && !indexed) return undefined;
  const committed = await committedReads(provider ?? REFUSING_PROVIDER, access, cache, source);
  try {
    await warmTree(committed);
    const read = await committed.reads.readFile({
      ...committed.at,
      path: specFilePath(source, file),
    });
    return read.content;
  } catch (error) {
    if (error instanceof GitNotFoundError) return undefined;
    throw mapProviderError(error, "readFile");
  }
}

/** Fournisseur absent : une lecture servie par la base n'en a pas besoin ; toute autre est un défaut de configuration. */
const REFUSING_PROVIDER: GitProvider = new Proxy({} as GitProvider, {
  get: (_target, name) => () => {
    throw new GitProviderError(String(name), "Aucun fournisseur git configuré");
  },
});
