import { GitConflictError, type GitProvider, KOKLO_BOT_AUTHOR } from "@koklo/domain";
import type { Logger } from "@koklo/observability";
import { type ApplyContext, applyBatch } from "./apply.ts";
import { changesOf, diffTrees } from "./commit-diff.ts";
import type { BranchScope, CommitStore, PendingChain } from "./commit-store.ts";
import { RECOVERY_WINDOW } from "./constants.ts";
import { gitSession, tagCommit } from "./execute.ts";
import { ideaTagOf } from "./idea-payload.ts";
import { buildGroupedMessage, opsTrailersOf } from "./message.ts";
import { withSpecPath } from "./paths.ts";
import type { SpecWriteStore } from "./store.ts";
import { failed, type LoadedBatch, type Outcome } from "./types.ts";

export interface CommitContext {
  readonly store: SpecWriteStore;
  readonly commits: CommitStore;
  /** Application d'un lot (rejeu après une tête étrangère) et lecture des blobs ; son `git` complète l'indexation de la tête. */
  readonly apply: ApplyContext;
  readonly provider: GitProvider;
  readonly logger: Logger;
}

/** Passes d'un job : un commit, ou un rejeu puis un commit ; au-delà, le job rend la main (la réconciliation reprend). */
const MAX_PASSES = 6;

const scopeOf = (batch: LoadedBatch): BranchScope => ({
  organizationId: batch.organizationId,
  repoId: batch.repo.id,
  branch: batch.branch,
});

/** Lots du groupe : jusqu'au premier lot de version `idea-vN` inclus, que le tag désigne exactement. */
function groupOf(batches: readonly LoadedBatch[]): LoadedBatch[] {
  const cut = batches.findIndex((batch) => ideaTagOf(batch.operations) !== undefined);
  return cut < 0 ? [...batches] : batches.slice(0, cut + 1);
}

/** Rejoue les lots `applied` sur la tête commitée : chacun est ré-appliqué, ceux qui ne passent plus sont réglés. */
export async function replay(ctx: CommitContext, anchor: LoadedBatch): Promise<void> {
  const ids = await ctx.commits.reset(scopeOf(anchor));
  for (const id of ids) {
    const batch = await ctx.store.load(id);
    if (batch?.status !== "applied") continue;
    const result = await applyBatch(ctx.apply, batch, { replay: true });
    if (result.status !== "applied") await ctx.store.settle(batch, result);
  }
}

/** Lots de la chaîne, dans l'ordre d'application, tels qu'ils sont en base ; `undefined` si la base et la chaîne divergent. */
async function loadChain(ctx: CommitContext, chain: PendingChain, anchor: LoadedBatch) {
  const applied = await ctx.commits.appliedIds(scopeOf(anchor));
  const linked = chain.pending.map((link) => link.batchId);
  if (applied.length !== linked.length || applied.some((id) => !linked.includes(id))) {
    return undefined;
  }
  const batches: LoadedBatch[] = [];
  for (const id of linked) {
    const batch = await ctx.store.load(id);
    if (batch?.status !== "applied") return undefined;
    batches.push(batch);
  }
  return batches;
}

/** Commit déjà écrit pour des lots du groupe (crash entre le commit et la base) : sha et lots qu'il porte. */
async function recovered(
  ctx: CommitContext,
  session: Awaited<ReturnType<typeof gitSession>>,
  anchor: LoadedBatch,
  group: readonly LoadedBatch[],
): Promise<{ sha: string; batches: LoadedBatch[] } | undefined> {
  const commits = await ctx.provider.listCommits({
    ...session,
    ref: anchor.branch,
    limit: RECOVERY_WINDOW,
  });
  for (const commit of commits) {
    const cited = new Set(opsTrailersOf(commit.message));
    const batches = group.filter((batch) => cited.has(batch.id));
    if (batches.length > 0) return { sha: commit.sha, batches };
  }
  return undefined;
}

/** Message du commit : un trailer par lot, auteurs et contributeurs de chacun relus en base. */
async function messageOf(ctx: CommitContext, group: readonly LoadedBatch[]): Promise<string> {
  const batches = [];
  for (const batch of group) {
    batches.push({
      batchId: batch.id,
      message: batch.message,
      operations: batch.operations,
      author: await ctx.store.author(batch),
      coAuthors: await ctx.store.coAuthors(batch),
    });
  }
  return buildGroupedMessage(batches);
}

/** Écrit UN commit : différence des arbres (blobs en base, aucun `readFile`), gardé par la tête lue. */
async function writeGroupCommit(
  ctx: CommitContext,
  session: Awaited<ReturnType<typeof gitSession>>,
  scope: BranchScope,
  input: { anchor: LoadedBatch; group: readonly LoadedBatch[]; chain: PendingChain; head: string },
): Promise<string | undefined> {
  const { anchor, group, chain } = input;
  const last = chain.pending[group.length - 1];
  const base = chain.base;
  if (!last || !base) return undefined;
  const [from, to] = [
    await ctx.commits.treeOf(scope, base.id),
    await ctx.commits.treeOf(scope, last.snapshotId),
  ];
  if (!from || !to) return undefined;
  const diff = diffTrees(from, to);
  const contents = await ctx.apply.store.blobs(
    anchor,
    diff.upserts.map((file) => file.sha),
  );
  const { specPath } = anchor.repo;
  const files = changesOf(diff, contents, (path) => withSpecPath(specPath, path));
  if (files.length === 0) return input.head;
  try {
    const commit = await ctx.provider.writeCommit({
      ...session,
      branch: anchor.branch,
      files,
      author: KOKLO_BOT_AUTHOR,
      message: await messageOf(ctx, group),
      expectedHeadSha: input.head,
    });
    return commit.sha;
  } catch (error) {
    if (error instanceof GitConflictError && error.reason === "stale-sha") return undefined;
    throw error;
  }
}

/** Tags `idea-vN` des lots commités ; les lots dont le tag existe déjà ailleurs sont réglés en conflit. */
async function tagGroup(
  ctx: CommitContext,
  session: Awaited<ReturnType<typeof gitSession>>,
  batches: readonly LoadedBatch[],
  sha: string,
): Promise<Set<string>> {
  const conflicts = new Set<string>();
  for (const batch of batches) {
    const name = ideaTagOf(batch.operations);
    if (name === undefined) continue;
    const result = await tagCommit({ provider: ctx.provider, ...session }, name, sha);
    if (result === "conflict") conflicts.add(batch.id);
  }
  return conflicts;
}

/**
 * Un passage : relit la tête chez le fournisseur ; tête étrangère -> indexation puis rejeu (rend `again`) ; sinon UN commit
 * pour les lots appliqués (reprise par trailers d'abord), tags, règlement en base. `done` : la branche n'a plus de lot appliqué
 * à commiter dans ce passage.
 */
async function pass(ctx: CommitContext, anchor: LoadedBatch): Promise<"done" | "again"> {
  const scope = scopeOf(anchor);
  const chain = await ctx.commits.chain(scope);
  if (
    !chain ||
    (chain.pending.length === 0 && (await ctx.commits.appliedIds(scope)).length === 0)
  ) {
    return "done";
  }
  const batches = await loadChain(ctx, chain, anchor);
  if (!batches) {
    await replay(ctx, anchor);
    return "again";
  }
  const group = groupOf(batches);
  const session = await gitSession(ctx.provider, anchor);
  const found = await recovered(ctx, session, anchor, group);
  let sha = found?.sha;
  if (sha === undefined) {
    const listing = await ctx.provider.listFiles({ ...session, ref: anchor.branch });
    if (chain.base?.commitSha !== listing.ref) {
      await ctx.apply.git?.complete(anchor);
      await replay(ctx, anchor);
      return "again";
    }
    sha = await writeGroupCommit(ctx, session, scope, { anchor, group, chain, head: listing.ref });
    if (sha === undefined) return "again";
  }
  const committed = found?.batches ?? group;
  const conflicts = await tagGroup(ctx, session, committed, sha);
  const links = chain.pending.slice(0, committed.length);
  await ctx.commits.finalize(scope, {
    sha,
    lastSnapshotId: links.at(-1)?.snapshotId ?? "",
    intermediateIds: links.slice(0, -1).map((link) => link.snapshotId),
    committedIds: committed.filter((batch) => !conflicts.has(batch.id)).map((batch) => batch.id),
    conflictIds: [...conflicts],
  });
  return chain.pending.length > committed.length ? "again" : "done";
}

/**
 * Commite les lots appliqués de la branche du lot `anchor` : en boucle jusqu'à ce qu'il n'en reste plus (une rafale tient en
 * un commit, un lot de version `idea-vN` ferme son groupe). Une panne est levée telle quelle : l'appelant la classe.
 */
export async function commitBranch(ctx: CommitContext, anchor: LoadedBatch): Promise<void> {
  for (let attempt = 0; attempt < MAX_PASSES; attempt++) {
    if ((await pass(ctx, anchor)) === "done") return;
  }
}

/**
 * Panne définitive d'un commit (essais épuisés ou refus du fournisseur) : les lots appliqués du groupe sont réglés avec le
 * résultat, puis la tête de travail est reconstruite sans eux (ceux qui suivent sont rejoués).
 */
export async function failGroup(
  ctx: CommitContext,
  anchor: LoadedBatch,
  outcome: Outcome = failed("INTERNAL"),
): Promise<void> {
  const batches: LoadedBatch[] = [];
  for (const id of await ctx.commits.appliedIds(scopeOf(anchor))) {
    const batch = await ctx.store.load(id);
    if (batch?.status === "applied") batches.push(batch);
  }
  for (const batch of groupOf(batches)) await ctx.store.settle(batch, outcome);
  await replay(ctx, anchor);
}
