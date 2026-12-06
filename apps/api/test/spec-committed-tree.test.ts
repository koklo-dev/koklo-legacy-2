import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installBench } from "./helpers/repo-scene.ts";
import { commitAtHead } from "./helpers/spec-architecture.ts";
import { readScene, seedIndex, specReadApi } from "./helpers/spec-read.ts";
import { technicalApi } from "./helpers/spec-technical.ts";

/**
 * TK-143 lot A (critère 8) : la fiche d'une feature (`spec.getFeature`) et les sections de document sont lues dans
 * l'arbre et les blobs de la base ; le fournisseur n'est appelé ni pour lister ni pour lire.
 */
const bench = installBench({ beforeAll, afterAll, beforeEach });
const section = (title: string, body: string) =>
  `---\nstatut: validee\n---\n# ${title}\n\n${body}\n`;
const GIT_READS = ["listFiles", "readFile"] as const;

/** Range l'arbre et les blobs du commit `sha` comme le fait l'indexation du worker. */
async function storeTree(
  s: { organizationId: string; repoId: string },
  snapshotId: string,
  files: Record<string, string>,
) {
  const tree: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    const sha = (await import("node:crypto"))
      .createHash("sha1")
      .update(`blob ${Buffer.byteLength(content)}\0${content}`)
      .digest("hex");
    tree[path] = sha;
    await bench().database.query(
      "INSERT INTO spec_blobs (organization_id, repo_id, sha, content) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [s.organizationId, s.repoId, sha, content],
    );
  }
  await bench().database.query("UPDATE spec_snapshots SET files = $2::jsonb WHERE id = $1", [
    snapshotId,
    JSON.stringify(tree),
  ]);
}

describe("lectures de la spec dans l'arbre de la base", () => {
  it("sections de document : contenu des blobs, aucun appel de lecture au fournisseur", async () => {
    const s = await readScene(bench());
    const { snapshotId } = await seedIndex(bench(), s, [], { commit: true, entities: [] });
    const files = {
      "tech/cahier-technique/01-objet.md": section("Objet", "But."),
      "tech/cahier-technique/02-tests.md": section("Tests", "Plan."),
    };
    await commitAtHead(
      bench(),
      s,
      snapshotId,
      Object.entries(files).map(([path, content]) => ({ path, content })),
    );
    await storeTree(s, snapshotId, files);
    bench().harness.calls = [];

    const res = await technicalApi(bench().app, s.world.actors.designer).sections(s.projectId);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.sections.map((entry: { markdown: string }) => entry.markdown)).toEqual([
      "But.",
      "Plan.",
    ]);
    for (const method of GIT_READS) expect(bench().harness.callsOf(method), method).toHaveLength(0);
  });

  it("fiche d'une feature : contenu du blob, aucun appel au fournisseur", async () => {
    const s = await readScene(bench());
    const login = {
      id: "F-001",
      titre: "Connexion",
      statut: "specifiee",
      priorite: "must",
    } as never;
    const { snapshotId } = await seedIndex(bench(), s, [login], { commit: true });
    const auth = await bench().harness.authFor(s.owner);
    const { inner } = bench().harness;
    const listing = await inner.listFiles({ auth, repo: s.ref, ref: "cadrage" });
    const files: Record<string, string> = {};
    for (const entry of listing.files) {
      const read = await inner.readFile({ auth, repo: s.ref, ref: "cadrage", path: entry.path });
      files[entry.path] = read.content;
    }
    await storeTree(s, snapshotId, files);
    bench().harness.calls = [];

    const res = await specReadApi(bench().app, s.world.actors.dev).get(s.projectId, "F-001");

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ specId: "F-001", title: "Connexion" });
    for (const method of GIT_READS) expect(bench().harness.callsOf(method), method).toHaveLength(0);
  });
});
