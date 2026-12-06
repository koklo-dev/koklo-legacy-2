import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { featureMd, featurePath, tableYaml } from "./support/spec-files.ts";
import { WebhookBench, type WebhookScene } from "./support/webhook-bench.ts";

/**
 * TK-143 lot A (B894) : l'indexation écrit l'arbre de la tête (`spec_snapshots.files` : chemin relatif à la spec ->
 * sha de blob, pour TOUS les fichiers listés) et les blobs des fichiers lus (`spec_blobs`), pose la tête commitée, et
 * complète une fois un instantané indexé sans arbre.
 */
let bench: WebhookBench;
let scene: WebhookScene;

const SPEC = {
  [featurePath("F-001", "inscription")]: featureMd("F-001", "Inscription", { priority: "must" }),
  "data/tables/T-user.yaml": tableYaml("T-user"),
  "notes/libre.txt": "fichier non reconnu par le schéma",
};

beforeAll(async () => {
  bench = await WebhookBench.create();
  await bench.start();
}, 240_000);
afterAll(async () => {
  await bench?.dispose();
});
beforeEach(async () => {
  scene = await bench.scene();
});

const treeOf = async (sha: string) => {
  const [row] = await bench.query<{ files: Record<string, string> | null }>(
    "SELECT files FROM spec_snapshots WHERE repo_id = $1 AND commit_sha = $2",
    [scene.repoId, sha],
  );
  return row?.files ?? null;
};
const blobs = () =>
  bench.query<{ sha: string; content: string }>(
    "SELECT sha, content FROM spec_blobs WHERE repo_id = $1 ORDER BY sha",
    [scene.repoId],
  );

describe("arbre et blobs écrits par l'indexation", () => {
  it("files = tous les fichiers listés (sha de blob git), blobs = fichiers lus, tête commitée = tête", async () => {
    const head = await bench.commit(scene, SPEC);
    await bench.push(scene, { after: head });

    const tree = await treeOf(head);
    expect(Object.keys(tree ?? {})).toEqual(
      expect.arrayContaining([
        "koklo.project.yaml",
        "features/F-001-inscription.md",
        "data/tables/T-user.yaml",
        "notes/libre.txt",
      ]),
    );
    const stored = await blobs();
    const contents = stored.map((blob) => blob.content);
    expect(contents).toContain(SPEC["data/tables/T-user.yaml"]);
    expect(contents).not.toContain(SPEC["notes/libre.txt"]);
    for (const blob of stored) expect(Object.values(tree ?? {})).toContain(blob.sha);
    const [heads] = await bench.query<{ committed_snapshot_id: string; snapshot_id: string }>(
      "SELECT committed_snapshot_id, snapshot_id FROM spec_heads WHERE repo_id = $1 AND branch = 'cadrage'",
      [scene.repoId],
    );
    expect(heads?.committed_snapshot_id).toBe(heads?.snapshot_id);
  });

  it("idempotent : rejouer le push ne change ni l'arbre ni les blobs", async () => {
    const head = await bench.commit(scene, SPEC);
    await bench.push(scene, { after: head });
    const before = { tree: await treeOf(head), blobs: await blobs() };
    await bench.push(scene, { after: head });
    expect({ tree: await treeOf(head), blobs: await blobs() }).toEqual(before);
  });

  it("dédoublonné : un fichier inchangé garde son blob d'un instantané à l'autre", async () => {
    const first = await bench.commit(scene, SPEC);
    await bench.push(scene, { after: first });
    const count = (await blobs()).length;
    const second = await bench.commit(scene, {
      [featurePath("F-002", "profil")]: featureMd("F-002", "Profil", { priority: "could" }),
    });
    await bench.push(scene, { after: second });
    expect((await blobs()).length).toBe(count + 1);
    const treeFirst = await treeOf(first);
    const treeSecond = await treeOf(second);
    expect(treeSecond?.["data/tables/T-user.yaml"]).toBe(treeFirst?.["data/tables/T-user.yaml"]);
  });
});

describe("instantané ancien sans arbre", () => {
  it("est complété une fois (arbre et blobs, entités intactes), puis plus aucune lecture de fichier", async () => {
    const head = await bench.commit(scene, SPEC);
    await bench.push(scene, { after: head });
    const rowIds = () =>
      bench.query<{ id: string }>(
        "SELECT f.id FROM spec_features f JOIN spec_snapshots s ON s.id = f.snapshot_id WHERE s.repo_id = $1 ORDER BY f.id",
        [scene.repoId],
      );
    const entityIds = await rowIds();
    await bench.query("UPDATE spec_snapshots SET files = NULL WHERE repo_id = $1", [scene.repoId]);
    await bench.query("DELETE FROM spec_blobs WHERE repo_id = $1", [scene.repoId]);
    expect(await treeOf(head)).toBeNull();

    bench.spy.reset();
    await bench.push(scene, { after: head });
    expect(Object.keys((await treeOf(head)) ?? {}).length).toBeGreaterThan(2);
    expect((await blobs()).length).toBeGreaterThan(0);
    expect(await rowIds()).toEqual(entityIds);

    bench.spy.reset();
    await bench.push(scene, { after: head });
    expect(bench.spy.callsOf("readFile")).toHaveLength(0);
  });
});
