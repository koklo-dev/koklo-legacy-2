"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { errorCode } from "./api-error.ts";
import { SYNC_POLL_MS } from "./feature-tracking.ts";
import { orpc } from "./orpc.ts";
import { UUID } from "./shell-routes.ts";
import { deriveSyncState, type SyncLot, type SyncState } from "./sync-lots.ts";
import {
  acquire,
  dropLots,
  type Entry,
  isFailed,
  storeOf,
  subscribe,
  trackLot,
} from "./sync-store.ts";
import { useStorageScope } from "./use-storage-scope.ts";
import { useUnauthorizedExit } from "./use-unauthorized-exit.ts";

export interface FailedLot {
  batchId: string;
  specId?: string | undefined;
  title: string;
  reason: string;
  /** L'entrée du lot est gardée : « Réessayer » peut la renvoyer. */
  canRetry: boolean;
}
export const RESTART_TEXT = "Recommencez votre saisie.";

const newKey = (): string => `retry-${crypto.randomUUID()}`;
const EMPTY: readonly Entry[] = [];

/** Le focus revient au titre de la page : le bandeau disparaît avec l'élément qui l'avait. */
const focusTitle = (): void => document.querySelector<HTMLElement>("h1")?.focus();

function failedOf(entries: readonly Entry[]): FailedLot[] {
  return entries.filter(isFailed).map((entry) => ({
    batchId: entry.lot.batchId,
    specId: entry.lot.specId,
    title: entry.lot.title,
    reason: entry.reason ?? "",
    canRetry: Boolean(entry.lot.input),
  }));
}

/** Renvoie les lots refusés qui ont gardé leur entrée, un par un, sur la version relue à chaque fois. */
function useRetry(
  projectId: string,
  exit: () => Promise<void>,
  scope: ReturnType<typeof useStorageScope>,
) {
  const queryClient = useQueryClient();
  const submit = useMutation(orpc.specBatch.submit.mutationOptions());
  const [retrying, setRetrying] = useState(false);
  const retry = useCallback(async () => {
    setRetrying(true);
    const failed = storeOf(projectId).entries.filter((entry) => isFailed(entry) && entry.lot.input);
    try {
      for (const { lot } of failed) {
        const head = await queryClient.fetchQuery(
          orpc.spec.head.queryOptions({ input: { projectId }, staleTime: 0 }),
        );
        const input = { ...lot.input, idempotencyKey: newKey(), baseSha: head?.commitSha };
        const out = await submit.mutateAsync(input as NonNullable<SyncLot["input"]>);
        dropLots(projectId, [lot.batchId]);
        if (out.status === "committed") continue;
        trackLot(
          projectId,
          scope,
          { ...lot, batchId: out.id, savedAt: new Date().toISOString() },
          out.status,
        );
      }
      focusTitle();
    } catch (error) {
      if (errorCode(error) === "UNAUTHORIZED") void exit();
    } finally {
      setRetrying(false);
    }
  }, [projectId, queryClient, submit, scope, exit]);
  return { retry, retrying };
}

/**
 * Indicateur de synchronisation d'un projet (TK-144, B901 à B904) : états `saved`, `syncing`, `synced`, `failed`,
 * lots refusés après `applied` et leurs actions. Un seul suivi par projet, partagé par l'indicateur et le bandeau.
 */
export function useProjectSync(projectId: string) {
  const queryClient = useQueryClient();
  const scope = useStorageScope();
  const exit = useUnauthorizedExit();
  const entries = useSyncExternalStore(
    useCallback((listener) => subscribe(projectId, listener), [projectId]),
    () => storeOf(projectId).entries,
    () => EMPTY,
  );
  const head = useQuery({
    ...orpc.spec.head.queryOptions({ input: { projectId } }),
    // Un identifiant qui n'est pas un projet n'appelle rien (écran « Projet introuvable »).
    enabled: UUID.test(projectId),
    // Observateur de plus de la même requête : il ne relit pas à son montage ni au retour sur l'onglet (l'écran
    // propriétaire de `spec.head` règle ses relectures), seulement pendant qu'un lot attend son commit.
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => (query.state.data?.pending ? SYNC_POLL_MS : false),
  });
  const context = useRef({ queryClient, scope, exit });
  context.current = { queryClient, scope, exit };
  // biome-ignore lint/correctness/useExhaustiveDependencies: le contexte est relu au besoin, l'abonnement suit le projet et le compte
  useEffect(() => acquire(projectId, context.current), [projectId, scope]);
  const { retry, retrying } = useRetry(projectId, exit, scope);
  const state: SyncState = deriveSyncState({
    lots: entries.map((entry) => ({
      batchId: entry.lot.batchId,
      status: entry.status,
      appliedAt: entry.appliedAt,
      dismissed: false,
    })),
    head: head.data ?? null,
    now: Date.now(),
  });
  return {
    state,
    head: head.data ?? null,
    failed: failedOf(entries),
    retrying,
    retry,
    cancel: () => {
      dropLots(
        projectId,
        entries.filter(isFailed).map((entry) => entry.lot.batchId),
      );
      focusTitle();
    },
  };
}
