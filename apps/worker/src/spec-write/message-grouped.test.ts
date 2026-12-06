import { describe, expect, it } from "vitest";
import {
  buildCommitMessage,
  buildGroupedMessage,
  hasOpsTrailer,
  opsTrailersOf,
} from "./message.ts";

const op = (kind: string, targetSpecId: string) => ({
  position: 1,
  kind,
  targetSpecId,
  payload: {},
});
const ana = { name: "Ana", email: "ana@example.test" };
const bob = { name: "Bob", email: "bob@example.test" };
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

describe("buildGroupedMessage", () => {
  it("un seul lot : exactement le message d'un lot (objet par défaut, trailers)", () => {
    const batch = {
      batchId: A,
      message: null,
      operations: [op("feature.create", "F-001")],
      author: ana,
    };
    expect(buildGroupedMessage([batch])).toBe(
      buildCommitMessage({ batchId: A, message: null, operations: batch.operations, author: ana }),
    );
  });

  it("plusieurs lots : objet « spec: N lots », un Koklo-Ops par lot dans l'ordre, co-auteurs dédoublonnés", () => {
    const message = buildGroupedMessage([
      { batchId: A, message: "libre", operations: [op("feature.create", "F-001")], author: ana },
      { batchId: B, message: null, operations: [op("feature.update", "F-001")], author: bob },
      {
        batchId: C,
        message: null,
        operations: [op("feature.delete", "F-002")],
        author: { ...ana, email: "ANA@example.test" },
      },
    ]);
    expect(message).toBe(
      [
        "spec: 3 lots",
        "",
        `Koklo-Ops: ${A}`,
        `Koklo-Ops: ${B}`,
        `Koklo-Ops: ${C}`,
        "Co-authored-by: Ana <ana@example.test>",
        "Co-authored-by: Bob <bob@example.test>",
        "",
      ].join("\n"),
    );
  });

  it("les contributeurs d'un lot sont crédités une fois, l'auteur supprimé n'ajoute rien", () => {
    const message = buildGroupedMessage([
      { batchId: A, message: null, operations: [], author: null, coAuthors: [bob] },
      { batchId: B, message: null, operations: [], author: ana, coAuthors: [bob] },
    ]);
    expect(message.match(/^Co-authored-by: /gm)).toHaveLength(2);
  });

  it("le commit de la rafale est reconnu pour chacun de ses lots, et seulement pour eux (reprise)", () => {
    const message = buildGroupedMessage([
      { batchId: A, message: null, operations: [], author: ana },
      { batchId: B, message: null, operations: [], author: ana },
    ]);
    expect(opsTrailersOf(message)).toEqual([A, B]);
    expect(hasOpsTrailer(message, A) && hasOpsTrailer(message, B)).toBe(true);
    expect(hasOpsTrailer(message, C)).toBe(false);
    expect(opsTrailersOf(`Koklo-Ops: ${A}`)).toEqual([]);
  });
});
