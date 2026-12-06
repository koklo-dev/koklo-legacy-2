import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION, specBatchStatusSchema, specHeadSchema } from "../src/index.ts";
import { generateOpenApi } from "../src/openapi.ts";
import { batch, input, isValid, output, SHA, specHead } from "./support.ts";

/** Contrat 3.21.0 (TK-143, B888/B889/B892) : lots appliqués, tête de travail en attente, tête commitée, refus d'attente. */
describe("contrat 3.21.0 : écriture différée de la spec", () => {
  it("la version est 3.21.0 (additif : mineure)", () => {
    expect(CONTRACT_VERSION).toBe("3.21.0");
  });

  it("un lot peut être `applied` (non terminal) en plus des statuts connus", () => {
    expect(specBatchStatusSchema.options).toEqual([
      "queued",
      "applied",
      "committing",
      "committed",
      "failed",
      "conflict",
    ]);
  });

  it("specBatch.submit et specBatch.get rendent un lot applied sans SHA de commit", async () => {
    const applied = { ...batch, status: "applied", commitSha: null, committedAt: null };
    expect(await isValid(output("specBatch.submit"), applied)).toBe(true);
    expect(await isValid(output("specBatch.get"), applied)).toBe(true);
  });

  it("spec.head porte `pending` (booléen) et `committedSha` (SHA ou null), tous deux requis", async () => {
    const out = output("spec.head");
    expect(await isValid(out, specHead)).toBe(true);
    expect(await isValid(out, { ...specHead, pending: true, committedSha: SHA })).toBe(true);
    expect(await isValid(out, { ...specHead, committedSha: null })).toBe(true);
    const { pending: _pending, ...withoutPending } = specHead;
    const { committedSha: _sha, ...withoutCommitted } = specHead;
    expect(await isValid(out, withoutPending)).toBe(false);
    expect(await isValid(out, withoutCommitted)).toBe(false);
    expect(await isValid(out, { ...specHead, committedSha: "pas-un-sha" })).toBe(false);
    expect(specHeadSchema.safeParse(null).success).toBe(true);
  });

  it("l'OpenAPI déclare le statut `applied` et le refus 409 `write_in_progress` de review.submit et idea.freeze", async () => {
    const text = JSON.stringify(await generateOpenApi());
    expect(text).toContain('"applied"');
    expect(text.match(/write_in_progress/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(input("review.submit")).toBeDefined();
  });
});
