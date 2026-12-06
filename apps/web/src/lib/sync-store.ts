import type { QueryClient } from "@tanstack/react-query";
import { errorCode } from "./api-error.ts";
import type { StorageScope } from "./feature-draft.ts";
import { describeSaveError } from "./feature-errors.ts";
import { SAVED_DWELL_MS, SYNC_LIMIT_MS, SYNC_POLL_MS } from "./feature-tracking.ts";
import { orpc } from "./orpc.ts";
import { type LotStatus, readSyncLots, type SyncLot, writeSyncLots } from "./sync-lots.ts";
import { stores } from "./sync-registry.ts";

/** Un lot suivi en mémoire : l'état lu, le moment où il a été vu appliqué, le motif d'un échec. */
export interface Entry {
  lot: SyncLot;
  status: LotStatus;
  appliedAt: number | null;
  reason: string | null;
}
export interface Context {
  queryClient: QueryClient;
  scope: StorageScope | null;
  exit: () => Promise<void>;
}
export interface ProjectStore {
  projectId: string;
  entries: readonly Entry[];
  listeners: Set<() => void>;
  consumers: number;
  ctx: Context | null;
  scope: StorageScope | null;
  hydrated: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const ACTIVE: readonly LotStatus[] = ["queued", "applied", "committing"];
const FAILED: readonly LotStatus[] = ["failed", "conflict"];
export const isActive = (entry: Entry): boolean => ACTIVE.includes(entry.status);
export const isFailed = (entry: Entry): boolean => FAILED.includes(entry.status);

export function storeOf(projectId: string): ProjectStore {
  let store = stores.get(projectId);
  if (!store) {
    store = {
      projectId,
      entries: [],
      listeners: new Set(),
      consumers: 0,
      ctx: null,
      scope: null,
      hydrated: false,
      timer: undefined,
    };
    stores.set(projectId, store);
  }
  return store;
}

function set(store: ProjectStore, entries: readonly Entry[]): void {
  store.entries = entries;
  writeSyncLots(
    store.scope,
    store.projectId,
    entries.map((entry) => entry.lot),
  );
  for (const listener of store.listeners) listener();
  ensurePolling(store);
}

const hidden = (): boolean => document.visibilityState === "hidden";

function ensurePolling(store: ProjectStore, delay: number = SYNC_POLL_MS): void {
  if (store.timer || store.consumers === 0 || hidden() || !store.entries.some(isActive)) return;
  store.timer = setTimeout(() => {
    store.timer = undefined;
    void tick(store).then(() => ensurePolling(store));
  }, delay);
}

/** Motif d'un lot refusé : texte du contrat d'erreurs, et pour un conflit les éléments qui ont changé ailleurs. */
function reasonOf(batch: Awaited<ReturnType<typeof orpc.specBatch.get.call>>): string {
  const view = describeSaveError({ source: "batch", batch }, { role: undefined, mode: "create" });
  if (batch.status !== "conflict") return view.text;
  const ids = [...new Set(batch.report?.issues.flatMap((i) => (i.entityId ? [i.entityId] : [])))];
  if (ids.length === 0) return `${view.text} Le contenu a changé ailleurs dans la spec.`;
  return `${ids.join(", ")} ${ids.length > 1 ? "ont changé" : "a changé"} ailleurs dans la spec.`;
}

function applyRead(store: ProjectStore, batchId: string, status: LotStatus, reason: string | null) {
  const { queryClient } = store.ctx ?? {};
  const next = store.entries.flatMap((entry): Entry[] => {
    if (entry.lot.batchId !== batchId) return [entry];
    return status === "committed" ? [] : [{ ...entry, status, reason }];
  });
  set(store, next);
  if (!queryClient) return;
  if (status === "committed") {
    const key = orpc.spec.head.queryOptions({ input: { projectId: store.projectId } }).queryKey;
    void queryClient.invalidateQueries({ queryKey: key });
  } else if (FAILED.includes(status)) {
    void queryClient.invalidateQueries({ queryKey: orpc.spec.key() });
  }
}

async function readEntry(store: ProjectStore, entry: Entry): Promise<void> {
  const { batchId } = entry.lot;
  try {
    const batch = await orpc.specBatch.get.call({ projectId: store.projectId, batchId });
    const failed = FAILED.includes(batch.status);
    applyRead(store, batchId, batch.status, failed ? reasonOf(batch) : null);
  } catch (error) {
    const code = errorCode(error);
    if (code === "UNAUTHORIZED") void store.ctx?.exit();
    else if (code === "NOT_FOUND") applyRead(store, batchId, "committed", null);
  }
}

/** Une relecture de chaque lot non terminal ; au-delà de 5 minutes un lot n'est plus suivi. */
async function tick(store: ProjectStore): Promise<void> {
  const now = Date.now();
  const expired = (entry: Entry) =>
    isActive(entry) && now - Date.parse(entry.lot.savedAt) > SYNC_LIMIT_MS;
  if (store.entries.some(expired))
    set(
      store,
      store.entries.filter((e) => !expired(e)),
    );
  for (const entry of store.entries.filter(isActive)) await readEntry(store, entry);
}

/** Enregistre un lot appliqué (ou en file) dans le suivi du projet ; un lot déjà suivi est remplacé. */
export function trackLot(
  projectId: string,
  scope: StorageScope | null,
  lot: SyncLot,
  status: LotStatus,
  reason: string | null = null,
): void {
  const store = storeOf(projectId);
  store.scope = scope ?? store.scope;
  const appliedAt = status === "applied" ? Date.now() : null;
  const others = store.entries.filter((entry) => entry.lot.batchId !== lot.batchId);
  set(store, [...others, { lot, status, appliedAt, reason }]);
  // « Enregistré » dure 2 s : un nouveau rendu à l'échéance passe à « Synchronisation ».
  if (appliedAt !== null) setTimeout(() => set(store, [...store.entries]), SAVED_DWELL_MS);
}

/** Retire des lots du suivi (annulés, ou remplacés par leur nouvel envoi). */
export function dropLots(projectId: string, batchIds: readonly string[]): void {
  const store = storeOf(projectId);
  set(
    store,
    store.entries.filter((entry) => !batchIds.includes(entry.lot.batchId)),
  );
}

function hydrate(store: ProjectStore, scope: StorageScope | null): void {
  if (store.hydrated || !scope) return;
  store.hydrated = true;
  const known = new Set(store.entries.map((entry) => entry.lot.batchId));
  const stored = readSyncLots(scope, store.projectId).filter((lot) => !known.has(lot.batchId));
  const entries = stored.map(
    (lot): Entry => ({ lot, status: "applied", appliedAt: null, reason: null }),
  );
  if (entries.length > 0) set(store, [...store.entries, ...entries]);
}

/** Un consommateur de plus : la relecture démarre au premier, s'arrête au dernier. Renvoie le désabonnement. */
export function acquire(projectId: string, ctx: Context): () => void {
  const store = storeOf(projectId);
  store.consumers += 1;
  store.ctx = ctx;
  store.scope = ctx.scope ?? store.scope;
  hydrate(store, ctx.scope);
  const onVisible = () => {
    if (!hidden()) ensurePolling(store, 0);
  };
  document.addEventListener("visibilitychange", onVisible);
  ensurePolling(store);
  return () => {
    document.removeEventListener("visibilitychange", onVisible);
    store.consumers -= 1;
    if (store.consumers === 0) {
      clearTimeout(store.timer);
      store.timer = undefined;
    }
  };
}

export function subscribe(projectId: string, listener: () => void): () => void {
  const store = storeOf(projectId);
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}
