import { describe, expect, it } from "vitest";
import { blobsOf, gitBlobSha, treeOf } from "../src/webhook/tree-blobs.ts";

/** TK-143 lot A (B894) : arbre `{chemin relatif à la spec: sha de blob}` et blobs des fichiers lus. */
const HELLO = "ce013625030ba8dba906f756967f9e9ca394464a";
const A = "a".repeat(40);
const B = "b".repeat(40);

describe("gitBlobSha", () => {
  it("rend le sha de blob git connu de « hello\\n »", () => {
    expect(gitBlobSha("hello\n")).toBe(HELLO);
  });

  it("compte les octets, pas les caractères", () => {
    expect(gitBlobSha("é")).not.toBe(gitBlobSha("e"));
    expect(gitBlobSha("")).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
  });
});

describe("treeOf", () => {
  const files = [
    { path: "koklo.project.yaml", sha: A },
    { path: "README.md", sha: B },
  ];

  it("spec à la racine : tous les fichiers listés, chemins inchangés", () => {
    expect(treeOf(files, null)).toEqual({ "koklo.project.yaml": A, "README.md": B });
  });

  it("monorepo : seuls les fichiers du dossier de spec, chemins relatifs à sa racine", () => {
    const mono = [
      { path: "spec/koklo.project.yaml", sha: A },
      { path: "spec/features/F-001-x.md", sha: B },
      { path: "src/index.ts", sha: B },
      { path: "specification/x.md", sha: B },
    ];
    expect(treeOf(mono, "spec")).toEqual({
      "koklo.project.yaml": A,
      "features/F-001-x.md": B,
    });
  });
});

describe("blobsOf", () => {
  const tree = { "features/F-001.md": A, "features/F-002.md": A, "data/t.yaml": B };

  it("un blob par sha distinct, contenu des fichiers lus", () => {
    const read = [
      { path: "features/F-001.md", content: "un" },
      { path: "features/F-002.md", content: "un" },
      { path: "data/t.yaml", content: "deux" },
    ];
    expect(blobsOf(tree, read)).toEqual([
      { sha: A, content: "un" },
      { sha: B, content: "deux" },
    ]);
  });

  it("ignore un fichier lu absent de l'arbre", () => {
    expect(blobsOf(tree, [{ path: "autre.md", content: "x" }])).toEqual([]);
  });
});
