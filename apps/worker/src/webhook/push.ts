import {
  type GitAuth,
  GitNotFoundError,
  type GitProvider,
  isValidBranchName,
  type RepoRef,
} from "@koklo/domain";
import { cachedGitReads, type GitReadCache } from "@koklo/github";
import type { Logger } from "@koklo/observability";
import {
  DOC_SECTION_DELIVERABLES,
  docSectionSlugOf,
  isFlowPath,
  parseSpecFiles,
  type SpecFile,
} from "@koklo/schema";
import { readSpecFiles, recognizedSpecPaths } from "../spec-read/read-spec.ts";
import { MAX_SPEC_FILES } from "./index-rows.ts";
import type { IndexWriter, SnapshotWrite } from "./index-writer.ts";
import type { TargetStore } from "./target-store.ts";
import { blobsOf, type SpecTree, treeOf } from "./tree-blobs.ts";
import {
  type DeliveryOutcome,
  failedWith,
  ignored,
  type PushJob,
  processed,
  type Target,
} from "./types.ts";

export interface PushDeps {
  readonly targets: TargetStore;
  readonly writer: IndexWriter;
  /** `null` : ni App configurée ni fournisseur injecté ; la livraison échoue en `provider_unavailable`. */
  readonly provider: GitProvider | null;
  readonly logger: Logger;
  /**
   * Cache des lectures au SHA du worker (TK-114f, B691) ; absent : lectures directes. L'arbre de la branche est toujours lu
   * chez le fournisseur ; seuls les blobs nouveaux du commit sont lus.
   */
  readonly readCache?: GitReadCache;
}

const BRANCH_PREFIX = "refs/heads/";

/** Nom de branche d'un ref `refs/heads/<nom>` valable pour le fournisseur, sinon `undefined`. */
function branchOf(ref: string): string | undefined {
  if (!ref.startsWith(BRANCH_PREFIX)) return undefined;
  const name = ref.slice(BRANCH_PREFIX.length);
  return isValidBranchName(name) ? name : undefined;
}

/** Un dépôt porte une spec s'il a le rôle `spec` ou un dossier de spec (monorepo) ; le code relève de R3+. */
const carriesSpec = (target: Target): boolean =>
  target.repo.role === "spec" || target.repo.specPath !== null;

/** `GitNotFoundError` d'une branche (et non du dépôt) : la branche a disparu. */
const isMissingRef = (error: unknown): boolean =>
  error instanceof GitNotFoundError && error.resource === "ref";

/**
 * Tête de la branche lue à l'exécution, jamais le `after` de la charge ni le drapeau `deleted` :
 * c'est ce qui rend l'ordre des livraisons sans importance. Rend `undefined` si la branche n'existe
 * plus. Le 404 « ref » de l'adaptateur réel couvre aussi un dépôt supprimé, transféré ou dont
 * l'accès est retiré : le dépôt est donc vérifié (`getRepo`) avant de conclure à une branche
 * supprimée ; son 404 « repository » remonte et devient `failed / repo_not_found`, tête inchangée.
 */
async function listHead(provider: GitProvider, auth: GitAuth, repo: RepoRef, branch: string) {
  try {
    return await provider.listFiles({ auth, repo, ref: branch });
  } catch (error) {
    if (!isMissingRef(error)) throw error;
    await provider.getRepo({ auth, repo });
    return undefined;
  }
}

/** Section d'un document (architecture, cahier technique) : lue pour ses blobs, jamais analysée par le schéma. */
export const isDocSection = (path: string): boolean =>
  DOC_SECTION_DELIVERABLES.some((deliverable) => docSectionSlugOf(path, deliverable) !== undefined);

/**
 * Analyse les fichiers lus : les fichiers invalides sont comptés, jamais bloquants. L'arbre listé et les blobs lus sont
 * rangés avec l'instantané (B894).
 */
function parsedSnapshot(deps: PushDeps, files: readonly SpecFile[], tree: SpecTree): SnapshotWrite {
  const parsed = files.filter((file) => !isDocSection(file.path));
  const { spec, issues } = parseSpecFiles(parsed);
  deps.logger.info(
    { files: files.length, issues: issues.length },
    "webhook-delivery: spec analysée",
  );
  return {
    status: "ready",
    spec,
    flows: parsed.filter((file) => isFlowPath(file.path)),
    tree,
    blobs: blobsOf(tree, files),
  };
}

/** Lit les fichiers reconnus (flux et sections de document compris) de la tête listée. */
const readHead = (
  provider: GitProvider,
  auth: GitAuth,
  repo: RepoRef,
  listing: Parameters<typeof readSpecFiles>[0]["listing"],
  specPath: string | null,
) => readSpecFiles({ provider, auth, repo, listing, specPath, flows: true, docs: true });

/**
 * Indexe la tête d'une branche (lue à l'exécution) ; partagée par le webhook `push` et la passe P4
 * de la réconciliation. Une exception signifie une panne à classer par l'appelant.
 */
export async function indexBranch(
  deps: PushDeps,
  direct: GitProvider,
  target: Target,
  branch: string,
): Promise<DeliveryOutcome> {
  const { installation, repo } = target;
  const provider =
    deps.readCache === undefined
      ? direct
      : cachedGitReads(direct, deps.readCache, { installationId: installation.externalId });
  const auth = await provider.authenticate({
    installation: {
      id: installation.externalId,
      owner: { kind: installation.ownerKind, login: installation.ownerLogin },
    },
  });
  const ref: RepoRef = {
    owner: { kind: installation.ownerKind, login: repo.ownerLogin },
    name: repo.name,
  };
  const listing = await listHead(provider, auth, ref, branch);
  if (listing === undefined) {
    await deps.targets.deleteHead(target, branch);
    return processed();
  }
  const tree = treeOf(listing.files, repo.specPath);
  const known = await deps.targets.snapshotOf(repo.id, listing.ref);
  if (known?.status === "ready" && known.entitiesIndexed) {
    if (!known.treeIndexed) {
      // Instantané indexé avant l'arbre (TK-143) : complété une fois, les entités ne sont pas réécrites.
      const read = await readHead(provider, auth, ref, listing, repo.specPath);
      await deps.writer.completeTree(target, known.id, tree, blobsOf(tree, read));
    }
    await deps.targets.moveHead(target, branch, known.id);
    return processed();
  }
  if (recognizedSpecPaths(repo.specPath, listing.files, { flows: true }).length > MAX_SPEC_FILES) {
    await deps.writer.write(target, branch, listing.ref, {
      status: "failed",
      errorCode: "spec_too_large",
    });
    return failedWith("spec_too_large");
  }
  const files = await readHead(provider, auth, ref, listing, repo.specPath);
  const result = await deps.writer.write(
    target,
    branch,
    listing.ref,
    parsedSnapshot(deps, files, tree),
  );
  if (result.counterSkipped > 0) {
    deps.logger.warn(
      { ignoredIds: result.counterSkipped },
      "webhook-delivery: identifiants de feature hors plafond, compteur non relevé",
    );
  }
  return processed();
}

/**
 * Reconstruit l'index d'un `push`. Une exception signifie une panne à classer (transitoire ou
 * dépôt introuvable) ; tout autre résultat est métier et rendu tel quel.
 */
export async function handlePush(deps: PushDeps, push: PushJob): Promise<DeliveryOutcome> {
  const branch = branchOf(push.ref);
  if (branch === undefined) return ignored();
  const resolution = await deps.targets.resolve(push.installationId, push.repositoryId);
  if (resolution.kind === "unknown-installation") return ignored("unknown_installation");
  if (resolution.kind === "unknown-repo") return ignored("unknown_repo");
  const { target } = resolution;
  if (target.installation.status !== "active" || !carriesSpec(target)) return ignored();
  if (deps.provider === null) return failedWith("provider_unavailable");
  return indexBranch(deps, deps.provider, target, branch);
}
