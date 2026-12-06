import { provisionalRevision } from "@koklo/db";
import { describe, expect, it } from "vitest";
import { gitBlobSha } from "../webhook/tree-blobs.ts";
import { appliedSince, nextTree } from "./apply-state.ts";

const COMMIT = "a".repeat(40);
const pending = (batchId: string) => ({ commitSha: null, batchId });

describe("appliedSince (B890)", () => {
  it("rend les lots appliqués entre la tête et la base, du plus récent au plus ancien", () => {
    const chain = [
      pending("b3"),
      pending("b2"),
      pending("b1"),
      { commitSha: COMMIT, batchId: null },
    ];
    expect(appliedSince(chain, COMMIT)).toEqual(["b3", "b2", "b1"]);
    expect(appliedSince(chain, provisionalRevision("b2"))).toEqual(["b3"]);
    expect(appliedSince(chain, provisionalRevision("b3"))).toEqual([]);
  });

  it("base absente de la chaîne, ou derrière un instantané commité étranger : indéterminée", () => {
    expect(
      appliedSince([pending("b1"), { commitSha: COMMIT, batchId: null }], "b".repeat(40)),
    ).toBe(undefined);
    const foreign = [{ commitSha: "c".repeat(40), batchId: null }, pending("old")];
    expect(appliedSince(foreign, provisionalRevision("old"))).toBe(undefined);
    expect(appliedSince([], COMMIT)).toBe(undefined);
  });
});

describe("nextTree", () => {
  it("ajoute, modifie et supprime sans toucher l'arbre de départ ; sha de blob git, blobs des seuls contenus nouveaux", () => {
    const tree = { "a.md": "sha-a", "b.md": "sha-b", "c.md": "sha-c" };

    const next = nextTree(tree, [
      { path: "b.md", content: "hello\n" },
      { path: "d.md", content: "neuf" },
      { path: "c.md", delete: true },
    ]);

    expect(next.tree).toEqual({
      "a.md": "sha-a",
      "b.md": "ce013625030ba8dba906f756967f9e9ca394464a",
      "d.md": gitBlobSha("neuf"),
    });
    expect(next.blobs).toEqual([
      { sha: "ce013625030ba8dba906f756967f9e9ca394464a", content: "hello\n" },
      { sha: gitBlobSha("neuf"), content: "neuf" },
    ]);
    expect(tree).toEqual({ "a.md": "sha-a", "b.md": "sha-b", "c.md": "sha-c" });
  });
});
