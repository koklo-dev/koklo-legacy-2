import { revisionOf } from "@koklo/db";
import { isFlowPath, parseSpecFiles } from "@koklo/schema";
import { rowsOf } from "../webhook/index-rows.ts";
import { isDocSection } from "../webhook/push.ts";
import { type ApplyGit, isStale, nextTree, SpecContents } from "./apply-state.ts";
import type { ApplyStore, HeadState } from "./apply-store.ts";
import { touchesData } from "./auto-migrate.ts";
import { isMigrationKind } from "./paths.ts";
import { planBatch } from "./plan.ts";
import { conflicted, failed, type LoadedBatch, type Outcome } from "./types.ts";

/** Lot appliqué en base (ou résultat métier sans écriture) : le commit chez le fournisseur viendra ensuite. */
export type ApplyResult = Outcome | { readonly status: "applied" };

export interface ApplyContext {
  readonly store: ApplyStore;
  /** `null` : aucun fournisseur ; un dépôt sans arbre ne peut alors pas être complété. */
  readonly git: ApplyGit | null;
}

/** Tête de travail avec un arbre : complétée une fois chez git si la branche n'a jamais été indexée avec lui. */
async function headWithTree(
  ctx: ApplyContext,
  batch: LoadedBatch,
): Promise<(HeadState & { tree: NonNullable<HeadState["tree"]> }) | Outcome> {
  let head = await ctx.store.head(batch);
  if (!head?.tree) {
    if (ctx.git === null) return failed("PROVIDER_UNAVAILABLE");
    await ctx.git.complete(batch);
    head = await ctx.store.head(batch);
  }
  return head?.tree ? { ...head, tree: head.tree } : failed("INTERNAL");
}

/**
 * Applique un lot à la tête de travail, en base : arbre et blobs lus en base (aucun appel git quand l'arbre existe), `planBatch`
 * inchangé, arbre et index provisoires du résultat (réindexation complète des fichiers de l'arbre, B898), tête de travail
 * déplacée et lot `applied` dans une même transaction. Les résultats métier (périmé, conflit, spec invalide) n'écrivent rien.
 */
export async function applyBatch(
  ctx: ApplyContext,
  batch: LoadedBatch,
  options: { replay?: boolean } = {},
): Promise<ApplyResult> {
  const found = await headWithTree(ctx, batch);
  if ("status" in found) return found;
  const head = found;
  const revision = revisionOf(head);
  // Rejeu (tête étrangère, TK-143) : la base du lot est celle de l'ancienne tête, la péremption ne s'y applique plus.
  if (
    options.replay !== true &&
    (await isStale(ctx.store, batch, { snapshotId: head.snapshotId, revision }))
  ) {
    return conflicted("stale_base");
  }
  const operations = batch.operations;
  const migration = operations.some((operation) => isMigrationKind(operation.kind));
  const contents = new SpecContents(ctx.store, batch, head.tree, ctx.git, head.committedSha);
  const files = await contents.read({
    migration: migration || touchesData(operations),
    docs: operations.some((operation) => operation.kind.startsWith("doc.section.")),
  });
  const parentFiles = migration ? await ctx.git?.parentFiles(batch) : undefined;
  const plan = planBatch(batch, files, Object.keys(head.tree), parentFiles);
  if ("outcome" in plan) return plan.outcome;
  const next = nextTree(head.tree, plan.changes);
  contents.advance(next.tree, plan.changes);
  const indexed = (await contents.read({ flows: true, docs: true })).filter(
    (file) => !isDocSection(file.path),
  );
  const rows = rowsOf(
    parseSpecFiles(indexed).spec,
    indexed.filter((file) => isFlowPath(file.path)),
  );
  await ctx.store.applyProvisional(batch, {
    expectedHeadId: head.snapshotId,
    tree: next.tree,
    blobs: [...next.blobs, ...contents.learned],
    rows,
    report: plan.report,
    from: options.replay === true ? "applied" : "queued",
  });
  return { status: "applied" };
}
