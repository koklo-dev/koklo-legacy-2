import { randomUUID } from "node:crypto";
import { provisionalRevision } from "@koklo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clientSpaceApi, createSpaceScene, type SpaceScene } from "./helpers/client-space.ts";
import { installBench } from "./helpers/repo-scene.ts";
import { type FeatureSeed, seedIndex, specReadApi } from "./helpers/spec-read.ts";

/**
 * TK-143 lot C (B889, critère 4) : la tête de TRAVAIL (dernier lot appliqué, provisoire) est lue par l'équipe ; le client ne
 * lit que la tête COMMITÉE. L'état est posé en SQL comme le laisse `spec-apply` : un instantané commité, un instantané
 * provisoire au-dessus, `spec_heads.snapshot_id` sur le provisoire et `committed_snapshot_id` sur le commité.
 */
const bench = installBench({ beforeAll, afterAll, beforeEach });
let scene: SpaceScene;
beforeEach(async () => {
  scene = await createSpaceScene(bench());
});

const feature = (n: number): FeatureSeed => ({
  id: `F-${String(n).padStart(3, "0")}`,
  titre: `Feature ${n}`,
  priorite: "must",
  criteres: [{ titre: "Un critère" }],
});

/** Commité : F-001 ; provisoire : F-001 et F-002 (le lot appliqué a créé F-002). */
async function pendingScene() {
  const committed = await seedIndex(bench(), scene.p1, [feature(1)], { commit: true });
  const batchId = randomUUID();
  const pending = await seedIndex(bench(), scene.p1, [feature(1), feature(2)], {
    commit: true,
    noHead: true,
  });
  const database = bench().database;
  await database.query(
    "UPDATE spec_snapshots SET commit_sha = NULL, pending = true, batch_id = $2, parent_snapshot_id = $3 WHERE id = $1",
    [pending.snapshotId, batchId, committed.snapshotId],
  );
  await database.query(
    "UPDATE spec_heads SET snapshot_id = $2, committed_snapshot_id = $3 WHERE repo_id = $1",
    [scene.p1.repoId, pending.snapshotId, committed.snapshotId],
  );
  return { committed, revision: provisionalRevision(batchId) };
}

describe("tête de travail (équipe) et tête commitée (client)", () => {
  it("spec.head : la tête de travail est provisoire (révision = empreinte du lot) et rend la tête commitée", async () => {
    const { committed, revision } = await pendingScene();

    const res = await specReadApi(bench().app, scene.p1.world.actors.dev).head(scene.p1.projectId);

    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      commitSha: revision,
      pending: true,
      committedSha: committed.sha,
      counts: { features: 2 },
    });
  });

  it("l'équipe lit le lot appliqué, le client ne voit que la tête commitée (critère 4)", async () => {
    await pendingScene();

    const team = await specReadApi(bench().app, scene.p1.world.actors.dev).head(scene.p1.projectId);
    const client = await clientSpaceApi(bench().app, scene.c1).features(scene.p1.projectId);

    expect((team.body as { counts: { features: number } }).counts.features).toBe(2);
    expect(client.status, JSON.stringify(client.body)).toBe(200);
    expect((client.body as { items: { id: string }[] }).items.map((item) => item.id)).toEqual([
      "F-001",
    ]);
  });

  it("une révision provisoire se résout pour l'équipe (empreinte du lot), jamais pour le client", async () => {
    const { revision } = await pendingScene();

    const team = await specReadApi(bench().app, scene.p1.world.actors.dev).head(
      scene.p1.projectId,
      `?commitSha=${revision}`,
    );

    expect(team.status, JSON.stringify(team.body)).toBe(200);
    expect(team.body).toMatchObject({ commitSha: revision, pending: true });
  });

  it("sans lot appliqué : pending faux, committedSha = commitSha", async () => {
    const committed = await seedIndex(bench(), scene.p1, [feature(1)], { commit: true });

    const res = await specReadApi(bench().app, scene.p1.world.actors.dev).head(scene.p1.projectId);

    expect(res.body).toMatchObject({
      commitSha: committed.sha,
      pending: false,
      committedSha: committed.sha,
    });
  });
});
