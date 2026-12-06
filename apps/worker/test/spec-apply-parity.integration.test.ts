import { isFlowPath, parseSpecFiles } from "@koklo/schema";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recognizedSpecPaths } from "../src/spec-read/read-spec.ts";
import { rowsOf } from "../src/webhook/index-rows.ts";
import { isDocSection } from "../src/webhook/push.ts";
import { endpointYaml, featureMd, featurePath, tableYaml } from "./support/spec-files.ts";
import { BOT, createPayload, type Scene, WorkerBench } from "./support/spec-write-bench.ts";

/**
 * TK-143 lot B (B895) : l'instantané provisoire d'un lot appliqué est identique à la réindexation complète des mêmes
 * fichiers (arbre et blobs de l'instantané, `parseSpecFiles` + `rowsOf`, les fonctions du webhook), et le dépôt sans
 * arbre est complété d'abord. Garde obligatoire du choix de réindexation (B898).
 */
let bench: WorkerBench;

beforeAll(async () => {
  bench = await WorkerBench.create();
  await bench.start();
}, 240_000);
afterAll(async () => {
  await bench?.dispose();
});

const SPEC = {
  [featurePath("F-001", "inscription")]: featureMd("F-001", "Inscription", {
    criteria: ["Premier", "Second"],
    tables: ["T-user"],
    endpoints: ["E-signup"],
  }),
  [featurePath("F-002", "connexion")]: featureMd("F-002", "Connexion", { tables: ["T-user"] }),
  "data/tables/T-user.yaml": tableYaml("T-user"),
  "design/endpoints/E-signup.yaml": endpointYaml("E-signup", "POST", "/signup"),
};

async function seed(scene: Scene) {
  const auth = await bench.spy.auth(scene.owner);
  await bench.spy.inner.writeCommit({
    auth,
    repo: scene.ref,
    branch: "cadrage",
    author: BOT,
    message: "test: départ",
    files: Object.entries(SPEC).map(([path, content]) => ({ path, content })),
  });
}

/** Lignes d'un instantané, sans identifiant ni date : de quoi comparer deux indexations. */
async function rowsOfSnapshot(snapshotId: string) {
  const q = <T extends pg.QueryResultRow>(sql: string) => bench.query<T>(sql, [snapshotId]);
  return {
    features: await q(
      "SELECT spec_id, title, status::text, priority::text, file_path FROM spec_features WHERE snapshot_id = $1 ORDER BY spec_id",
    ),
    criteria: await q(
      `SELECT f.spec_id AS feature, c.spec_id, c.position, c.title FROM spec_criteria c
       JOIN spec_features f ON f.id = c.feature_id WHERE f.snapshot_id = $1 ORDER BY 1, 2`,
    ),
    tableLinks: await q(
      `SELECT f.spec_id AS feature, l.target_spec_id FROM spec_feature_tables l
       JOIN spec_features f ON f.id = l.feature_id WHERE f.snapshot_id = $1 ORDER BY 1, 2`,
    ),
    endpointLinks: await q(
      `SELECT f.spec_id AS feature, l.target_spec_id FROM spec_feature_endpoints l
       JOIN spec_features f ON f.id = l.feature_id WHERE f.snapshot_id = $1 ORDER BY 1, 2`,
    ),
    tables: await q("SELECT spec_id, file_path FROM spec_tables WHERE snapshot_id = $1 ORDER BY 1"),
    endpoints: await q(
      "SELECT spec_id, method::text, path, file_path FROM spec_endpoints WHERE snapshot_id = $1 ORDER BY 1",
    ),
    entities: await q(
      "SELECT kind, spec_id, zone, path, data, content_hash, sort FROM spec_entities WHERE snapshot_id = $1 ORDER BY kind, spec_id",
    ),
  };
}

/** Réindexation complète attendue : les fichiers de l'arbre et de ses blobs, par les fonctions de l'indexeur. */
async function fullReindex(snapshotId: string, repoId: string) {
  const [snapshot] = await bench.query<{ files: Record<string, string> }>(
    "SELECT files FROM spec_snapshots WHERE id = $1",
    [snapshotId],
  );
  const tree = snapshot?.files ?? {};
  const blobs = new Map(
    (
      await bench.query<{ sha: string; content: string }>(
        "SELECT sha, content FROM spec_blobs WHERE repo_id = $1",
        [repoId],
      )
    ).map((blob) => [blob.sha, blob.content]),
  );
  const paths = recognizedSpecPaths(
    null,
    Object.keys(tree).map((path) => ({ path })),
    { flows: true, docs: true },
  );
  const files = paths
    .map((path) => ({ path, content: blobs.get(tree[path] ?? "") ?? "" }))
    .filter((file) => !isDocSection(file.path));
  const rows = rowsOf(
    parseSpecFiles(files).spec,
    files.filter((file) => isFlowPath(file.path)),
  );
  return {
    features: rows.features.map((row) => ({
      spec_id: row.specId,
      title: row.title,
      status: row.status,
      priority: row.priority,
      file_path: row.filePath,
    })),
    tables: rows.tables.map((row) => ({ spec_id: row.specId, file_path: row.filePath })),
    endpoints: rows.endpoints.map((row) => ({
      spec_id: row.specId,
      method: row.method,
      path: row.path,
      file_path: row.filePath,
    })),
    entities: rows.entities.map((row) => ({
      kind: row.kind,
      spec_id: row.specId,
      zone: row.zone,
      path: row.path,
      data: JSON.parse(JSON.stringify(row.data)),
      content_hash: row.contentHash,
      sort: row.sort,
    })),
  };
}

describe("parité de l'instantané provisoire avec la réindexation complète (B895)", () => {
  it("lignes, jointures et entités du provisoire = celles de l'indexation du même arbre", async () => {
    const scene = await bench.scene();
    await seed(scene);
    const applied = await bench.apply(scene, {
      operations: [
        {
          kind: "feature.create",
          specId: "F-003",
          payload: createPayload("Profil", { tables: ["T-user"] }),
        },
        { kind: "feature.update", specId: "F-002", payload: { title: "Connexion rapide" } },
      ],
    });
    expect(applied.row.status).toBe("applied");
    const heads = await bench.heads(scene);
    const provisional = await rowsOfSnapshot(heads?.snapshot_id ?? "");
    const expected = await fullReindex(heads?.snapshot_id ?? "", scene.repoId);

    expect(provisional.features.map((row) => row.spec_id)).toEqual(["F-001", "F-002", "F-003"]);
    expect(provisional.features).toEqual(expected.features);
    expect(provisional.tables).toEqual(expected.tables);
    expect(provisional.endpoints).toEqual(expected.endpoints);
    expect(provisional.entities).toEqual(expected.entities);
    expect(provisional.criteria.length).toBe(2);
    expect(provisional.tableLinks).toEqual(
      expect.arrayContaining([{ feature: "F-003", target_spec_id: "T-user" }]),
    );
    expect(provisional.endpointLinks).toEqual([{ feature: "F-001", target_spec_id: "E-signup" }]);
  });

  it("dépôt sans arbre : complété d'abord (arbre et blobs écrits, entités non réécrites), puis appliqué", async () => {
    const scene = await bench.scene();
    await seed(scene);
    expect(await bench.heads(scene)).toBeUndefined();

    const applied = await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-004", payload: createPayload("Neuf") }],
    });

    expect(applied.row.status).toBe("applied");
    const heads = await bench.heads(scene);
    const [committed] = await bench.query<{
      files: Record<string, string> | null;
      commit_sha: string;
    }>("SELECT files, commit_sha FROM spec_snapshots WHERE id = $1", [
      heads?.committed_snapshot_id,
    ]);
    expect(Object.keys(committed?.files ?? {})).toEqual(
      expect.arrayContaining(["data/tables/T-user.yaml", "features/F-001-inscription.md"]),
    );
    expect(committed?.commit_sha).toHaveLength(40);
    expect(bench.spy.callsOf("writeCommit")).toEqual([]);
  });
});
