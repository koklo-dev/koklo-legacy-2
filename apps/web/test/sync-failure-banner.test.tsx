import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncFailureBanner } from "../src/components/sync-failure-banner.tsx";
import type { SyncLot } from "../src/lib/sync-lots.ts";
import { resetSyncStores } from "../src/lib/sync-registry.ts";
import { trackLot } from "../src/lib/sync-store.ts";
import { appliedBatch, failedBatch } from "./support/feature-form.tsx";
import { PROJECT_ID, SCOPE, serve } from "./support/features.tsx";
import { renderWithQuery } from "./support/render.tsx";
import { polyfillRadix, procedures, resetWebMocks } from "./support/web-mocks.ts";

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

/** TK-144, B904 : bandeau d'échec d'un lot appliqué (pluriel, liste, deux actions, droits). */
const INPUT = { projectId: PROJECT_ID, operations: [{ kind: "feature.update" }] } as never;
const lot = (id: string, title: string, over: Partial<SyncLot> = {}): SyncLot => ({
  batchId: id,
  title,
  savedAt: new Date().toISOString(),
  input: INPUT,
  ...over,
});
const fail = (...lots: SyncLot[]) => {
  procedures.specBatchGet.mockImplementation(async (input) =>
    failedBatch("SPEC_INVALID", { id: (input as { batchId: string }).batchId }),
  );
  act(() => {
    for (const item of lots) trackLot(PROJECT_ID, SCOPE, item, "applied");
  });
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetWebMocks();
  resetSyncStores();
  polyfillRadix();
  localStorage.clear();
  serve("owner");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const show = async (...lots: SyncLot[]) => {
  const view = renderWithQuery(<SyncFailureBanner projectId={PROJECT_ID} />);
  await act(() => vi.advanceTimersByTimeAsync(50));
  fail(...lots);
  await act(() => vi.advanceTimersByTimeAsync(2200));
  return view;
};

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("bandeau d'échec", () => {
  it("rien tant qu'aucun lot n'a échoué", async () => {
    renderWithQuery(<SyncFailureBanner projectId={PROJECT_ID} />);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("un lot : titre au singulier, liste, phrase, deux boutons, role=alert", async () => {
    await show(lot("b1", "F-001 « Connexion »"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("1 modification n'a pas pu être enregistrée");
    expect(alert).toHaveTextContent("Les valeurs ont été retirées de la spec.");
    expect(alert.querySelector("ul")).toHaveTextContent("F-001 « Connexion »");
    expect(screen.getByRole("button", { name: "Réessayer" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeEnabled();
  });

  it("chaque ligne donne l'identifiant, le titre et le motif", async () => {
    await show(lot("b1", "Connexion", { specId: "F-004" }));
    expect((await screen.findByRole("alert")).querySelector("li")).toHaveTextContent(
      /^F-004 « Connexion » : /,
    );
  });

  it("deux lots : titre au pluriel, deux éléments de liste", async () => {
    await show(lot("b1", "F-001"), lot("b2", "F-002"));
    expect(
      await screen.findByText("2 modifications n'ont pas pu être enregistrées"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("sans entrée gardée : pas de « Réessayer », « Recommencez votre saisie. »", async () => {
    await show(lot("b1", "F-001", { input: undefined }));
    expect(await screen.findByText("Recommencez votre saisie.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeInTheDocument();
  });

  it("Annuler ferme le bandeau", async () => {
    await show(lot("b1", "F-001"));
    await userEvent
      .setup({ delay: null })
      .click(await screen.findByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("Réessayer renvoie le lot, désactivé « Réessai… » en vol", async () => {
    await show(lot("b1", "F-001"));
    let release: (value: unknown) => void = () => {};
    procedures.specBatchSubmit.mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    await userEvent
      .setup({ delay: null })
      .click(await screen.findByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("button", { name: "Réessai…" })).toBeDisabled();
    release(appliedBatch({ id: "b2" }));
    procedures.specBatchGet.mockResolvedValue(appliedBatch({ id: "b2" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(procedures.specBatchSubmit).toHaveBeenCalledTimes(1);
  });

  it("un client ne voit jamais le bandeau", async () => {
    serve("client");
    await show(lot("b1", "F-001"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
