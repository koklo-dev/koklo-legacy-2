// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SyncStatus } from "../src/index.ts";

/** TK-144 lot A : indicateur d'écriture différée (DESIGN.md §5.32). */
const LABELS = {
  saved: "Enregistré",
  syncing: "Synchronisation avec GitHub…",
  synced: "À jour",
  failed: "Non enregistré",
} as const;

describe("SyncStatus", () => {
  it.each(Object.entries(LABELS))("état %s : libellé exact, annonce polie", (state, label) => {
    const { container } = render(<SyncStatus state={state as keyof typeof LABELS} />);
    const line = screen.getByText(label).closest("p");
    expect(line).toHaveAttribute("aria-live", "polite");
    expect(line?.className).toContain("text-meta");
    expect(screen.queryByRole("status")).toBeNull();
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("failed seul est en text-destructive", () => {
    const { rerender } = render(<SyncStatus state="failed" />);
    expect(screen.getByText("Non enregistré").closest("p")?.className).toContain(
      "text-destructive",
    );
    rerender(<SyncStatus state="synced" />);
    expect(screen.getByText("À jour").closest("p")?.className).not.toContain("text-destructive");
  });

  it("la rotation n'existe que sous motion-safe et seulement en synchronisation", () => {
    const { container, rerender } = render(<SyncStatus state="syncing" />);
    const cls = container.querySelector("svg")?.getAttribute("class") ?? "";
    expect(cls).toContain("motion-safe:animate-spin");
    expect(cls.replace("motion-safe:animate-spin", "")).not.toContain("animate-spin");
    rerender(<SyncStatus state="saved" />);
    expect(container.querySelector("svg")?.getAttribute("class") ?? "").not.toContain("animate");
  });

  it("className ajoutée à la ligne", () => {
    render(<SyncStatus state="synced" className="mt-2" />);
    expect(screen.getByText("À jour").closest("p")?.className).toContain("mt-2");
  });
});
