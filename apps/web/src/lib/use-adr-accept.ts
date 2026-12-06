"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ADR_ACCEPT_MAX, acceptOperations } from "./adr-accept.ts";
import { orpc } from "./orpc.ts";
import { BULK_BEHIND, BULK_BUSY } from "./technical-labels.ts";
import type { ArchitecturePageModel } from "./use-architecture-page.ts";
import { ADR_LOT_TARGET } from "./use-feature-submit.ts";

/** Numéro d'écriture de l'acceptation groupée. */
const OWNER = 4_302;
const PAGE = 100;

/** Identifiants des décisions proposées, tout le projet, les 200 premières au plus. */
async function proposedIds(projectId: string): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await orpc.spec.architecture.adr.list.call({
      projectId,
      status: "proposee",
      limit: PAGE,
      ...(cursor ? { cursor } : {}),
    });
    ids.push(...page.items.map((item) => item.specId));
    cursor = page.nextCursor ?? undefined;
  } while (cursor && ids.length < ADR_ACCEPT_MAX);
  return ids.slice(0, ADR_ACCEPT_MAX);
}

/**
 * Acceptation groupée des décisions « proposées » (TK-115h) : le compte porte sur tout le projet, quels que soient les
 * filtres de la liste ; un seul lot (`specBatch.submit`), suivi comme tout enregistrement.
 */
export function useAdrAccept(page: ArchitecturePageModel) {
  const { projectId, head, write, form } = page;
  const count = useQuery({
    ...orpc.spec.architecture.adr.list.queryOptions({
      input: { projectId, status: "proposee", limit: 1 },
    }),
    enabled: form.canWrite,
  });
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  let blocked: string | null = null;
  if (write.busy || reading) blocked = BULK_BUSY;
  else if (head?.status !== "ready") blocked = BULK_BEHIND;

  const accept = async () => {
    if (blocked || !head) return;
    const { branch, commitSha: baseSha } = head;
    write.dismiss();
    setFailed(false);
    setReading(true);
    try {
      const operations = acceptOperations(await proposedIds(projectId));
      if (operations.length === 0) return;
      write.submit({
        build: (idempotencyKey) => ({ projectId, idempotencyKey, branch, baseSha, operations }),
        snapshot: JSON.stringify([operations, baseSha]),
        meta: {
          owner: OWNER,
          kind: "update",
          title: `${operations.length} décisions`,
          status: "",
          priority: "",
          target: ADR_LOT_TARGET,
          direct: true,
          count: operations.length,
          lot: "adr",
        },
      });
    } catch {
      setFailed(true);
    } finally {
      setReading(false);
    }
  };

  return { total: form.canWrite ? (count.data?.total ?? 0) : 0, blocked, failed, accept };
}
