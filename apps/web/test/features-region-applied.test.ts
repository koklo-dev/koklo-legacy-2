import type { SpecBatchOutput } from "@koklo/contract";
import { describe, expect, it } from "vitest";
import { writeRegionText } from "../src/lib/features-region.ts";
import type { FeatureWrite } from "../src/lib/use-feature-submit.ts";

/**
 * TK-143 (contrat 3.21.0) : `applied` (lot en tête de travail, commit à venir) n'est PAS un état terminal du suivi
 * d'une écriture ; il se lit comme « écriture en cours », jamais comme « en attente de son tour » ni comme terminé.
 */
const batch = (status: SpecBatchOutput["status"]): SpecBatchOutput =>
  ({ id: "b", status }) as SpecBatchOutput;

const write = (status: SpecBatchOutput["status"]): FeatureWrite =>
  ({
    phase: "tracking",
    meta: { kind: "create", title: "Accueil" },
    batch: batch(status),
    slow: false,
  }) as unknown as FeatureWrite;

describe("région d'état d'une écriture : lot applied", () => {
  it("applied et committing : « Écriture en cours… » (formulaire ouvert)", () => {
    expect(writeRegionText(write("applied"), true)).toBe("Écriture en cours…");
    expect(writeRegionText(write("committing"), true)).toBe("Écriture en cours…");
  });

  it("queued reste « en attente de son tour »", () => {
    expect(writeRegionText(write("queued"), true)).toContain("En attente de son tour.");
  });

  it("formulaire fermé : le suivi de la page continue pendant applied", () => {
    expect(writeRegionText(write("applied"), false)).toContain("en cours");
  });
});
