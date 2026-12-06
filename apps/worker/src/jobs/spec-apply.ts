import type { SpecBatchErrorCode } from "@koklo/domain";
import type { Logger } from "@koklo/observability";
import { errorNameOf, QUEUE_DEFAULTS, TransientJobError, uuidFieldOf } from "../job-support.ts";
import { type ApplyContext, applyBatch } from "../spec-write/apply.ts";
import { classify } from "../spec-write/errors.ts";
import { integrityProblem } from "../spec-write/paths.ts";
import type { SpecWriteStore } from "../spec-write/store.ts";
import { failed, type LoadedBatch, type Outcome } from "../spec-write/types.ts";
import type { SpecWriteJob, SpecWriteSettings } from "./spec-write.ts";

export { SPEC_APPLY_QUEUE } from "@koklo/domain";

export const SPEC_APPLY_DEFAULTS: SpecWriteSettings = QUEUE_DEFAULTS;

export interface SpecApplyDeps {
  store: SpecWriteStore;
  apply: ApplyContext;
  logger: Logger;
  retryLimit: number;
  /** Enfile le commit groupé de la branche du lot appliqué (délai de regroupement compris) ; une panne est sans effet sur le lot. */
  afterApplied?: (batch: LoadedBatch) => Promise<void>;
}

class SpecApplyTransientError extends TransientJobError<SpecBatchErrorCode> {
  constructor(code: SpecBatchErrorCode) {
    super("spec-apply", code);
    this.name = "SpecApplyTransientError";
  }
}

/** Une exécution : `applied` ou résultat métier, ou exception si la panne est transitoire et non finale. */
async function attemptApply(
  deps: SpecApplyDeps,
  batch: LoadedBatch,
  lastAttempt: boolean,
): Promise<Outcome | { status: "applied" }> {
  const problem = integrityProblem(batch);
  if (problem !== undefined) {
    deps.logger.error(
      { batchId: batch.id, field: problem },
      "spec-apply: données du lot invalides",
    );
    return failed("INTERNAL");
  }
  try {
    return await applyBatch(deps.apply, batch);
  } catch (error) {
    const failure = classify(error);
    if ("outcome" in failure) return failure.outcome;
    deps.logger.warn(
      { batchId: batch.id, code: failure.retry, lastAttempt, errorName: errorNameOf(error) },
      "spec-apply: panne transitoire",
    );
    if (!lastAttempt) throw new SpecApplyTransientError(failure.retry);
    return failed(failure.retry);
  }
}

/** Le lot est appliqué : le commit est enfilé ; si l'enfilage échoue, la réconciliation (P2) reprend les lots `applied`. */
async function enqueueCommit(deps: SpecApplyDeps, batch: LoadedBatch): Promise<void> {
  try {
    await deps.afterApplied?.(batch);
  } catch (error) {
    deps.logger.warn(
      { batchId: batch.id, errorName: errorNameOf(error) },
      "spec-apply: commit non enfilé, repris par la réconciliation",
    );
  }
}

/**
 * Handler du job `{ batchId }` de la file `spec-apply`. Seul un lot `queued` est pris : appliqué, terminal ou encore porté par
 * l'ancienne file `spec-write` (`committing`), il est ignoré. Un résultat métier est écrit sur le lot et le job TERMINE
 * normalement (un job en échec bloquerait la clé `repoId:branche`) ; `applied` est écrit par l'application elle-même.
 */
export function createSpecApplyHandler(deps: SpecApplyDeps) {
  return async (job: SpecWriteJob): Promise<void> => {
    const batchId = uuidFieldOf(job.data, "batchId");
    if (batchId === undefined) {
      deps.logger.warn({ jobId: job.id }, "spec-apply: payload invalide, job ignoré");
      return;
    }
    const batch = await deps.store.load(batchId);
    if (batch?.status !== "queued") return;
    const startedAt = Date.now();
    const result = await attemptApply(deps, batch, job.retryCount >= deps.retryLimit);
    if (result.status !== "applied") await deps.store.settle(batch, result);
    else await enqueueCommit(deps, batch);
    deps.logger.info(
      {
        batchId,
        status: result.status,
        operations: batch.operations.length,
        durationMs: Date.now() - startedAt,
      },
      "spec-apply: lot réglé",
    );
  };
}
