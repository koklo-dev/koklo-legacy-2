import type { FeatureSummary } from "@koklo/contract";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FeaturesList } from "../src/components/features-list.tsx";
import { type PendingWrite, withPendingRow } from "../src/lib/features-pending-row.ts";
import { FEATURES as RAW } from "./support/features.tsx";

const FEATURES = RAW as FeatureSummary[];

/** TK-144, B907 : ligne « Enregistrement… » entre l'envoi et `applied`, sans changer la liste lue. */
const meta = (over: Record<string, unknown> = {}) => ({
  owner: 1,
  kind: "update" as const,
  specId: "F-001",
  title: "Connexion renommée",
  status: "specifiee",
  priority: "should",
  target: "F-001",
  ...over,
});
const write = (phase: PendingWrite["phase"], over: Record<string, unknown> = {}): PendingWrite => ({
  phase,
  meta: meta(over),
});

describe("withPendingRow (pur)", () => {
  it("modification : la ligne prend la valeur saisie et reste marquée", () => {
    const { items, total } = withPendingRow(FEATURES, 3, write("sending"));
    expect(total).toBe(3);
    expect(items[0]).toMatchObject({ specId: "F-001", title: "Connexion renommée", pending: true });
    expect(items[0]?.priority).toBe("should");
    expect(items.slice(1)).toEqual(FEATURES.slice(1));
  });

  it("création : une ligne provisoire en tête, sans identifiant, total + 1", () => {
    const created = write("tracking", { kind: "create", specId: undefined, target: "new" });
    const { items, total } = withPendingRow(FEATURES, 3, created);
    expect(total).toBe(4);
    expect(items[0]).toMatchObject({ specId: "", title: "Connexion renommée", pending: true });
    expect(items).toHaveLength(FEATURES.length + 1);
  });

  it("rien hors envoi et suivi, ni pour une suppression, un lot ou une écriture sur place", () => {
    for (const phase of ["idle", "saved", "failed"] as const) {
      expect(withPendingRow(FEATURES, 3, write(phase)).items).toBe(FEATURES);
    }
    for (const over of [{ kind: "delete" }, { count: 2 }, { inPlace: true }]) {
      expect(withPendingRow(FEATURES, 3, write("sending", over)).items).toBe(FEATURES);
    }
    expect(withPendingRow(FEATURES, 3, { phase: "sending", meta: null }).items).toBe(FEATURES);
  });

  it("modification d'une ligne absente de la page : rien", () => {
    const absent = write("sending", { specId: "F-099" });
    expect(withPendingRow(FEATURES, 3, absent).items).toBe(FEATURES);
  });
});

const props = (items: ReturnType<typeof withPendingRow>) => ({
  ...items,
  offset: 0,
  stale: false,
  selected: undefined,
  centerOn: undefined,
  hrefFor: (id: string) => `?feature=${id}`,
  onOpen: () => {},
  announcement: "",
  showCount: false,
  footer: {
    state: "idle",
    hasNext: false,
    hasPrevious: false,
    loading: false,
    longList: false,
    onLoadMore: () => {},
    onLoadPrevious: () => {},
    onRetry: () => {},
  },
});

describe("ligne de liste en attente", () => {
  it("modification : « Enregistrement… » à côté de l'identifiant et de la valeur saisie", () => {
    const rows = withPendingRow(FEATURES, 3, write("sending"));
    // biome-ignore lint/suspicious/noExplicitAny: pied de liste simulé
    render(<FeaturesList {...(props(rows) as any)} />);
    const row = screen.getByText("Connexion renommée").closest("li") as HTMLElement;
    expect(within(row).getByText("F-001")).toBeInTheDocument();
    expect(within(row).getAllByText("Enregistrement…").length).toBeGreaterThan(0);
  });

  it("création : ligne sans identifiant ni lien, avec « Enregistrement… »", () => {
    const created = write("tracking", { kind: "create", specId: undefined, target: "new" });
    const rows = withPendingRow(FEATURES, 3, created);
    // biome-ignore lint/suspicious/noExplicitAny: pied de liste simulé
    render(<FeaturesList {...(props(rows) as any)} />);
    const row = screen.getByText("Connexion renommée").closest("li") as HTMLElement;
    expect(within(row).queryByRole("link")).toBeNull();
    expect(within(row).getAllByText("Enregistrement…").length).toBeGreaterThan(0);
  });

  it("aucune écriture : aucune ligne en attente", () => {
    // biome-ignore lint/suspicious/noExplicitAny: pied de liste simulé
    render(<FeaturesList {...(props({ items: FEATURES, total: 3 }) as any)} />);
    expect(screen.queryByText("Enregistrement…")).toBeNull();
  });
});
