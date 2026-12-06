"use client";

import type { SpecOperation } from "@koklo/contract";
import { useEffect, useState } from "react";
import { BULK_BUSY } from "./technical-labels.ts";
import { type FeatureWrite, STACK_LOT_TARGET, WRITTEN_PHASES } from "./use-feature-submit.ts";

/** Numéro d'écriture de la sélection groupée. */
export const BULK_OWNER = 4_301;

/**
 * « Trancher plusieurs choix » au niveau de la page : feuille ouverte ou non, raison d'une entrée désactivée, et envoi
 * d'un seul lot (`specBatch.submit`) suivi comme tout enregistrement. La feuille se ferme dès que son lot est écrit.
 */
export function useStackBulk(projectId: string, write: FeatureWrite) {
  const [open, setOpen] = useState(false);
  const written = write.meta?.owner === BULK_OWNER && WRITTEN_PHASES.includes(write.phase);
  useEffect(() => {
    if (written) setOpen(false);
  }, [written]);
  let blocked: string | null = null;
  if (write.busy) blocked = BULK_BUSY;
  return {
    open,
    blocked,
    show: () => {
      write.dismiss();
      setOpen(true);
    },
    close: () => setOpen(false),
    submit: (head: { branch: string; commitSha: string }, operations: SpecOperation[]) => {
      const count = operations.length;
      const { branch, commitSha: baseSha } = head;
      write.submit({
        build: (idempotencyKey) => ({ projectId, idempotencyKey, branch, baseSha, operations }),
        snapshot: JSON.stringify([operations, baseSha]),
        meta: {
          owner: BULK_OWNER,
          kind: "update",
          title: `${count} choix`,
          status: "",
          priority: "",
          target: STACK_LOT_TARGET,
          direct: true,
          count,
        },
      });
    },
  };
}

export type StackBulk = ReturnType<typeof useStackBulk>;
