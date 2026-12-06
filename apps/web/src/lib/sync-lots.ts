import type { SpecBatchSubmitInput } from "@koklo/contract";
import {
  readStored,
  removeStored,
  type StorageScope,
  SYNC_LOTS_PREFIX,
  withOwner,
  writeStored,
} from "./feature-draft.ts";
import { isRecord } from "./feature-draft-schema.ts";
import { SAVED_DWELL_MS } from "./feature-tracking.ts";

/**
 * Lots appliqués à la tête de travail dont l'indicateur de synchronisation suit le commit (TK-144, B901 à B904).
 * Gardés en `localStorage` 24 h, cloisonnés par compte et par projet : un rechargement reprend le suivi.
 */
export const SYNC_LOTS_TTL_MS = 24 * 60 * 60 * 1000;
/** Au-delà, l'entrée n'est pas gardée : pas de « Réessayer », le texte demande de recommencer la saisie. */
export const MAX_INPUT_BYTES = 100_000;

export interface SyncLot {
  batchId: string;
  title: string;
  specId?: string | undefined;
  count?: number | undefined;
  /** Date ISO de l'enregistrement. */
  savedAt: string;
  /** Entrée de `specBatch.submit`, pour « Réessayer » ; absente si trop grosse. */
  input?: SpecBatchSubmitInput | undefined;
}
export type LotStatus = "queued" | "applied" | "committing" | "committed" | "failed" | "conflict";
/** Un lot suivi en mémoire : son dernier état lu, quand il a été vu appliqué, s'il est écarté. */
export interface TrackedLot {
  batchId: string;
  status: LotStatus;
  appliedAt: number | null;
  dismissed: boolean;
}
export type SyncState = "saved" | "syncing" | "synced" | "failed";

interface DeriveInput {
  lots: readonly TrackedLot[];
  /** `null` : tête pas encore lue ou illisible. */
  head: { pending: boolean } | null;
  now: number;
}

const FAILED: readonly LotStatus[] = ["failed", "conflict"];
const WRITING: readonly LotStatus[] = ["queued", "applied", "committing"];

/** Échec d'abord, puis « Enregistré » 2 s, puis « Synchronisation » tant qu'un lot ou la tête attend son commit. */
export function deriveSyncState({ lots, head, now }: DeriveInput): SyncState {
  if (lots.some((lot) => FAILED.includes(lot.status) && !lot.dismissed)) return "failed";
  if (lots.some((lot) => lot.appliedAt !== null && now - lot.appliedAt < SAVED_DWELL_MS))
    return "saved";
  if (head?.pending || lots.some((lot) => WRITING.includes(lot.status))) return "syncing";
  return "synced";
}

export const syncLotsKey = (projectId: string): string => `${SYNC_LOTS_PREFIX}${projectId}`;

export function keepInput(input: SpecBatchSubmitInput): SpecBatchSubmitInput | undefined {
  return JSON.stringify(input).length <= MAX_INPUT_BYTES ? input : undefined;
}

const isLot = (value: unknown): value is SyncLot =>
  isRecord(value) &&
  typeof value.batchId === "string" &&
  typeof value.title === "string" &&
  typeof value.savedAt === "string" &&
  !Number.isNaN(Date.parse(value.savedAt)) &&
  (value.specId === undefined || typeof value.specId === "string") &&
  (value.count === undefined || typeof value.count === "number") &&
  (value.input === undefined || isRecord(value.input));

const validRecord = (data: Record<string, unknown>): boolean =>
  Array.isArray(data.lots) && data.lots.every(isLot);

export function readSyncLots(
  scope: StorageScope | null,
  projectId: string,
  now: number = Date.now(),
): SyncLot[] {
  const data = readStored(syncLotsKey(projectId), scope, now, SYNC_LOTS_TTL_MS, validRecord);
  const lots = (data?.lots ?? []) as SyncLot[];
  return lots.filter((lot) => now - Date.parse(lot.savedAt) <= SYNC_LOTS_TTL_MS);
}

export function writeSyncLots(
  scope: StorageScope | null,
  projectId: string,
  lots: readonly SyncLot[],
  now: number = Date.now(),
): void {
  if (!scope) return;
  if (lots.length === 0) {
    removeStored(syncLotsKey(projectId));
    return;
  }
  writeStored(
    syncLotsKey(projectId),
    withOwner(scope, { lots, savedAt: new Date(now).toISOString() }),
  );
}
