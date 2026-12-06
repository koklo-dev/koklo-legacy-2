import type { GitProvider } from "@koklo/domain";
import { readSpecFiles } from "../spec-read/read-spec.ts";
import { indexBranch, type PushDeps } from "../webhook/push.ts";
import type { ApplyGit } from "./apply-state.ts";
import type { ApplyStore } from "./apply-store.ts";
import { gitSession, parentFilesOf } from "./execute.ts";
import { withSpecPath } from "./paths.ts";

/**
 * Lectures git de `spec-apply` : seulement quand la base ne suffit pas (arbre à compléter, blob jamais lu, état au parent d'une
 * migration). `push` : les dépendances de l'indexeur du webhook, dont le fournisseur déjà enveloppé du cache de lectures.
 */
export function createApplyGit(provider: GitProvider, store: ApplyStore, push: PushDeps): ApplyGit {
  return {
    async complete(batch) {
      const target = await store.target(batch);
      if (target === null) throw new Error("spec-apply: dépôt introuvable");
      const outcome = await indexBranch(push, provider, target, batch.branch);
      if (outcome.status === "failed") throw new Error("spec-apply: indexation impossible");
    },
    async readAt(batch, sha, paths) {
      const { auth, repo } = await gitSession(provider, batch);
      const { specPath } = batch.repo;
      // La lecture de la spec n'a qu'une implémentation (`readSpecFiles`) : les chemins demandés lui sont donnés comme listage.
      const listing = {
        ref: sha,
        files: paths.map((path) => ({ path: withSpecPath(specPath, path) })),
      };
      return readSpecFiles({
        provider,
        auth,
        repo,
        listing,
        specPath,
        flows: true,
        migration: true,
        docs: true,
      });
    },
    async parentFiles(batch) {
      const { auth, repo } = await gitSession(provider, batch);
      return parentFilesOf({ provider, auth, repo, batch });
    },
  };
}
