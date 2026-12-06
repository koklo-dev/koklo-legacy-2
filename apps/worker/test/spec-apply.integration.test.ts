import { randomUUID } from "node:crypto";
import { revisionOf } from "@koklo/db";
import { emitFeatureMarkdown } from "@koklo/schema";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BOT,
  createPayload,
  type Scene,
  SPEC_APPLY_QUEUE,
  WorkerBench,
} from "./support/spec-write-bench.ts";

/**
 * TK-143 lot B : le job `spec-apply` (pg-boss réel, Postgres éphémère, faux fournisseur espionné) applique un lot à la
 * tête de travail EN BASE : arbre et blobs lus en base, `planBatch` inchangé, instantané provisoire, lot `applied`.
 * Aucun appel au fournisseur tant que l'arbre existe ; le commit chez le fournisseur n'est pas l'affaire de ce lot.
 */
let bench: WorkerBench;

beforeAll(async () => {
  bench = await WorkerBench.create();
  await bench.start();
}, 240_000);
afterAll(async () => {
  await bench?.dispose();
});
beforeEach(() => {
  bench.spy.reset();
});

const feature = (id: string) =>
  emitFeatureMarkdown({
    id,
    titre: `Feature ${id}`,
    statut: "brouillon",
    priorite: "should",
    tables: [],
    endpoints: [],
    ecrans: [],
    roles: [],
    regles: [],
    nfr: [],
    description: "",
    criteres: [],
  });

async function seedFeatures(scene: Scene, files: Record<string, string>) {
  const auth = await bench.spy.auth(scene.owner);
  const commit = await bench.spy.inner.writeCommit({
    auth,
    repo: scene.ref,
    branch: "cadrage",
    author: BOT,
    message: "test: départ",
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
  return commit.sha;
}

/** Tout appel au fournisseur échoue : un lot appliqué depuis un arbre en base n'en fait aucun. */
function forbidProvider(): void {
  for (const method of ["authenticate", "listFiles", "readFile", "listCommits", "writeCommit"]) {
    bench.spy.failWith(method, new Error(`appel fournisseur interdit : ${method}`));
  }
}

const snapshot = async (id: string) => {
  const [row] = await bench.query<{
    pending: boolean;
    commit_sha: string | null;
    batch_id: string | null;
    parent_snapshot_id: string | null;
    files: Record<string, string> | null;
  }>(
    "SELECT pending, commit_sha, batch_id, parent_snapshot_id, files FROM spec_snapshots WHERE id = $1",
    [id],
  );
  return row;
};

const featureTitles = (snapshotId: string) =>
  bench
    .query<{ spec_id: string; title: string }>(
      "SELECT spec_id, title FROM spec_features WHERE snapshot_id = $1 ORDER BY spec_id",
      [snapshotId],
    )
    .then((rows) => rows.map((row) => `${row.spec_id}:${row.title}`));

describe("la file spec-apply", () => {
  it("est créée par le worker en key_strict_fifo, avec des essais bornés", async () => {
    const queue = await bench.worker?.boss.getQueue(SPEC_APPLY_QUEUE);
    expect(queue?.policy).toBe("key_strict_fifo");
    expect(queue?.retryLimit).toBeGreaterThanOrEqual(1);
  });
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas d'un même job, un test par comportement
describe("application d'un lot en base", () => {
  it("lot applied, valeur en tête de travail, aucun appel fournisseur ni commit (critère 1)", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    // Premier lot : la branche n'a pas d'arbre en base, il est complété une fois chez le fournisseur.
    const first = await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Première") }],
    });
    expect(first.row.status).toBe("applied");
    expect(bench.spy.callsOf("readFile").length).toBeGreaterThan(0);
    const committedBefore = (await bench.heads(scene))?.committed_snapshot_id;
    const commitsBefore = (await bench.commits(scene)).length;
    bench.spy.reset();
    forbidProvider();

    const second = await bench.apply(scene, {
      message: "spec: seconde",
      operations: [{ kind: "feature.create", specId: "F-002", payload: createPayload("Seconde") }],
    });

    expect(second.row).toMatchObject({
      status: "applied",
      error_code: null,
      commit_sha: null,
      committed_at: null,
    });
    expect(bench.spy.calls).toEqual([]);
    const heads = await bench.heads(scene);
    expect(heads?.committed_snapshot_id).toBe(committedBefore);
    expect(heads?.snapshot_id).not.toBe(committedBefore);
    const working = await snapshot(heads?.snapshot_id ?? "");
    expect(working).toMatchObject({ pending: true, commit_sha: null, batch_id: second.id });
    expect(Object.keys(working?.files ?? {})).toEqual(
      expect.arrayContaining(["features/F-001-premiere.md", "features/F-002-seconde.md"]),
    );
    expect(await featureTitles(heads?.snapshot_id ?? "")).toEqual([
      "F-001:Première",
      "F-002:Seconde",
      "F-010:Feature F-010",
    ]);
    expect((await bench.commits(scene)).length).toBe(commitsBefore);
    expect((await bench.jobCompleted(second.id, 40_000, SPEC_APPLY_QUEUE)).state).toBe("completed");
  });

  it("la tête commitée garde ses lignes d'index ; le provisoire pointe son parent", async () => {
    const scene = await bench.scene();
    const head = await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    const first = await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Une") }],
    });
    const second = await bench.apply(scene, {
      operations: [
        { kind: "feature.update", specId: "F-001", payload: { title: "Une, renommée" } },
        { kind: "feature.delete", specId: "F-010" },
      ],
    });

    expect(first.row.status).toBe("applied");
    expect(second.row.status).toBe("applied");
    const heads = await bench.heads(scene);
    const working = await snapshot(heads?.snapshot_id ?? "");
    const parent = await snapshot(working?.parent_snapshot_id ?? "");
    expect(parent?.batch_id).toBe(first.id);
    expect(await featureTitles(heads?.snapshot_id ?? "")).toEqual(["F-001:Une, renommée"]);
    expect(await featureTitles(heads?.committed_snapshot_id ?? "")).toEqual([
      "F-010:Feature F-010",
    ]);
    expect((await snapshot(heads?.committed_snapshot_id ?? ""))?.commit_sha).toBe(head);
    expect(revisionOf({ commitSha: null, batchId: second.id })).toHaveLength(40);
  });

  it("un résultat métier n'écrit rien : conflit, tête de travail inchangée, aucun instantané", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Une") }],
    });
    const before = await bench.heads(scene);
    const snapshots = await bench.query("SELECT 1 FROM spec_snapshots WHERE repo_id = $1", [
      scene.repoId,
    ]);

    const conflict = await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-010", payload: createPayload("Doublon") }],
    });

    expect(conflict.row.status).toBe("conflict");
    expect(await bench.heads(scene)).toEqual(before);
    expect(
      await bench.query("SELECT 1 FROM spec_snapshots WHERE repo_id = $1", [scene.repoId]),
    ).toHaveLength(snapshots.length);
    expect((await bench.jobCompleted(conflict.id, 40_000, SPEC_APPLY_QUEUE)).state).toBe(
      "completed",
    );
  });

  it("la valeur de secret reste refusée avant tout : failed SPEC_INVALID, rien d'écrit", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    const secret = `ghp_${"x".repeat(36)}`;

    const refused = await bench.apply(scene, {
      operations: [
        {
          kind: "feature.create",
          specId: "F-001",
          payload: createPayload("Fuite", { description: secret }),
        },
      ],
    });

    expect(refused.row).toMatchObject({ status: "failed", error_code: "SPEC_INVALID" });
    expect(JSON.stringify(refused.row)).not.toContain(secret);
    const blobs = await bench.query("SELECT 1 FROM spec_blobs WHERE content LIKE $1", [
      `%${secret}%`,
    ]);
    expect(blobs).toEqual([]);
  });
});

describe("blob absent de la base", () => {
  it("un fichier jamais stocké est relu chez git à la révision commitée (vérifié par son sha), puis rangé", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Une") }],
    });
    await bench.query("DELETE FROM spec_blobs WHERE repo_id = $1 AND content LIKE '%F-010%'", [
      scene.repoId,
    ]);
    bench.spy.reset();

    const { row } = await bench.apply(scene, {
      operations: [{ kind: "feature.update", specId: "F-010", payload: { title: "Relue" } }],
    });

    expect(row.status).toBe("applied");
    expect(bench.spy.callsOf("readFile")).toHaveLength(1);
    expect(bench.spy.callsOf("writeCommit")).toEqual([]);
    const heads = await bench.heads(scene);
    expect(await featureTitles(heads?.snapshot_id ?? "")).toContain("F-010:Relue");
  });
});

describe("péremption entre auteurs (B890)", () => {
  const otherUser = async (scene: Scene) => {
    const id = randomUUID();
    await bench.query(
      "INSERT INTO users (id, name, email, email_verified, created_at, updated_at) VALUES ($1, 'Autre', $2, true, now(), now())",
      [id, `autre-${id.slice(0, 8)}@example.test`],
    );
    return { id, scene };
  };

  it("même auteur enchaîné sur une base dépassée : appliqué ; autre auteur : stale_base (critère 3)", async () => {
    const scene = await bench.scene();
    const base = await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    const mine = await bench.apply(scene, {
      baseSha: base,
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Une") }],
    });
    // La page n'a pas relu la tête : même base, même auteur.
    const chained = await bench.apply(scene, {
      baseSha: base,
      operations: [{ kind: "feature.create", specId: "F-002", payload: createPayload("Deux") }],
    });
    const { id: otherId } = await otherUser(scene);
    const stale = await bench.apply(scene, {
      baseSha: base,
      authorUserId: otherId,
      operations: [{ kind: "feature.create", specId: "F-003", payload: createPayload("Trois") }],
    });
    const fresh = await bench.apply(scene, {
      baseSha: revisionOf({ commitSha: null, batchId: chained.id }),
      authorUserId: otherId,
      operations: [{ kind: "feature.create", specId: "F-004", payload: createPayload("Quatre") }],
    });

    expect(mine.row.status).toBe("applied");
    expect(chained.row.status).toBe("applied");
    expect(stale.row).toMatchObject({ status: "conflict", error_code: "stale_base" });
    expect(fresh.row.status).toBe("applied");
  });

  it("une tête déplacée par un push étranger (base absente de la chaîne) périme le lot", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Une") }],
    });

    const row = (
      await bench.apply(scene, {
        baseSha: "1".repeat(40),
        operations: [{ kind: "feature.create", specId: "F-002", payload: createPayload("Deux") }],
      })
    ).row;

    expect(row).toMatchObject({ status: "conflict", error_code: "stale_base" });
  });
});

describe("volume", () => {
  it("100 opérations appliquées en base en moins de 1,5 s (prise du job comprise)", async () => {
    const scene = await bench.scene();
    await seedFeatures(scene, { "features/F-010-ancienne.md": feature("F-010") });
    // Premier lot : complète l'arbre une fois, hors mesure.
    await bench.apply(scene, {
      operations: [{ kind: "feature.create", specId: "F-001", payload: createPayload("Départ") }],
    });
    bench.spy.reset();
    forbidProvider();

    const { id, row } = await bench.apply(scene, {
      operations: Array.from({ length: 100 }, (_, index) => ({
        kind: "feature.create",
        specId: `F-${String(index + 100).padStart(3, "0")}`,
        payload: createPayload(`Feature ${index}`),
      })),
    });

    expect(row.status).toBe("applied");
    const [times] = await bench.query<{ ms: number }>(
      "SELECT extract(epoch FROM (updated_at - enqueued_at)) * 1000 AS ms FROM spec_write_batches WHERE id = $1",
      [id],
    );
    expect(Number(times?.ms)).toBeLessThan(1500);
    expect(bench.spy.calls).toEqual([]);
  });
});
