import type { SpecBatchOutput } from "@koklo/contract";
import { describe, expect, it } from "vitest";
import { writeRegionText } from "../src/lib/features-region.ts";
import type { FeatureWrite } from "../src/lib/use-feature-submit.ts";

/**
 * TK-144 (contrat 3.21.0) : `applied` (lot écrit en tête de travail, commit à venir) est un succès de l'écriture : la
 * région d'état ne dit plus « en cours ». Seuls `queued` et `committing` restent un suivi.
 */
const batch = (status: SpecBatchOutput["status"]): SpecBatchOutput =>
  ({ id: "b", status }) as SpecBatchOutput;

const write = (status: SpecBatchOutput["status"], phase = "tracking"): FeatureWrite =>
  ({
    phase,
    meta: { kind: "create", title: "Accueil" },
    batch: batch(status),
    slow: false,
  }) as unknown as FeatureWrite;

describe("région d'état d'une écriture : lot applied", () => {
  it("committing : « Écriture en cours… » (formulaire ouvert)", () => {
    expect(writeRegionText(write("committing"), true)).toBe("Écriture en cours…");
  });

  it("applied : un succès, plus rien à annoncer comme en cours", () => {
    expect(writeRegionText(write("applied", "saved"), true)).toBe("");
    expect(writeRegionText(write("applied", "saved"), false)).toBe("");
  });

  it("queued reste « en attente de son tour »", () => {
    expect(writeRegionText(write("queued"), true)).toContain("En attente de son tour.");
  });

  it("formulaire fermé : le suivi de la page continue pendant un lot en file", () => {
    expect(writeRegionText(write("queued"), false)).toContain("en cours");
  });
});
