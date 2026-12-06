"use client";

import { useState } from "react";
import type { DocumentWriting } from "../components/spec-document-tab.tsx";
import { buildSubmitInput } from "./feature-operation.ts";
import { sectionOperation } from "./section-edit.ts";
import { BULK_BUSY } from "./technical-labels.ts";

let lastOwner = 4_400;

interface Target {
  specId: string;
  title: string;
  commitSha: string | undefined;
}

/** Envoi du texte d'une section (un lot d'une opération) et ce que cette saisie sait de son propre enregistrement. */
export function useSectionSave(writing: DocumentWriting, { specId, title, commitSha }: Target) {
  const { projectId, write, head, deliverable } = writing;
  const [owner] = useState(() => {
    lastOwner += 1;
    return lastOwner;
  });
  const mine = write.meta?.owner === owner;
  let blocked: string | null = null;
  if (!mine && write.busy) blocked = BULK_BUSY;
  const save = (markdown: string) => {
    if (!head) return;
    const base = {
      projectId,
      branch: head.branch,
      ...(commitSha ? { baseSha: commitSha } : {}),
    };
    const operation = sectionOperation(specId, { markdown }, deliverable);
    write.dismiss();
    write.submit({
      build: (idempotencyKey) => buildSubmitInput({ ...base, idempotencyKey }, operation),
      snapshot: JSON.stringify(["section", specId, markdown, commitSha]),
      meta: {
        owner,
        kind: "update",
        specId,
        title,
        status: "",
        priority: "",
        target: specId,
        direct: true,
      },
    });
  };
  return {
    save,
    blocked,
    saved: mine && write.phase === "saved",
    saving: mine && write.busy,
  };
}
