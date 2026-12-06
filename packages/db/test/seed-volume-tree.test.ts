import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_VOLUME_IDS, seedLarge } from "../src/seed-volume.ts";
import { runPrismaOrThrow } from "../src/testing/prisma-cli.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing/test-database.ts";

/** TK-143 lot A : `seed:large` écrit l'arbre de l'instantané indexé et la tête commitée (même jeu que l'index d'entités). */
let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
  runPrismaOrThrow(["migrate", "deploy"], db.url);
}, 180_000);
afterAll(async () => {
  await db?.dispose();
}, 60_000);

describe("seed:large : arbre indexé", () => {
  it("l'instantané porte un arbre {chemin: sha} couvrant ses fichiers indexés, la tête commitée est la tête", async () => {
    await seedLarge(db.url);
    const [row] = await db.query<{
      files: Record<string, string> | null;
      committed: string;
      snapshot: string;
    }>(
      `SELECT s.files, h.committed_snapshot_id AS committed, h.snapshot_id AS snapshot
       FROM spec_heads h JOIN spec_snapshots s ON s.id = h.snapshot_id
       JOIN project_repos r ON r.id = h.repo_id WHERE r.project_id = $1`,
      [SEED_VOLUME_IDS.large.project],
    );
    expect(row?.committed).toBe(row?.snapshot);
    const files = row?.files ?? {};
    expect(Object.keys(files).length).toBeGreaterThan(1000);
    for (const sha of Object.values(files)) expect(sha).toMatch(/^[0-9a-f]{40}$/);
    const missing = await db.query(
      `SELECT f.file_path FROM spec_features f JOIN spec_snapshots s ON s.id = f.snapshot_id
       JOIN project_repos r ON r.id = s.repo_id WHERE r.project_id = $1 AND NOT (s.files ? f.file_path)`,
      [SEED_VOLUME_IDS.large.project],
    );
    expect(missing).toHaveLength(0);
  }, 180_000);

  it("rejouer le jeu ne change pas l'arbre (idempotent)", async () => {
    const read = () =>
      db.query<{ files: unknown }>(
        `SELECT s.files FROM spec_snapshots s JOIN project_repos r ON r.id = s.repo_id WHERE r.project_id = $1`,
        [SEED_VOLUME_IDS.large.project],
      );
    const before = await read();
    await seedLarge(db.url);
    expect(await read()).toEqual(before);
  }, 180_000);
});
