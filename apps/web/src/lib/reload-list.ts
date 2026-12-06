import type { QueryClient } from "@tanstack/react-query";
import { orpc } from "./orpc.ts";

/** Où la ligne enregistrée apparaît après la relecture de la liste. */
export type Placement = "row" | "filtered" | "more" | "none";

interface ListPage {
  items: { specId: string }[];
  nextCursor: string | null;
}
interface Saved {
  specId?: string | undefined;
  status: string;
  priority: string;
}
interface Filters {
  status?: string | undefined;
  priority?: string | undefined;
  validation?: string | undefined;
  q?: string | undefined;
}

/** Relit la liste depuis le début (filtres gardés) et dit où se trouve la ligne enregistrée. */
export async function reloadList(
  queryClient: QueryClient,
  saved: Saved,
  filters: Filters,
): Promise<Placement> {
  const queryKey = orpc.spec.listFeatures.key();
  await queryClient.resetQueries({ queryKey });
  const query = queryClient.getQueryCache().findAll({ queryKey, type: "active" })[0];
  const pages = (query?.state.data as { pages: ListPage[] } | undefined)?.pages ?? [];
  if (pages.some((page) => page.items.some((item) => item.specId === saved.specId))) return "row";
  // Une recherche en cours : sans la ligne dans la liste, rien ne dit qu'elle y correspond.
  const visible =
    !filters.q &&
    !filters.validation &&
    (!filters.status || filters.status === saved.status) &&
    (!filters.priority || filters.priority === saved.priority);
  if (!visible) return "filtered";
  return pages.at(-1)?.nextCursor ? "more" : "none";
}
