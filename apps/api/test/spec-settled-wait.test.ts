import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { reviewApi } from "./helpers/reviews.ts";
import {
  auditCount,
  BRANCH,
  batch,
  batchApi,
  createOp,
  installSpecBench,
  specScene,
} from "./helpers/spec-batch.ts";

/**
 * TK-143 lot C (B892) : Valider, une version `idea-vN` et une revue client portent sur la tête COMMITÉE ; tant qu'un lot
 * du projet est `applied` (commit groupé à venir), la requête attend (sondage de la base) puis, au bout du délai, refuse
 * en 409 `write_in_progress` SANS rien écrire (ni revue, ni audit). Le commit est ici retardé d'une heure : le lot reste
 * `applied` pendant tout le test.
 */
const SETTLED_MS = 900;
const bench = installSpecBench(
  { beforeAll, afterAll, beforeEach },
  { commitDelaySeconds: 3600, settledWaitMs: SETTLED_MS },
);

async function appliedLot() {
  const b = bench();
  const s = await specScene(b);
  const res = await batchApi(b.app, s.world.actors.dev).submit(
    s.projectId,
    batch([createOp("En attente de commit")], { branch: BRANCH }),
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.status).toBe("applied");
  return { b, s, batchId: res.body.id as string };
}

describe("attente des lots appliqués (B892)", () => {
  it("submit rend le lot dès qu'il est applied, sans SHA ni date de commit (non terminal)", async () => {
    const { b, s, batchId } = await appliedLot();

    const got = await batchApi(b.app, s.world.actors.dev).get(s.projectId, batchId);

    expect(got.body).toMatchObject({ status: "applied", commitSha: null, committedAt: null });
  });

  it("une revue (Valider) attend puis refuse : 409 write_in_progress, aucune revue, aucun audit", async () => {
    const { b, s } = await appliedLot();
    const audits = await auditCount(b.database, s.world.organizationId, "review.approve");
    const started = Date.now();

    const res = await reviewApi(b.app, s.world.actors.owner).submit(s.projectId, "0".repeat(40));

    expect(Date.now() - started).toBeGreaterThanOrEqual(SETTLED_MS - 100);
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body).toMatchObject({ code: "CONFLICT", data: { reason: "write_in_progress" } });
    const reviews = await b.database.query("SELECT 1 FROM reviews WHERE project_id = $1", [
      s.projectId,
    ]);
    expect(reviews).toHaveLength(0);
    expect(await auditCount(b.database, s.world.organizationId, "review.approve")).toBe(audits);
  });

  it("le lot commité pendant l'attente libère la requête (plus aucun lot ouvert)", async () => {
    const { b, s, batchId } = await appliedLot();
    setTimeout(() => {
      void b.database.query(
        "UPDATE spec_write_batches SET status = 'failed', error_code = 'INTERNAL' WHERE id = $1",
        [batchId],
      );
    }, 300);

    const res = await reviewApi(b.app, s.world.actors.owner).submit(s.projectId, "0".repeat(40));

    expect(res.body).not.toMatchObject({ data: { reason: "write_in_progress" } });
  });
});
