"use client";

import type { SpecBatchOutput, SpecBatchSubmitInput } from "@koklo/contract";
import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useRef,
  useState,
} from "react";
import { errorCode } from "./api-error.ts";
import {
  clearDraft,
  clearPending,
  markWritten,
  type PendingSave,
  type StorageScope,
  savePending,
} from "./feature-draft.ts";
import { describeSaveError, type SaveFailure } from "./feature-errors.ts";
import { orpc } from "./orpc.ts";
import { type Placement, reloadList } from "./reload-list.ts";
import { keepInput } from "./sync-lots.ts";
import { trackLot } from "./sync-store.ts";
import { useBatchTracking } from "./use-batch-tracking.ts";
import { useStorageScope } from "./use-storage-scope.ts";
import { useUnauthorizedExit } from "./use-unauthorized-exit.ts";

/** Ce qu'une écriture sait d'elle-même : sert à l'étape d'envoi, au bloc de la page et au retour à la liste. */
export interface WriteMeta {
  /** Numéro du formulaire qui a lancé l'écriture (un formulaire rouvert ne reprend pas l'indicateur d'un autre). */
  owner: number;
  kind: "create" | "update" | "delete";
  specId?: string | undefined;
  title: string;
  status: string;
  priority: string;
  /** `new` ou `F-nnn` : cible du brouillon. */
  target: string;
  /** Écriture faite sur place (niveau ASVS, résumé) : ni fiche à ouvrir, ni avis, ni déplacement du focus. */
  inPlace?: boolean;
  /** Action sur place sans formulaire (« Choisir », « Marquer comme validée ») : aucun brouillon à rouvrir. */
  direct?: boolean;
  /** Lot de plusieurs éléments enregistrés ensemble : leur nombre ; aucun élément à rouvrir (TK-115d). */
  count?: number | undefined;
  /** Nature du lot (TK-115h) ; absente : des choix de stack. */
  lot?: "adr" | undefined;
}
/** Cible d'un lot de choix de stack : sans brouillon. */
export const STACK_LOT_TARGET = "stack-lot";
/** Cible d'un lot de décisions acceptées (TK-115h) : sans brouillon. */
export const ADR_LOT_TARGET = "adr-lot";
/** Lot encore en vol : enfilé ou en cours de commit. `applied` est un succès : la spec est écrite (TK-144). */
const IN_FLIGHT: readonly string[] = ["queued", "committing"];

export type WritePhase = "idle" | "sending" | "tracking" | "failed" | "saved";
export interface SavedInfo {
  meta: WriteMeta;
  commitSha: string | null;
  placement: Placement | null;
}
export interface WriteState {
  phase: WritePhase;
  meta: WriteMeta | null;
  batchId: string | null;
  batch: SpecBatchOutput | null;
  /** Le suivi a dépassé 60 s : il continue sans la page (voir « Vérifier maintenant »). */
  slow: boolean;
  /** Première relecture immédiate : reprise au rechargement. */
  eager: boolean;
  failure: SaveFailure | null;
  saved: SavedInfo | null;
}

const IDLE: WriteState = {
  phase: "idle",
  meta: null,
  batchId: null,
  batch: null,
  slow: false,
  eager: false,
  failure: null,
  saved: null,
};
const ACTIVE: WritePhase[] = ["sending", "tracking"];
/** Le lot est écrit dans la spec : le brouillon n'a plus de raison d'être. */
export const WRITTEN_PHASES: WritePhase[] = ["saved"];

/** Envoi du lot : l'entrée de `specBatch.submit`, ou un appel dédié qui rend le même lot (« Choisir », TK-115). */
type Sending =
  | { build: (idempotencyKey: string) => SpecBatchSubmitInput; send?: undefined }
  | { send: (idempotencyKey: string) => Promise<SpecBatchOutput>; build?: undefined };

export type SubmitRequest = Sending & {
  /** Empreinte de la saisie : une clé n'est reprise que pour une saisie identique. */
  snapshot: string;
  meta: WriteMeta;
  /** Clé gardée avec un brouillon repris. */
  resume?: { key: string; snapshot: string } | undefined;
};
interface KeyRecord {
  key: string;
  snapshot: string;
  reusable: boolean;
}
export interface WriteOptions {
  projectId: string;
  /** Filtres de la liste, pour dire où la ligne enregistrée apparaîtra. */
  filters: () => {
    status?: string | undefined;
    priority?: string | undefined;
    validation?: string | undefined;
    q?: string | undefined;
  };
}

/** Élément écrit, à retrouver après l'enregistrement ; aucun pour une écriture sur place ou un lot de plusieurs. */
const writtenId = (meta: WriteMeta, batch: SpecBatchOutput): string | undefined =>
  meta.inPlace || meta.count ? undefined : (meta.specId ?? batch.results[0]?.specId ?? undefined);

/** Le marqueur de suivi garde l'élément écrit, ou le nombre d'éléments d'un lot. */
const pendingOf = (meta: WriteMeta, batchId: string, specId: string | undefined): PendingSave => ({
  batchId,
  kind: meta.kind,
  title: meta.title,
  savedAt: new Date().toISOString(),
  ...(specId ? { specId } : {}),
  ...(meta.count ? { count: meta.count } : {}),
  ...(meta.lot ? { lot: meta.lot } : {}),
});

/** Écriture reconstruite depuis le marqueur : sans formulaire ; un lot reste une action sur place, sans brouillon. */
const resumedMeta = ({ kind, specId, title, count, lot }: PendingSave): WriteMeta => ({
  owner: -1,
  kind,
  specId,
  title,
  status: "",
  priority: "",
  ...(count
    ? { count, lot, direct: true, target: lot === "adr" ? ADR_LOT_TARGET : STACK_LOT_TARGET }
    : { target: specId ?? "new" }),
});

const newKey = (): string => `feature-${crypto.randomUUID()}`;

interface Core {
  projectId: string;
  scope: StorageScope | null;
  queryClient: QueryClient;
  filters: WriteOptions["filters"];
  setState: Dispatch<SetStateAction<WriteState>>;
  inputRef: MutableRefObject<SpecBatchSubmitInput | null>;
  update: (next: Partial<WriteState>) => void;
  busy: MutableRefObject<boolean>;
  keyRecord: MutableRefObject<KeyRecord | null>;
  metaRef: MutableRefObject<WriteMeta | null>;
}

/** État de l'écriture, drapeau « occupé » lisible tout de suite (double clic) et mémoire de la clé d'idempotence. */
function useWriteCore(projectId: string, filters: WriteOptions["filters"]) {
  const scope = useStorageScope();
  const queryClient = useQueryClient();
  const inputRef = useRef<SpecBatchSubmitInput | null>(null);
  const [state, setState] = useState<WriteState>(IDLE);
  const busy = useRef(false);
  const keyRecord = useRef<KeyRecord | null>(null);
  const metaRef = useRef<WriteMeta | null>(null);
  const update = useCallback((next: Partial<WriteState>) => {
    if (next.phase) busy.current = ACTIVE.includes(next.phase);
    setState((current) => ({ ...current, ...next }));
  }, []);
  const core: Core = {
    projectId,
    scope,
    queryClient,
    filters,
    setState,
    inputRef,
    update,
    busy,
    keyRecord,
    metaRef,
  };
  return { state, core };
}

/** Ce que la liste dit de la ligne enregistrée : une suppression ou un lot n'ont pas de ligne à montrer. */
function placementOf(meta: WriteMeta, found: Placement): Placement {
  return meta.kind === "delete" || meta.count ? "none" : found;
}

/** Lot écrit dans la spec (`applied`, ou déjà `committed`) : brouillon effacé, liste relue, lot suivi par l'indicateur. */
function useWritten(core: Core) {
  const { projectId, scope, queryClient, filters, setState, update, keyRecord, metaRef } = core;
  return useCallback(
    (batch: SpecBatchOutput, meta: WriteMeta) => {
      const specId = writtenId(meta, batch);
      const written = { ...meta, specId };
      metaRef.current = written;
      clearDraft(projectId, meta.target);
      markWritten(projectId, meta.target);
      clearPending(projectId);
      keyRecord.current = null;
      const committed = batch.status === "committed";
      const saved: SavedInfo = {
        meta: written,
        commitSha: committed ? batch.commitSha : null,
        placement: null,
      };
      update({ phase: "saved", meta: written, batch, batchId: batch.id, slow: false, saved });
      void queryClient.invalidateQueries({ queryKey: orpc.spec.key() });
      if (!committed) {
        const input = core.inputRef.current;
        const lot = { batchId: batch.id, title: meta.title, specId, count: meta.count };
        const kept = input ? keepInput(input) : undefined;
        trackLot(
          projectId,
          scope,
          { ...lot, savedAt: new Date().toISOString(), input: kept },
          "applied",
        );
      }
      void reloadList(queryClient, written, filters()).then((found) => {
        const placement = placementOf(written, found);
        setState((current) =>
          current.saved ? { ...current, saved: { ...current.saved, placement } } : current,
        );
      });
    },
    [core, filters, keyRecord, metaRef, projectId, queryClient, scope, setState, update],
  );
}

/** Issues d'un lot : échec (la clé est reprise seulement après une absence de réponse), écrit, en cours. */
function useBatchOutcomes(core: Core) {
  const { projectId, scope, update, keyRecord, metaRef } = core;
  const written = useWritten(core);
  const fail = useCallback(
    (failure: SaveFailure) => {
      clearPending(projectId);
      const { freshKey } = describeSaveError(failure, { role: undefined, mode: "create" });
      if (freshKey) keyRecord.current = null;
      else if (keyRecord.current) keyRecord.current.reusable = true;
      update({ phase: "failed", failure });
    },
    [projectId, update, keyRecord],
  );

  const onBatch = useCallback(
    (batch: SpecBatchOutput) => {
      const meta = metaRef.current;
      if ((batch.status === "applied" || batch.status === "committed") && meta) {
        written(batch, meta);
      } else if (batch.status === "failed" || batch.status === "conflict") {
        fail({ source: "batch", batch });
      } else update({ batch });
    },
    [fail, metaRef, update, written],
  );

  /** Réponse de `submit` : un lot non terminal est suivi (marqueur local), un lot terminal est traité tout de suite. */
  const onReply = useCallback(
    (meta: WriteMeta, batch: SpecBatchOutput) => {
      const specId = writtenId(meta, batch);
      metaRef.current = { ...meta, specId };
      // `applied` (contrat 3.21.0) : écrit en tête de travail, commit à venir ; la spec est écrite, c'est un succès.
      if (!IN_FLIGHT.includes(batch.status)) {
        update({ meta: metaRef.current, batch, batchId: batch.id });
        return onBatch(batch);
      }
      savePending(scope, projectId, pendingOf(meta, batch.id, specId));
      update({ phase: "tracking", meta: metaRef.current, batch, batchId: batch.id, slow: false });
    },
    [metaRef, onBatch, projectId, scope, update],
  );
  return { fail, onBatch, onReply };
}

function useSubmit(
  core: Core,
  outcomes: ReturnType<typeof useBatchOutcomes>,
  exit: () => Promise<void>,
) {
  const { busy, keyRecord, metaRef, update } = core;
  const mutation = useMutation(orpc.specBatch.submit.mutationOptions());
  return useCallback(
    (request: SubmitRequest) => {
      if (busy.current) return;
      const { meta, snapshot } = request;
      const known: KeyRecord | null =
        keyRecord.current ?? (request.resume ? { ...request.resume, reusable: true } : null);
      const key = known?.reusable && known.snapshot === snapshot ? known.key : newKey();
      keyRecord.current = { key, snapshot, reusable: false };
      metaRef.current = meta;
      busy.current = true;
      update({ ...IDLE, phase: "sending", meta });
      core.inputRef.current = request.build ? request.build(key) : null;
      const sent = request.send
        ? request.send(key)
        : mutation.mutateAsync(core.inputRef.current as SpecBatchSubmitInput);
      sent.then(
        (batch) => outcomes.onReply(meta, batch),
        (error: unknown) => {
          if (errorCode(error) !== "UNAUTHORIZED")
            return outcomes.fail({ source: "submit", error });
          update({ ...IDLE });
          void exit();
        },
      );
    },
    [busy, core, exit, keyRecord, metaRef, mutation, outcomes, update],
  );
}

/** Suivi d'un lot en file : relectures de `specBatch.get` (300 ms, ×1,5, 2 s) pendant 60 s, puis « prend plus de temps ». */
function useBatchFollowUp(
  { projectId, update }: Core,
  state: WriteState,
  outcomes: ReturnType<typeof useBatchOutcomes>,
  exit: () => Promise<void>,
) {
  return useBatchTracking({
    projectId,
    active: state.phase === "tracking",
    batchId: state.batchId,
    eager: state.eager,
    onBatch: outcomes.onBatch,
    onSlow: () => update({ slow: true }),
    onError: (error) => {
      if (errorCode(error) === "UNAUTHORIZED") void exit();
      else if (errorCode(error) === "NOT_FOUND") outcomes.fail({ source: "submit", error });
    },
  });
}

/** Reprise au rechargement : l'écriture repart du marqueur local, sans nouvel envoi. */
function useResume({ busy, metaRef, update }: Core) {
  return useCallback(
    (pending: PendingSave) => {
      if (busy.current) return;
      const meta = resumedMeta(pending);
      metaRef.current = meta;
      update({ ...IDLE, phase: "tracking", meta, batchId: pending.batchId, eager: true });
    },
    [busy, metaRef, update],
  );
}

/**
 * Écriture d'une fonctionnalité au niveau de la page (elle survit à la fermeture du formulaire) : envoi par
 * `specBatch.submit`, suivi d'un lot en file, puis retour à la liste dès que le lot est appliqué (S-feature-form §4.4 à §5.7).
 */
export function useFeatureWrite({ projectId, filters }: WriteOptions) {
  const { state, core } = useWriteCore(projectId, filters);
  const { update, busy, keyRecord } = core;
  const outcomes = useBatchOutcomes(core);
  const exit = useUnauthorizedExit();
  const tracking = useBatchFollowUp(core, state, outcomes, exit);
  return {
    ...state,
    projectId,
    busy: ACTIVE.includes(state.phase),
    submit: useSubmit(core, outcomes, exit),
    resume: useResume(core),
    /** Clé d'idempotence de l'envoi en cours ou réutilisable, gardée avec le brouillon. */
    currentKey: (): string | null => keyRecord.current?.key ?? null,
    /** « Vérifier maintenant » : relit tout de suite et ouvre une nouvelle fenêtre de suivi. */
    restart: () => {
      update({ slow: false });
      tracking.restart();
    },
    /** Efface l'échec ou la confirmation (sans effet pendant une écriture). */
    dismiss: () => {
      if (!busy.current) update({ ...IDLE });
    },
  };
}

export type FeatureWrite = ReturnType<typeof useFeatureWrite>;
