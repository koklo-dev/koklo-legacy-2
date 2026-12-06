import type { SpecBatchErrorCode } from "@koklo/domain";
import type { Logger } from "@koklo/observability";
import { errorNameOf, QUEUE_DEFAULTS, TransientJobError, uuidFieldOf } from "../job-support.ts";
import { type CommitContext, commitBranch, failGroup } from "../spec-write/commit-group.ts";
import { classify } from "../spec-write/errors.ts";
import { failed } from "../spec-write/types.ts";
import type { SpecWriteJob, SpecWriteSettings } from "./spec-write.ts";

export { SPEC_COMMIT_QUEUE } from "@koklo/domain";

/** Essais, concurrence et délai de regroupement (secondes) de la file `spec-commit`. */
export interface SpecCommitSettings extends SpecWriteSettings {
  delaySeconds: number;
}

export const SPEC_COMMIT_DEFAULTS: Omit<SpecCommitSettings, "delaySeconds"> = QUEUE_DEFAULTS;

export interface SpecCommitDeps {
  commit: CommitContext;
  logger: Logger;
  retryLimit: number;
}

class SpecCommitTransientError extends TransientJobError<SpecBatchErrorCode> {
  constructor(code: SpecBatchErrorCode) {
    super("spec-commit", code);
    this.name = "SpecCommitTransientError";
  }
}

/**
 * Handler du job `{ batchId }` de la file `spec-commit` : commite TOUS les lots appliqués de la branche du lot (le lot
 * lui-même peut déjà l'avoir été par un job précédent de la rafale). Panne transitoire : le job relance, les lots restent
 * `applied`. Panne définitive ou dernier essai : les lots du groupe sont réglés, la tête de travail reconstruite. Le job
 * TERMINE toujours (un job en échec bloquerait la clé `repoId:branche`) sauf panne transitoire non finale.
 */
export function createSpecCommitHandler(deps: SpecCommitDeps) {
  return async (job: SpecWriteJob): Promise<void> => {
    const batchId = uuidFieldOf(job.data, "batchId");
    if (batchId === undefined) {
      deps.logger.warn({ jobId: job.id }, "spec-commit: payload invalide, job ignoré");
      return;
    }
    const anchor = await deps.commit.store.load(batchId);
    if (!anchor) return;
    const startedAt = Date.now();
    try {
      await commitBranch(deps.commit, anchor);
      deps.logger.info(
        { batchId, durationMs: Date.now() - startedAt },
        "spec-commit: branche commitée",
      );
    } catch (error) {
      const failure = classify(error);
      const lastAttempt = job.retryCount >= deps.retryLimit;
      deps.logger.warn(
        { batchId, lastAttempt, errorName: errorNameOf(error) },
        "spec-commit: panne",
      );
      if ("retry" in failure && !lastAttempt) throw new SpecCommitTransientError(failure.retry);
      await failGroup(
        deps.commit,
        anchor,
        "outcome" in failure ? failure.outcome : failed(failure.retry),
      );
    }
  };
}
