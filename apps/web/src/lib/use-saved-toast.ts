"use client";

import { useToast } from "@koklo/ui";
import { useEffect, useRef } from "react";
import { feminineId } from "./features-region.ts";
import { lotSavedText } from "./lot-saved-text.ts";
import type { FeatureWrite, WriteMeta } from "./use-feature-submit.ts";

/** « F-249 enregistrée dans la spec » ; un lot dit son nombre ; rien pour une suppression ou sans élément écrit. */
function savedTitleOf({ specId, kind, count, lot }: WriteMeta): string | null {
  if (count) return `${lotSavedText(count, lot)} dans la spec`;
  if (!specId || kind === "delete") return null;
  const e = feminineId(specId) ? "e" : "";
  const verb = kind === "create" ? `enregistré${e}` : `modifié${e}`;
  return `${specId} ${verb} dans la spec`;
}

/**
 * Toast de fin d'écriture (maquette 16 l.106-108, l.221) : « F-249 enregistrée dans la spec », avec « · commit e4c90a1 »
 * quand le lot est déjà commité (jamais la révision provisoire d'un lot appliqué), une seule fois par lot. Une
 * suppression a sa propre confirmation sur la page.
 */
export function useSavedToast(write: FeatureWrite): void {
  const { toast } = useToast();
  const done = useRef<string | null>(null);
  const { saved, batchId } = write;
  useEffect(() => {
    if (!saved) return;
    const title = savedTitleOf(saved.meta);
    const key = `${saved.meta.target}:${batchId}`;
    if (!title || done.current === key) return;
    done.current = key;
    const commit = saved.commitSha ? ` · commit ${saved.commitSha.slice(0, 7)}` : "";
    toast({
      tone: "success",
      title: `${title}${commit}`,
      action: { label: "OK", onClick: () => undefined },
    });
  }, [saved, batchId, toast]);
}
