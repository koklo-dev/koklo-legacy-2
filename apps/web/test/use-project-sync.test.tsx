import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SYNC_LIMIT_MS } from "../src/lib/feature-tracking.ts";
import type { SyncLot } from "../src/lib/sync-lots.ts";
import { resetSyncStores } from "../src/lib/sync-registry.ts";
import { trackLot } from "../src/lib/sync-store.ts";
import { useProjectSync } from "../src/lib/use-project-sync.ts";
import {
  appliedBatch,
  batch,
  conflictBatch,
  failedBatch,
  NEW_SHA,
} from "./support/feature-form.tsx";
import { head, PROJECT_ID, SCOPE } from "./support/features.tsx";
import { procedures, resetWebMocks } from "./support/web-mocks.ts";

vi.mock("next/navigation", async () => {
  const m = await import("./support/web-mocks.ts");
  return { useRouter: () => m.router, usePathname: () => m.pathname.current };
});
vi.mock("../src/lib/auth-client.ts", async () => ({
  authClient: (await import("./support/web-mocks.ts")).authClient,
}));
vi.mock("../src/lib/orpc.ts", async () => ({
  orpc: (await import("./support/web-mocks.ts")).orpc,
}));

/** TK-144 : suivi des lots appliqués, états de l'indicateur, échec, « Réessayer », « Annuler » (timers factices). */
const SECOND = 1000;
const INPUT = { projectId: PROJECT_ID, operations: [{ kind: "feature.update" }] } as never;
const lot = (over: Partial<SyncLot> = {}): SyncLot => ({
  batchId: "lot-1",
  title: "Connexion",
  specId: "F-001",
  savedAt: new Date().toISOString(),
  input: INPUT,
  ...over,
});
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const mount = async () => {
  const view = renderHook(() => useProjectSync(PROJECT_ID), { wrapper });
  await advance(10);
  return view;
};
const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetWebMocks();
  resetSyncStores();
  localStorage.clear();
  setHidden(false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  procedures.specHead.mockResolvedValue(head({ pending: false }));
  procedures.specBatchGet.mockResolvedValue(appliedBatch({ id: "lot-1" }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("états de l'indicateur", () => {
  it("applied : « saved » 2 s, puis « syncing », puis « synced » quand le lot est commité", async () => {
    const view = await mount();
    expect(view.result.current.state).toBe("synced");
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    expect(view.result.current.state).toBe("saved");
    await advance(2100);
    expect(view.result.current.state).toBe("syncing");
    procedures.specBatchGet.mockResolvedValue(batch({ id: "lot-1" }));
    await advance(2 * SECOND);
    await waitFor(() => expect(view.result.current.state).toBe("synced"));
    const reads = procedures.specBatchGet.mock.calls.length;
    await advance(10 * SECOND);
    expect(procedures.specBatchGet.mock.calls.length).toBe(reads);
  });

  it("tête en attente de commit (autre auteur) : « syncing », relue toutes les 2 s", async () => {
    procedures.specHead.mockResolvedValue(head({ pending: true, committedSha: NEW_SHA }));
    const view = await mount();
    await waitFor(() => expect(view.result.current.state).toBe("syncing"));
    const before = procedures.specHead.mock.calls.length;
    await advance(4100);
    expect(procedures.specHead.mock.calls.length).toBeGreaterThanOrEqual(before + 2);
    procedures.specHead.mockResolvedValue(head({ pending: false }));
    await advance(2100);
    await waitFor(() => expect(view.result.current.state).toBe("synced"));
  });

  it("un lot retrouvé au rechargement est suivi sans « Enregistré »", async () => {
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    resetSyncStores();
    const view = await mount();
    expect(view.result.current.state).toBe("syncing");
  });
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("échec d'un lot appliqué", () => {
  it("failed : état « failed », motif, spec relue, valeur retirée", async () => {
    procedures.specBatchGet.mockResolvedValue(failedBatch("SPEC_INVALID", { id: "lot-1" }));
    const view = await mount();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(2100);
    await waitFor(() => expect(view.result.current.state).toBe("failed"));
    expect(view.result.current.failed).toHaveLength(1);
    expect(view.result.current.failed[0]).toMatchObject({ title: "Connexion", canRetry: true });
    expect(view.result.current.failed[0]?.reason).not.toBe("");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["spec"] });
  });

  it("conflit : « a changé ailleurs dans la spec » avec les éléments du rapport", async () => {
    const report = {
      ok: false,
      counts: { error: 1, warning: 0 },
      truncated: false,
      issues: [
        {
          rule: 4,
          code: "x",
          severity: "error",
          path: "p",
          pointer: "",
          entityId: "F-001",
          message: "m",
        },
      ],
    };
    procedures.specBatchGet.mockResolvedValue({
      ...conflictBatch("SPEC_BATCH_CONFLICT"),
      id: "lot-1",
      report,
    });
    const view = await mount();
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(2100);
    await waitFor(() => expect(view.result.current.failed).toHaveLength(1));
    expect(view.result.current.failed[0]?.reason).toBe("F-001 a changé ailleurs dans la spec.");
  });

  it("sans entrée gardée : pas de « Réessayer »", async () => {
    procedures.specBatchGet.mockResolvedValue(failedBatch("SPEC_INVALID", { id: "lot-1" }));
    const view = await mount();
    act(() => trackLot(PROJECT_ID, SCOPE, lot({ input: undefined }), "applied"));
    await advance(2100);
    await waitFor(() => expect(view.result.current.failed[0]?.canRetry).toBe(false));
  });

  it("Réessayer : renvoie l'entrée avec une nouvelle clé et la tête relue, puis suit le nouveau lot", async () => {
    procedures.specBatchGet.mockResolvedValue(failedBatch("SPEC_INVALID", { id: "lot-1" }));
    procedures.specBatchSubmit.mockResolvedValue(appliedBatch({ id: "lot-2" }));
    procedures.specHead.mockResolvedValue(head({ commitSha: NEW_SHA }));
    const view = await mount();
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(2100);
    await waitFor(() => expect(view.result.current.failed).toHaveLength(1));
    procedures.specBatchGet.mockResolvedValue(appliedBatch({ id: "lot-2" }));
    await act(() => view.result.current.retry());
    const sent = procedures.specBatchSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.baseSha).toBe(NEW_SHA);
    expect(sent.idempotencyKey).toMatch(/^retry-/);
    expect(sent.operations).toEqual((INPUT as { operations: unknown }).operations);
    await waitFor(() => expect(view.result.current.failed).toHaveLength(0));
    expect(view.result.current.state).toBe("saved");
  });

  it("Annuler : le lot est écarté et le stockage effacé", async () => {
    procedures.specBatchGet.mockResolvedValue(failedBatch("SPEC_INVALID", { id: "lot-1" }));
    const view = await mount();
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(2100);
    await waitFor(() => expect(view.result.current.failed).toHaveLength(1));
    act(() => view.result.current.cancel());
    expect(view.result.current.failed).toHaveLength(0);
    expect(localStorage.getItem(`koklo:sync-lots:${PROJECT_ID}`)).toBeNull();
    expect(view.result.current.state).toBe("synced");
  });
});

describe("relecture", () => {
  it("l'onglet masqué suspend les relectures, le retour les reprend", async () => {
    await mount();
    setHidden(true);
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(10 * SECOND);
    expect(procedures.specBatchGet).not.toHaveBeenCalled();
    setHidden(false);
    await advance(100);
    await waitFor(() => expect(procedures.specBatchGet).toHaveBeenCalled());
  });

  it("5 minutes sans commit : le lot n'est plus suivi", async () => {
    await mount();
    act(() => trackLot(PROJECT_ID, SCOPE, lot(), "applied"));
    await advance(SYNC_LIMIT_MS + 10 * SECOND);
    const reads = procedures.specBatchGet.mock.calls.length;
    await advance(20 * SECOND);
    expect(procedures.specBatchGet.mock.calls.length).toBe(reads);
  });
});
