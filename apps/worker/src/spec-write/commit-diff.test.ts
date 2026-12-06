import { describe, expect, it } from "vitest";
import { changesOf, diffTrees } from "./commit-diff.ts";

describe("diffTrees (différence d'arbres par sha de blob)", () => {
  it("ajout, modification et suppression, chemins triés, sans toucher aux fichiers inchangés", () => {
    const from = { "a.md": "s1", "b.md": "s2", "c.md": "s3" };
    const to = { "a.md": "s1", "b.md": "s2bis", "d.md": "s4" };
    expect(diffTrees(from, to)).toEqual({
      upserts: [
        { path: "b.md", sha: "s2bis" },
        { path: "d.md", sha: "s4" },
      ],
      deletes: ["c.md"],
    });
  });

  it("arbres identiques : aucun changement", () => {
    expect(diffTrees({ "a.md": "s1" }, { "a.md": "s1" })).toEqual({ upserts: [], deletes: [] });
  });
});

describe("changesOf (changements de fichiers du commit)", () => {
  const prefix = (path: string) => `spec/${path}`;

  it("lit les contenus par sha et préfixe les chemins du dossier de la spec", () => {
    const diff = { upserts: [{ path: "b.md", sha: "s2" }], deletes: ["c.md"] };
    expect(changesOf(diff, new Map([["s2", "contenu"]]), prefix)).toEqual([
      { path: "spec/b.md", content: "contenu" },
      { path: "spec/c.md", delete: true },
    ]);
  });

  it("un blob absent est une erreur (jamais un fichier vide écrit)", () => {
    const diff = { upserts: [{ path: "b.md", sha: "inconnu" }], deletes: [] };
    expect(() => changesOf(diff, new Map(), prefix)).toThrow("blob de spec introuvable");
  });
});
