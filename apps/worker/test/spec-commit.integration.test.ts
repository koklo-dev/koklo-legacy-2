import { GitAuthExpiredError, GitProviderUnavailableError } from "@koklo/domain";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { featureMd, featurePath } from "./support/spec-files.ts";
import { createPayload, SPEC_COMMIT_QUEUE } from "./support/spec-write-bench.ts";
import { WebhookBench, type WebhookScene } from "./support/webhook-bench.ts";

/**
 * TK-143 lot C : le job `spec-commit` commite les lots `applied` d'une branche en UN commit (trailers `Koklo-Ops` par lot,
 * co-auteurs), rejoue les lots sur une tête étrangère, reprend après une panne, et le webhook ne recule jamais la tête de travail.
 * pg-boss réel, Postgres éphémère, faux fournisseur espionné.
 */
let bench: WebhookBench;
let scene: WebhookScene;

beforeAll(async () => {
  bench = await WebhookBench.create();
}, 240_000);
afterAll(async () => {
  await bench?.dispose();
});
beforeEach(async () => {
  scene = await bench.scene();
  bench.spy.reset();
});

const create = (id: string, title: string) => ({
  operations: [{ kind: "feature.create", specId: id, payload: createPayload(title) }],
});

/** Insère et enfile un lot sans attendre son application. */
async function submit(id: string, title: string) {
  const batch = await bench.inner.insertBatch(scene, create(id, title));
  await bench.inner.enqueueApply(scene, batch);
  return batch;
}

const snapshotsOf = (pending: boolean) =>
  bench.query<{ id: string }>("SELECT id FROM spec_snapshots WHERE repo_id = $1 AND pending = $2", [
    scene.repoId,
    pending,
  ]);

const workingTitles = async () => {
  const rows = await bench.query<{ title: string }>(
    `SELECT f.title FROM spec_features f JOIN spec_heads h ON h.snapshot_id = f.snapshot_id
     WHERE h.repo_id = $1 AND h.branch = 'cadrage' ORDER BY f.spec_id`,
    [scene.repoId],
  );
  return rows.map((row) => row.title);
};

describe("rafale de lots : un seul commit", () => {
  beforeAll(async () => {
    // Regroupement de 12 s : tous les lots de la rafale sont appliqués avant la prise du job.
    await bench.start(
      {},
      {},
      { specCommit: { delaySeconds: 12, retryLimit: 1, retryDelaySeconds: 1 } },
    );
  });

  it("10 lots du même auteur : 1 commit, 10 trailers Koklo-Ops, un seul co-auteur, lots committed (critère 2)", async () => {
    const before = (await bench.inner.commits(scene)).length;
    const ids: string[] = [];
    for (let index = 1; index <= 10; index++) {
      ids.push(await submit(`F-${100 + index}`, `Rafale ${index}`));
    }
    const rows = await Promise.all(ids.map((id) => bench.inner.finished(id, 90_000)));

    const commits = await bench.inner.commits(scene);
    expect(commits.length - before).toBe(1);
    const message = commits[0]?.message ?? "";
    expect(message.split("\n").filter((line) => line.startsWith("Koklo-Ops: "))).toEqual(
      ids.map((id) => `Koklo-Ops: ${id}`),
    );
    expect(message.match(/^Co-authored-by: /gm)).toHaveLength(1);
    expect(message.split("\n")[0]).toBe("spec: 10 lots");
    expect(new Set(rows.map((row) => row.commit_sha))).toEqual(new Set([commits[0]?.sha]));
    expect(rows.every((row) => row.status === "committed" && row.committed_at !== null)).toBe(true);
    // La rafale commitée : plus aucun instantané provisoire, tête de travail = tête commitée = le commit.
    expect(await snapshotsOf(true)).toEqual([]);
    const heads = await bench.inner.heads(scene);
    expect(heads?.snapshot_id).toBe(heads?.committed_snapshot_id);
    expect(await bench.inner.files(scene)).toHaveLength(11 + 1);
    expect(await workingTitles()).toHaveLength(10);
  }, 120_000);
});

describe("tête étrangère pendant l'attente", () => {
  beforeAll(async () => {
    await bench.start(
      {},
      {},
      { specCommit: { delaySeconds: 6, retryLimit: 1, retryDelaySeconds: 1 } },
    );
  });

  it("push étranger : les lots sont rejoués, celui qui ne passe plus est en conflit et sa valeur disparaît (critère 5)", async () => {
    const collides = await submit("F-001", "Collision");
    const fine = await submit("F-002", "Sans conflit");
    await bench.inner.settled(fine);
    await bench.commit(scene, { [featurePath("F-001", "autre")]: featureMd("F-001", "Étrangère") });

    const [lost, kept] = await Promise.all([
      bench.inner.finished(collides, 90_000),
      bench.inner.finished(fine, 90_000),
    ]);

    expect(lost.status).toBe("conflict");
    expect(lost.error_code).toBe("write_conflict");
    expect(kept.status).toBe("committed");
    const files = await bench.inner.files(scene);
    expect(files).toContain(featurePath("F-001", "autre"));
    expect(files.filter((path) => path.includes("F-002"))).toHaveLength(1);
    expect(files.filter((path) => path.includes("F-001"))).toHaveLength(1);
    await vi.waitFor(
      async () => {
        expect(await workingTitles()).toEqual(["Étrangère", "Sans conflit"]);
        const heads = await bench.inner.heads(scene);
        expect(heads?.snapshot_id).toBe(heads?.committed_snapshot_id);
        expect(await snapshotsOf(true)).toEqual([]);
      },
      { timeout: 20_000 },
    );
  }, 120_000);
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: un banc, quatre pannes (transitoire, définitive, reprise par trailer), un test par cas
describe("pannes du fournisseur au commit", () => {
  beforeAll(async () => {
    await bench.start(
      {},
      {},
      { specCommit: { delaySeconds: 1, retryLimit: 1, retryDelaySeconds: 1 } },
    );
  });

  it("panne transitoire : les lots restent applied, le 2e essai commite", async () => {
    bench.spy.failWith(
      "writeCommit",
      new GitProviderUnavailableError({ operation: "writeCommit" }),
      1,
    );
    const id = await submit("F-001", "Transitoire");
    await bench.inner.settled(id);
    await vi.waitFor(
      () => expect(bench.spy.callsOf("writeCommit").length).toBeGreaterThanOrEqual(1),
      { timeout: 30_000 },
    );
    expect((await bench.inner.batch(id))?.status).toBe("applied");

    const row = await bench.inner.finished(id, 60_000);
    expect(row.status).toBe("committed");
    expect(bench.spy.callsOf("writeCommit")).toHaveLength(2);
    expect(bench.spy.callsOf("writeCommit")[0]?.failed).toBe(true);
  }, 120_000);

  it("panne définitive : lot failed, tête de travail reconstruite sur la tête commitée (critère 6)", async () => {
    bench.spy.failWith(
      "writeCommit",
      new GitAuthExpiredError({
        operation: "writeCommit",
        kind: "installation",
        refreshable: false,
      }),
    );
    const id = await submit("F-003", "Définitive");

    const row = await bench.inner.finished(id, 60_000);

    expect(row).toMatchObject({ status: "failed", error_code: "PROVIDER_AUTH_EXPIRED" });
    // Le lot est réglé d'abord, la tête de travail est reconstruite juste après.
    await vi.waitFor(
      async () => {
        expect(await workingTitles()).not.toContain("Définitive");
        const heads = await bench.inner.heads(scene);
        expect(heads?.snapshot_id).toBe(heads?.committed_snapshot_id);
        expect(await snapshotsOf(true)).toEqual([]);
      },
      { timeout: 20_000 },
    );
  }, 120_000);

  it("reprise : un commit déjà écrit (trailer Koklo-Ops) n'est pas recommité", async () => {
    const first = await bench.inner.apply(scene, create("F-004", "Reprise"));
    await bench.inner.finished(first.id, 60_000);
    // Le lot suivant est appliqué, puis son commit part de l'extérieur (crash entre le commit et la base).
    bench.spy.reset();
    const id = await bench.inner.insertBatch(scene, create("F-005", "Déjà commité"));
    const auth = await bench.spy.auth(scene.owner);
    const head = (await bench.spy.inner.listFiles({ auth, repo: scene.ref, ref: "cadrage" })).ref;
    await bench.spy.inner.writeCommit({
      auth,
      repo: scene.ref,
      branch: "cadrage",
      files: [{ path: "notes/ecrit.md", content: "déjà écrit\n" }],
      author: { name: "Koklo", email: "koklo-bot@users.noreply.invalid" },
      message: `spec: créé F-005\n\nKoklo-Ops: ${id}\n`,
      expectedHeadSha: head,
    });
    bench.spy.reset();
    await bench.inner.enqueueApply(scene, id);

    const row = await bench.inner.finished(id, 60_000);

    expect(row.status).toBe("committed");
    expect(row.commit_sha).toBe((await bench.inner.commits(scene))[0]?.sha);
    expect(bench.spy.callsOf("writeCommit")).toHaveLength(0);
  }, 120_000);
});

describe("webhook : la tête de travail ne recule jamais sous un lot appliqué", () => {
  beforeAll(async () => {
    await bench.start(
      {},
      {},
      { specCommit: { delaySeconds: 3600, retryLimit: 1, retryDelaySeconds: 1 } },
    );
  });

  it("SHA connu : la tête commitée est confirmée, la tête de travail reste sur le lot (critère 7)", async () => {
    const head = await bench.head(scene);
    await bench.push(scene, { after: head });
    const first = await bench.inner.apply(scene, create("F-001", "Appliqué"));
    expect(first.row.status).toBe("applied");
    const working = (await bench.inner.heads(scene))?.snapshot_id;

    await bench.push(scene, { after: head });

    const heads = await bench.inner.heads(scene);
    expect(heads?.snapshot_id).toBe(working);
    expect(heads?.committed_snapshot_id).not.toBe(working);
    expect(await workingTitles()).toContain("Appliqué");
  });

  it("SHA inconnu (commit étranger) : seule la tête commitée avance", async () => {
    await bench.push(scene, { after: await bench.head(scene) });
    const applied = await bench.inner.apply(scene, create("F-001", "Appliqué"));
    const working = (await bench.inner.heads(scene))?.snapshot_id;
    const foreign = await bench.commit(scene, {
      [featurePath("F-009", "etrangere")]: featureMd("F-009", "Étrangère"),
    });

    await bench.push(scene, { after: foreign });

    const heads = await bench.inner.heads(scene);
    expect(heads?.snapshot_id).toBe(working);
    const [committed] = await bench.query<{ commit_sha: string }>(
      "SELECT commit_sha FROM spec_snapshots WHERE id = $1",
      [heads?.committed_snapshot_id],
    );
    expect(committed?.commit_sha).toBe(foreign);
    expect((await bench.inner.batch(applied.id))?.status).toBe("applied");
  });

  it("la file spec-commit existe en key_strict_fifo", async () => {
    const queue = await bench.worker.boss.getQueue(SPEC_COMMIT_QUEUE);
    expect(queue?.policy).toBe("key_strict_fifo");
  });
});

describe("mesure après (rapport TK-143)", () => {
  beforeAll(async () => {
    await bench.start(
      {},
      {},
      { specCommit: { delaySeconds: 1, retryLimit: 1, retryDelaySeconds: 1 } },
    );
  });

  const durations = (message: string) =>
    bench.lines
      .filter((line) => line.includes(message))
      .map((line) => JSON.parse(line) as { msg?: string; durationMs?: number })
      .filter((entry) => entry.msg === message)
      .map((entry) => entry.durationMs);

  it("1 puis 100 opérations : le commit ne lit aucun fichier, un seul writeCommit, durées consignées", async () => {
    const warm = await bench.inner.apply(scene, create("F-001", "Chauffe"));
    await bench.inner.finished(warm.id, 60_000);
    const report: Record<string, unknown> = {};
    for (const count of [1, 100]) {
      bench.spy.reset();
      const operations = Array.from({ length: count }, (_, index) => ({
        kind: "feature.create",
        specId: `F-${String(100 + count * 3 + index).padStart(3, "0")}`,
        payload: createPayload(`Mesure ${count}-${index}`),
      }));
      const started = Date.now();
      const id = await bench.inner.insertBatch(scene, { operations });
      await bench.inner.enqueueApply(scene, id);
      await bench.inner.settled(id);
      const appliedMs = Date.now() - started;
      await bench.inner.finished(id, 60_000);
      const calls = bench.spy.calls.map((call) => call.method);
      expect(calls.filter((method) => method === "readFile")).toEqual([]);
      expect(calls.filter((method) => method === "writeCommit")).toHaveLength(1);
      report[`${count} op`] = { appliedMs, totalMs: Date.now() - started, calls };
    }
    console.info(
      "MESURE-APRES",
      JSON.stringify({
        report,
        apply: durations("spec-apply: lot réglé"),
        commit: durations("spec-commit: branche commitée"),
      }),
    );
  }, 120_000);
});
