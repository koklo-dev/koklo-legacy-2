import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectSyncStatus } from "../src/components/project-sync-status.tsx";
import { resetSyncStores } from "../src/lib/sync-registry.ts";
import { trackLot } from "../src/lib/sync-store.ts";
import { appliedBatch } from "./support/feature-form.tsx";
import { head, PROJECT_ID, SCOPE } from "./support/features.tsx";
import { renderWithQuery } from "./support/render.tsx";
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

/** TK-144, B901/B902 : l'indicateur de l'en-tête suit `spec.head` et les lots appliqués. */
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetWebMocks();
  resetSyncStores();
  localStorage.clear();
  procedures.specHead.mockResolvedValue(head());
  procedures.specBatchGet.mockResolvedValue(appliedBatch({ id: "b1" }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const settle = (ms = 50) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("ProjectSyncStatus", () => {
  it("tête à jour : « À jour »", async () => {
    renderWithQuery(<ProjectSyncStatus projectId={PROJECT_ID} />);
    await settle();
    expect(await screen.findByText("À jour")).toBeInTheDocument();
  });

  it("tête illisible : aucun indicateur", async () => {
    procedures.specHead.mockRejectedValue(new Error("boom"));
    const { container } = renderWithQuery(<ProjectSyncStatus projectId={PROJECT_ID} />);
    await settle();
    expect(container.textContent).toBe("");
  });

  it("tête absente : aucun indicateur", async () => {
    procedures.specHead.mockResolvedValue(null);
    const { container } = renderWithQuery(<ProjectSyncStatus projectId={PROJECT_ID} />);
    await settle();
    expect(container.textContent).toBe("");
  });

  it("lot appliqué : « Enregistré » puis « Synchronisation avec GitHub… »", async () => {
    renderWithQuery(<ProjectSyncStatus projectId={PROJECT_ID} />);
    await settle();
    const lot = { batchId: "b1", title: "F-001", savedAt: new Date().toISOString() };
    act(() => trackLot(PROJECT_ID, SCOPE, lot, "applied"));
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
    await settle(2100);
    expect(screen.getByText("Synchronisation avec GitHub…")).toBeInTheDocument();
  });

  it("une seule région aria-live=polite, pas de role=status", async () => {
    const { container } = renderWithQuery(<ProjectSyncStatus projectId={PROJECT_ID} />);
    await settle();
    await screen.findByText("À jour");
    expect(container.querySelectorAll("[aria-live='polite']")).toHaveLength(1);
    expect(container.querySelector("[role='status']")).toBeNull();
  });
});
