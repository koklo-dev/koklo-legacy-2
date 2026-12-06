import type { FeatureSummary } from "@koklo/contract";
import type { WriteMeta, WritePhase } from "./use-feature-submit.ts";

/** Une ligne de la liste : une fonctionnalité lue, ou la valeur en cours d'enregistrement (B907). */
export interface FeatureRowItem extends FeatureSummary {
  /** Valeur envoyée, pas encore écrite : la ligne porte « Enregistrement… ». */
  pending?: true;
}
export interface PendingWrite {
  phase: WritePhase;
  meta: Pick<
    WriteMeta,
    "kind" | "specId" | "title" | "status" | "priority" | "count" | "inPlace"
  > | null;
}

const BEFORE_APPLIED: readonly WritePhase[] = ["sending", "tracking"];
const PRIORITIES = ["must", "should", "could", "wont"];

function rowWith(row: FeatureSummary, meta: NonNullable<PendingWrite["meta"]>): FeatureRowItem {
  const priority = PRIORITIES.includes(meta.priority)
    ? (meta.priority as FeatureSummary["priority"])
    : row.priority;
  return { ...row, title: meta.title, priority, pending: true };
}

/**
 * Entre l'envoi et `applied`, la ligne écrite montre ce que la personne a saisi : la ligne modifiée prend sa valeur, une
 * création ajoute une ligne provisoire en tête, sans identifiant. Elle disparaît dès que la liste relue la porte.
 */
export function withPendingRow(
  items: readonly FeatureSummary[],
  total: number,
  write: PendingWrite,
): { items: readonly FeatureRowItem[]; total: number } {
  const { meta } = write;
  const writing = meta && BEFORE_APPLIED.includes(write.phase) && !meta.count && !meta.inPlace;
  if (!writing || (meta.kind !== "create" && meta.kind !== "update")) return { items, total };
  if (meta.kind === "create") {
    const blank: FeatureSummary = {
      specId: "" as FeatureSummary["specId"],
      title: meta.title,
      status: "brouillon",
      priority: "should",
      filePath: "",
      criteriaCount: 0,
      validation: "to_validate",
    };
    return { items: [rowWith(blank, meta), ...items], total: total + 1 };
  }
  if (!items.some((item) => item.specId === meta.specId)) return { items, total };
  return {
    items: items.map((item) => (item.specId === meta.specId ? rowWith(item, meta) : item)),
    total,
  };
}
