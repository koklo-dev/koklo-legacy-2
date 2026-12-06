import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { provisionalRevision, revisionOf } from "../src/index.ts";

/** TK-143 (B891, B893) : la révision d'un instantané est son SHA, ou l'empreinte `sha1("koklo-pending:" + lot)` tant qu'il est provisoire. */
const BATCH = "0192a3b4-0000-7000-8000-000000000001";
const SHA = "a".repeat(40);

describe("provisionalRevision", () => {
  it("vaut sha1(« koklo-pending: » + lot), 40 hexadécimaux", () => {
    const expected = createHash("sha1").update(`koklo-pending:${BATCH}`).digest("hex");
    expect(provisionalRevision(BATCH)).toBe(expected);
    expect(provisionalRevision(BATCH)).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("revisionOf", () => {
  it("rend le SHA du commit pour un instantané commité", () => {
    expect(revisionOf({ commitSha: SHA, batchId: null })).toBe(SHA);
    expect(revisionOf({ commitSha: SHA, batchId: BATCH })).toBe(SHA);
  });

  it("rend l'empreinte du lot pour un instantané provisoire", () => {
    expect(revisionOf({ commitSha: null, batchId: BATCH })).toBe(provisionalRevision(BATCH));
  });

  it("refuse un instantané sans SHA ni lot", () => {
    expect(() => revisionOf({ commitSha: null, batchId: null })).toThrow();
  });
});
