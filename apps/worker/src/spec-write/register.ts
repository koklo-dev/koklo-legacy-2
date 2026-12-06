import { type PrismaClient, withTenantIsolation } from "@koklo/db";
import {
  type GitProvider,
  SPEC_COMMIT_DELAY_SECONDS,
  SPEC_COMMIT_QUEUE,
  specWriteSingletonKey,
} from "@koklo/domain";
import { createOctokitGitProvider, type GitReadCache } from "@koklo/github";
import type { Logger } from "@koklo/observability";
import type { PgBoss } from "pg-boss";
import type { WorkerConfig } from "../config.ts";
import {
  createSpecApplyHandler,
  SPEC_APPLY_DEFAULTS,
  SPEC_APPLY_QUEUE,
} from "../jobs/spec-apply.ts";
import {
  createSpecCommitHandler,
  SPEC_COMMIT_DEFAULTS,
  type SpecCommitSettings,
} from "../jobs/spec-commit.ts";
import {
  createSpecWriteHandler,
  SPEC_WRITE_DEFAULTS,
  SPEC_WRITE_QUEUE,
  type SpecWriteSettings,
} from "../jobs/spec-write.ts";
import { instrumentJob } from "../observability.ts";
import { IndexWriter } from "../webhook/index-writer.ts";
import { TargetStore } from "../webhook/target-store.ts";
import type { ApplyContext } from "./apply.ts";
import { createApplyGit } from "./apply-git.ts";
import { ApplyStore } from "./apply-store.ts";
import { CommitStore } from "./commit-store.ts";
import type { SpecWriteStore } from "./store.ts";

/** Latence de prise d'un lot : `submit` l'attend de façon synchrone. */
const POLLING_INTERVAL_SECONDS = 0.5;
/** Un lot dure une lecture de la spec et un commit ; au-delà, pg-boss considère le job perdu. */
const EXPIRE_IN_SECONDS = 300;

/** Fournisseur injecté (tests) ou adaptateur GitHub de l'App configurée ; `null` sans l'un ni l'autre. */
export function providerOf(config: WorkerConfig, injected?: GitProvider): GitProvider | null {
  if (injected) return injected;
  const app = config.githubApp;
  return app ? createOctokitGitProvider({ ...app, now: () => new Date() }) : null;
}

/**
 * File `spec-write` en `key_strict_fifo` (ordre par clé `repoId:branche`, jamais deux lots
 * simultanés sur une branche), créée puis réglée par le worker ; plusieurs consommateurs locaux
 * pour que des branches différentes avancent ensemble.
 */
export async function registerSpecWrite(
  boss: PgBoss,
  logger: Logger,
  deps: { store: SpecWriteStore; provider: GitProvider | null; readCache?: GitReadCache },
  overrides: Partial<SpecWriteSettings> = {},
): Promise<void> {
  const settings = { ...SPEC_WRITE_DEFAULTS, ...overrides };
  const options = {
    retryLimit: settings.retryLimit,
    retryDelay: settings.retryDelaySeconds,
    retryBackoff: true,
    expireInSeconds: EXPIRE_IN_SECONDS,
  };
  await boss.createQueue(SPEC_WRITE_QUEUE, { ...options, policy: "key_strict_fifo" });
  // `createQueue` ne réécrit pas une file existante ; la politique, elle, ne change jamais.
  await boss.updateQueue(SPEC_WRITE_QUEUE, options);
  const handler = createSpecWriteHandler({ ...deps, logger, retryLimit: settings.retryLimit });
  await boss.work(
    SPEC_WRITE_QUEUE,
    { localConcurrency: settings.concurrency, pollingIntervalSeconds: POLLING_INTERVAL_SECONDS },
    instrumentJob(logger, SPEC_WRITE_QUEUE, handler),
  );
}

interface ApplyDeps {
  store: SpecWriteStore;
  raw: PrismaClient;
  provider: GitProvider | null;
  readCache?: GitReadCache;
}

/** Contexte d'application d'un lot : base, et lectures git de repli (arbre à compléter, blob jamais lu) si un fournisseur existe. */
function applyContextOf(logger: Logger, deps: ApplyDeps): ApplyContext {
  const store = new ApplyStore(deps.raw);
  const { provider, readCache } = deps;
  const git =
    provider === null
      ? null
      : createApplyGit(provider, store, {
          targets: new TargetStore(deps.raw, withTenantIsolation(deps.raw)),
          writer: new IndexWriter(withTenantIsolation(deps.raw)),
          provider,
          logger,
          ...(readCache === undefined ? {} : { readCache }),
        });
  return { store, git };
}

/** Enfile le commit groupé de la branche du lot : même clé que `spec-apply`, délai de regroupement avant la prise. */
const commitEnqueuer =
  (boss: PgBoss, delaySeconds: number) =>
  async (batch: { id: string; repo: { id: string }; branch: string }): Promise<void> => {
    await boss.send(
      SPEC_COMMIT_QUEUE,
      { batchId: batch.id },
      {
        singletonKey: specWriteSingletonKey(batch.repo.id, batch.branch),
        startAfter: delaySeconds,
      },
    );
  };

/**
 * File `spec-apply` : applique un lot à la tête de travail en base, sans fournisseur git quand l'arbre existe. Même
 * politique `key_strict_fifo` et même clé `repoId:branche` que `spec-write` : une branche, un lot à la fois, dans l'ordre.
 * Un lot appliqué enfile le commit groupé (`spec-commit`) après `commitDelaySeconds`.
 */
export async function registerSpecApply(
  boss: PgBoss,
  logger: Logger,
  deps: ApplyDeps,
  overrides: Partial<SpecWriteSettings> = {},
  commitDelaySeconds: number = SPEC_COMMIT_DELAY_SECONDS,
): Promise<void> {
  const settings = { ...SPEC_APPLY_DEFAULTS, ...overrides };
  const options = {
    retryLimit: settings.retryLimit,
    retryDelay: settings.retryDelaySeconds,
    retryBackoff: true,
    expireInSeconds: EXPIRE_IN_SECONDS,
  };
  await boss.createQueue(SPEC_APPLY_QUEUE, { ...options, policy: "key_strict_fifo" });
  await boss.updateQueue(SPEC_APPLY_QUEUE, options);
  const handler = createSpecApplyHandler({
    store: deps.store,
    apply: applyContextOf(logger, deps),
    logger,
    retryLimit: settings.retryLimit,
    afterApplied: commitEnqueuer(boss, commitDelaySeconds),
  });
  await boss.work(
    SPEC_APPLY_QUEUE,
    { localConcurrency: settings.concurrency, pollingIntervalSeconds: POLLING_INTERVAL_SECONDS },
    instrumentJob(logger, SPEC_APPLY_QUEUE, handler),
  );
}

/**
 * File `spec-commit` : un commit par rafale de lots appliqués d'une branche (trailers `Koklo-Ops` par lot), essais à délai
 * croissant. `key_strict_fifo` sur la même clé de branche : jamais deux commits simultanés d'une branche.
 */
export async function registerSpecCommit(
  boss: PgBoss,
  logger: Logger,
  deps: ApplyDeps & { provider: GitProvider },
  overrides: Partial<SpecCommitSettings> = {},
): Promise<void> {
  const settings = { ...SPEC_COMMIT_DEFAULTS, ...overrides };
  const options = {
    retryLimit: settings.retryLimit,
    retryDelay: settings.retryDelaySeconds,
    retryBackoff: true,
    expireInSeconds: EXPIRE_IN_SECONDS,
  };
  await boss.createQueue(SPEC_COMMIT_QUEUE, { ...options, policy: "key_strict_fifo" });
  await boss.updateQueue(SPEC_COMMIT_QUEUE, options);
  const handler = createSpecCommitHandler({
    commit: {
      store: deps.store,
      commits: new CommitStore(deps.raw),
      apply: applyContextOf(logger, deps),
      provider: deps.provider,
      logger,
    },
    logger,
    retryLimit: settings.retryLimit,
  });
  await boss.work(
    SPEC_COMMIT_QUEUE,
    { localConcurrency: settings.concurrency, pollingIntervalSeconds: POLLING_INTERVAL_SECONDS },
    instrumentJob(logger, SPEC_COMMIT_QUEUE, handler),
  );
}
