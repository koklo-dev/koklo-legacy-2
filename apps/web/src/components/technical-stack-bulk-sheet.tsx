"use client";

import type { Role } from "@koklo/contract";
import { Button, EmptyState, InlineAlert, Skeleton, SpecItemSheet } from "@koklo/ui";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { writeRegionText } from "../lib/features-region.ts";
import {
  type BulkState,
  bulkBlockOf,
  bulkOperationsOf,
  bulkRowsOf,
  checkStateOf,
  EMPTY_BULK,
  goneCountOf,
  hasBulkInput,
  toggleRows,
} from "../lib/stack-bulk.ts";
import {
  BULK_ALL,
  BULK_BEHIND,
  BULK_BODY_LABEL,
  BULK_BUSY,
  BULK_COMMIT_NOTE,
  BULK_EMPTY_TEXT,
  BULK_EMPTY_TITLE,
  BULK_ERROR,
  BULK_FILE,
  BULK_INTRO,
  BULK_LOADING,
  BULK_TITLE,
  bulkCountText,
  bulkSaveLabel,
  bulkSubtitle,
  goneChoicesText,
} from "../lib/technical-labels.ts";
import type { FeatureWrite } from "../lib/use-feature-submit.ts";
import { BULK_OWNER, type StackBulk } from "../lib/use-stack-bulk.ts";
import { useOpenStackChoices } from "../lib/use-technical-data.ts";
import { VALIDATED_WARNING } from "./domain-form-sheet.tsx";
import { ErrorNotice } from "./error-notice.tsx";
import { SaveProgress } from "./save-progress.tsx";
import { WriteFailure } from "./saved-notice.tsx";
import { BulkGroupCheck, BulkLayers } from "./technical-stack-bulk-choices.tsx";

const ENTRY_ID = "stack-bulk-entry";
const ALL_ID = "stack-bulk-all";

/** Entrée de la sélection groupée, sous la barre de compte ; désactivée avec sa raison. */
export function StackBulkEntry({ bulk }: { bulk: StackBulk }) {
  const reasonId = useId();
  const reason = bulk.blocked;
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        id={ENTRY_ID}
        type="button"
        variant="outline"
        size="sm"
        icon="checklist"
        className="max-md:h-11"
        disabled={reason !== null}
        aria-describedby={reason ? reasonId : undefined}
        onClick={bulk.show}
      >
        {BULK_TITLE}
      </Button>
      {reason ? (
        <span id={reasonId} className="text-caption text-muted-foreground">
          {reason}
        </span>
      ) : null}
    </div>
  );
}

export interface StackBulkSheetProps {
  projectId: string;
  head: { branch: string; commitSha: string; status: string };
  bulk: StackBulk;
  write: FeatureWrite;
  role: Role | undefined;
  /** Choix à trancher du projet, tant que la liste complète n'est pas lue. */
  total: number;
  /** Cahier validé : l'enregistrement annule la validation. */
  validated: boolean;
  titleRef: RefObject<HTMLElement | null>;
}

/** Raison du bouton désactivé ; aucune pendant son propre envoi, ni tant que la liste se lit (`count` inconnu). */
function reasonOf(now: { sending: boolean; busy: boolean; behind: boolean; count: number | null }) {
  if (now.sending) return null;
  if (now.busy) return BULK_BUSY;
  if (now.behind) return BULK_BEHIND;
  return now.count === null ? null : bulkBlockOf(now.count);
}

/** Saisie et envoi : ce qui part se déduit des choix lus à la version affichée. */
function useBulkForm({ projectId, head, bulk, write }: StackBulkSheetProps) {
  const list = useOpenStackChoices(projectId, head.commitSha);
  const [state, setState] = useState<BulkState>(EMPTY_BULK);
  const rows = bulkRowsOf(list.choices, state);
  const operations = bulkOperationsOf(rows);
  const mine = write.meta?.owner === BULK_OWNER;
  const sending = mine && write.busy;
  const failed = write.phase === "failed";
  const reason = reasonOf({
    sending,
    busy: write.busy,
    behind: head.status !== "ready",
    count: list.complete ? operations.length : null,
  });
  const disabled = Boolean(reason) || !list.complete || failed || sending;
  return {
    list,
    state,
    setState,
    rows,
    count: operations.length,
    gone: list.complete && head.status === "ready" ? goneCountOf(state, list.choices) : 0,
    mine,
    sending,
    failed,
    reason,
    disabled,
    dirty: hasBulkInput(rows, state) && !(mine && write.phase !== "idle" && !failed),
    save: () => {
      if (!disabled) bulk.submit(head, operations);
    },
  };
}

type Form = ReturnType<typeof useBulkForm>;

/** Après « Recharger » ou « Fermer » de l'échec, le focus revient à « Tout sélectionner ». */
function useFocusAfterFailure(failed: boolean): void {
  const was = useRef(failed);
  useEffect(() => {
    if (was.current && !failed) document.getElementById(ALL_ID)?.focus();
    was.current = failed;
  }, [failed]);
}

/** Seule région d'état de la feuille : chargement, compte et avancement. */
function Status({ form, write }: { form: Form; write: FeatureWrite }) {
  const { list, rows, count } = form;
  const loading = !list.complete && !list.failed;
  return (
    <div role="status" className="text-meta text-muted-foreground">
      {loading ? BULK_LOADING : null}
      {list.complete ? bulkCountText(count, rows.length) : null}
      <span className="sr-only">{form.mine ? writeRegionText(write, true) : ""}</span>
    </div>
  );
}

/** Choix cochés disparus, erreur de lecture, chargement et liste vide. */
function Messages({ form }: { form: Form }) {
  const { list, rows, gone } = form;
  return (
    <>
      {gone > 0 ? (
        <InlineAlert variant="warning" icon="info" role="note">
          {goneChoicesText(gone)}
        </InlineAlert>
      ) : null}
      {list.failed ? <ErrorNotice onRetry={list.retry}>{BULK_ERROR}</ErrorNotice> : null}
      {rows.length === 0 && !list.complete && !list.failed ? (
        <Skeleton aria-hidden="true" className="h-40 rounded-xl" />
      ) : null}
      {rows.length === 0 && list.complete ? (
        <EmptyState
          variant="inline"
          icon="checklist"
          title={BULK_EMPTY_TITLE}
          description={BULK_EMPTY_TEXT}
        />
      ) : null}
    </>
  );
}

function Body({ form, write }: { form: Form; write: FeatureWrite }) {
  const { rows } = form;
  return (
    <>
      <p className="m-0 text-body leading-[1.55]">{BULK_INTRO}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        {rows.length > 0 ? (
          <BulkGroupCheck
            id={ALL_ID}
            label={BULK_ALL}
            state={checkStateOf(rows)}
            disabled={form.sending}
            onToggle={() => form.setState((state) => toggleRows(state, rows))}
          />
        ) : null}
        <Status form={form} write={write} />
      </div>
      <Messages form={form} />
      <BulkLayers rows={rows} disabled={form.sending} onChange={form.setState} />
    </>
  );
}

/** Entre le corps et le pied : avancement, échec et raison du bouton désactivé. */
function Progress({
  form,
  write,
  role,
  reasonId,
}: {
  form: Form;
  write: FeatureWrite;
  role: Role | undefined;
  reasonId: string;
}) {
  return (
    <div className="flex flex-col gap-2 px-5 py-2 empty:hidden">
      {form.mine && write.phase !== "idle" ? (
        <SaveProgress write={write} version={write.batch?.commitSha?.slice(0, 7) ?? null} />
      ) : null}
      {/* Action sur place : « Recharger » ou « Fermer », aucun brouillon à rouvrir. */}
      <WriteFailure write={write} role={role} onReopen={() => undefined} />
      {form.reason ? (
        <p id={reasonId} className="text-caption text-muted-foreground">
          {form.reason}
        </p>
      ) : null}
    </div>
  );
}

/**
 * « Trancher plusieurs choix » (S-spec-technical, DESIGN §5.29) : les choix à trancher de la version affichée, par
 * couche, avec leurs options ; un seul lot à l'enregistrement.
 */
export function TechnicalStackBulkSheet(props: StackBulkSheetProps) {
  const { bulk, write, role, total, validated, titleRef } = props;
  const reasonId = useId();
  const form = useBulkForm(props);
  useFocusAfterFailure(form.failed);
  return (
    <SpecItemSheet
      open
      mode="edit"
      icon="checklist"
      title={BULK_TITLE}
      subtitle={bulkSubtitle(form.list.complete ? form.rows.length : total)}
      closeLabel="Fermer le formulaire"
      bodyLabel={BULK_BODY_LABEL}
      file={BULK_FILE}
      commitNote={BULK_COMMIT_NOTE}
      saveLabel={bulkSaveLabel(form.count)}
      saving={form.sending}
      saveDisabled={form.disabled}
      saveDescribedBy={form.reason ? reasonId : undefined}
      dirty={form.dirty}
      {...(validated ? { warning: VALIDATED_WARNING } : {})}
      beforeFooter={<Progress form={form} write={write} role={role} reasonId={reasonId} />}
      onSave={form.save}
      onClose={bulk.close}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const entry = document.getElementById(ENTRY_ID) as HTMLButtonElement | null;
        // Lot écrit : la page reprend la main, le focus va au titre (l'écriture n'attend plus l'index).
        const toTitle = write.phase === "saved" || !entry || entry.disabled;
        (toTitle ? titleRef.current : entry)?.focus();
      }}
    >
      <Body form={form} write={write} />
    </SpecItemSheet>
  );
}
