import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as dbPackage from "../src/index.ts";
import {
  expectedTables,
  listMigrationDirs,
  migrationsDir,
  runPrisma,
  runPrismaOrThrow,
  schemaPath,
} from "../src/testing/prisma-cli.ts";
import { createTestDatabase, type TestDatabase } from "../src/testing/test-database.ts";
import { reviewScope } from "./support/reviews-fixtures.ts";
import { insertHead, insertSnapshot } from "./support/spec-fixtures.ts";
import { sqlState } from "./support/ticket-fixtures.ts";

/**
 * TK-143 lot A : migration `*_spec_deferred_write` (additive) : table `spec_blobs`, arbre et instantané provisoire sur
 * `spec_snapshots` (`files`, `pending`, `batch_id`, `parent_snapshot_id`, `commit_sha` nullable), double tête
 * (`spec_heads.committed_snapshot_id`), état de lot `applied`. `down.sql` rejouable, `migrate diff` vide.
 */
const SUFFIX = "_spec_deferred_write";
const dirs = () => listMigrationDirs();
const migration = () => dirs().find((dir) => dir.endsWith(SUFFIX)) as string;
const file = (name: "migration.sql" | "down.sql") => join(migrationsDir, migration(), name);
const code = (name: "migration.sql" | "down.sql") =>
  readFileSync(file(name), "utf8").replace(/--.*$/gm, "");
const SHA = "c".repeat(40);

describe("TK-143 migration écriture différée : dossier et contenu", () => {
  it("existe après 20261127200000_project_incident_contacts, avec un down.sql non vide", () => {
    expect(migration(), "dossier de migration *_spec_deferred_write").toBeDefined();
    const previous = dirs().find((dir) => dir.endsWith("_project_incident_contacts")) as string;
    expect(migration() > previous).toBe(true);
    expect(code("down.sql").trim().length).toBeGreaterThan(0);
  });

  it("migration.sql : une table, aucune donnée perdue, aucune valeur d'enum utilisée comme littéral typé", () => {
    const up = code("migration.sql");
    expect(up.match(/CREATE\s+TABLE/gi)).toHaveLength(1);
    expect(up).toContain(`ALTER TYPE "write_batch_status" ADD VALUE 'applied'`);
    expect(up).not.toMatch(/DROP\s+(?:TABLE|COLUMN|TYPE)/i);
    expect(up).not.toMatch(/'applied'::write_batch_status/);
  });

  it("expectedTables contient spec_blobs (65 au total) ; c'est un modèle d'organisation", () => {
    expect(expectedTables).toContain("spec_blobs");
    expect(expectedTables).toHaveLength(65);
    expect(dbPackage.TENANT_MODELS).toContain("SpecBlob");
  });
});

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
afterAll(async () => {
  await db?.dispose();
}, 60_000);

const batch = (
  scope: { organizationId: string; projectId: string; repoId: string },
  status: string,
  extra: { sha?: string | null; committedAt?: boolean } = {},
) =>
  db.query(
    `INSERT INTO spec_write_batches (id, organization_id, project_id, repo_id, branch, idempotency_key, status,
       commit_sha, committed_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'cadrage', $5, $6::write_batch_status, $7, ${extra.committedAt ? "now()" : "NULL"}, now(), now())
     RETURNING id`,
    [
      randomUUID(),
      scope.organizationId,
      scope.projectId,
      scope.repoId,
      randomUUID(),
      status,
      extra.sha ?? null,
    ],
  );

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas d'une même fonction, un test par comportement
describe("TK-143 migration écriture différée : up, down, up", () => {
  it("deploy : table, colonnes, contraintes et état applied", async () => {
    runPrismaOrThrow(["migrate", "deploy"], db.url);
    const columns = await db.query<{ name: string }>(
      `SELECT table_name || '.' || column_name || ' ' || udt_name || ' null=' || is_nullable AS name
       FROM information_schema.columns WHERE table_schema = 'public'
       AND (table_name = 'spec_blobs' OR (table_name = 'spec_snapshots' AND column_name IN
         ('files', 'pending', 'batch_id', 'parent_snapshot_id', 'commit_sha'))
         OR (table_name = 'spec_heads' AND column_name = 'committed_snapshot_id'))`,
    );
    const names = columns.map((row) => row.name);
    expect(names).toContain("spec_snapshots.files jsonb null=YES");
    expect(names).toContain("spec_snapshots.pending bool null=NO");
    expect(names).toContain("spec_snapshots.batch_id uuid null=YES");
    expect(names).toContain("spec_snapshots.parent_snapshot_id uuid null=YES");
    expect(names).toContain("spec_snapshots.commit_sha text null=YES");
    expect(names).toContain("spec_heads.committed_snapshot_id uuid null=YES");
    expect(names).toContain("spec_blobs.sha text null=NO");
    expect(names).toContain("spec_blobs.content text null=NO");
    const [enumRow] = await db.query<{ labels: string }>(
      `SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'write_batch_status'`,
    );
    expect(enumRow?.labels).toBe("queued,committing,committed,failed,conflict,applied");
  }, 180_000);

  it("contraintes : provisoire => lot ; définitif => SHA ; applied sans SHA ni date ; plusieurs SHA nuls permis", async () => {
    const scope = await reviewScope(db, "deferred");
    const snapshot = (pending: boolean, commitSha: string | null, batchId: string | null) =>
      db.query(
        `INSERT INTO spec_snapshots (id, organization_id, repo_id, commit_sha, status, pending, batch_id, indexed_at, created_at, updated_at)
         VALUES ($1, $2, $3, $4, 'ready', $5, $6, now(), now(), now())`,
        [randomUUID(), scope.organizationId, scope.repoId, commitSha, pending, batchId],
      );
    const batchId = randomUUID();
    expect(await sqlState(() => snapshot(true, null, batchId))).toBeUndefined();
    expect(await sqlState(() => snapshot(true, null, randomUUID()))).toBeUndefined();
    expect(await sqlState(() => snapshot(true, null, null))).toBe("23514");
    expect(await sqlState(() => snapshot(false, null, null))).toBe("23514");
    expect(await sqlState(() => snapshot(false, SHA, null))).toBeUndefined();
    expect(await sqlState(() => snapshot(false, SHA, null))).toBe("23505");
    expect(await sqlState(() => batch(scope, "applied"))).toBeUndefined();
    expect(await sqlState(() => batch(scope, "applied", { sha: SHA }))).toBe("23514");
    expect(await sqlState(() => batch(scope, "applied", { committedAt: true }))).toBe("23514");
    expect(
      await sqlState(() => batch(scope, "committed", { sha: SHA, committedAt: true })),
    ).toBeUndefined();
  }, 120_000);

  it("spec_blobs : clé (dépôt, sha), un même contenu par dépôt, un seul dépôt de l'organisation", async () => {
    const scope = await reviewScope(db, "blobs");
    const other = await reviewScope(db, "blobs-other");
    const blob = (organizationId: string, repoId: string, sha: string) =>
      db.query(
        "INSERT INTO spec_blobs (organization_id, repo_id, sha, content) VALUES ($1, $2, $3, 'x')",
        [organizationId, repoId, sha],
      );
    expect(await sqlState(() => blob(scope.organizationId, scope.repoId, SHA))).toBeUndefined();
    expect(await sqlState(() => blob(scope.organizationId, scope.repoId, SHA))).toBe("23505");
    expect(await sqlState(() => blob(other.organizationId, scope.repoId, "d".repeat(40)))).toBe(
      "23503",
    );
  }, 120_000);

  it("down.sql : les lots applied redeviennent queued, les provisoires disparaissent, le reste est conservé", async () => {
    const scope = await reviewScope(db, "down");
    const kept = await insertSnapshot(db, scope, scope.repoId, SHA);
    await insertHead(db, scope, scope.repoId, kept, "cadrage");
    await db.query("UPDATE spec_heads SET committed_snapshot_id = snapshot_id WHERE repo_id = $1", [
      scope.repoId,
    ]);
    await batch(scope, "applied");
    // Un commit groupé porte plusieurs lots (l'unicité du SHA par dépôt tombe) ; down.sql garde le plus ancien.
    const grouped = "d".repeat(40);
    for (let lot = 0; lot < 2; lot++) {
      expect(
        await sqlState(() => batch(scope, "committed", { sha: grouped, committedAt: true })),
      ).toBeUndefined();
    }
    await db.query(
      `INSERT INTO spec_snapshots (id, organization_id, repo_id, commit_sha, status, pending, batch_id, indexed_at, created_at, updated_at)
       VALUES ($1, $2, $3, NULL, 'ready', true, $4, now(), now(), now())`,
      [randomUUID(), scope.organizationId, scope.repoId, randomUUID()],
    );

    runPrismaOrThrow(["db", "execute", "--file", file("down.sql")], db.url);

    const sharing = await db.query<{ status: string; commit_sha: string | null }>(
      `SELECT status::text, commit_sha FROM spec_write_batches WHERE repo_id = $1 AND status::text <> 'queued'
       ORDER BY enqueued_at, id`,
      [scope.repoId],
    );
    expect(sharing).toEqual([
      { status: "committed", commit_sha: grouped },
      { status: "failed", commit_sha: null },
    ]);
    const unique = await db.query(
      "SELECT 1 FROM pg_indexes WHERE indexname = 'spec_write_batches_commit_sha_key' AND indexdef LIKE 'CREATE UNIQUE%'",
    );
    expect(unique).toHaveLength(1);

    const statuses = await db.query<{ status: string }>(
      "SELECT status::text FROM spec_write_batches WHERE repo_id = $1",
      [scope.repoId],
    );
    expect(statuses.map((row) => row.status).sort()).toEqual(["committed", "failed", "queued"]);
    const snapshots = await db.query<{ id: string }>(
      "SELECT id FROM spec_snapshots WHERE repo_id = $1",
      [scope.repoId],
    );
    expect(snapshots.map((row) => row.id)).toEqual([kept]);
    const [labels] = await db.query<{ labels: string }>(
      `SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels FROM pg_enum e
       JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'write_batch_status'`,
    );
    expect(labels?.labels).toBe("queued,committing,committed,failed,conflict");
    const gone = await db.query(
      "SELECT 1 FROM information_schema.tables WHERE table_name = 'spec_blobs'",
    );
    expect(gone).toHaveLength(0);
  }, 120_000);

  it("up de nouveau : la tête commitée est rétro-remplie, les instantanés anciens n'ont pas d'arbre", async () => {
    runPrismaOrThrow(["db", "execute", "--file", file("migration.sql")], db.url);
    const rows = await db.query<{
      committed: string | null;
      snapshot: string;
      files: unknown;
      pending: boolean;
    }>(
      `SELECT h.committed_snapshot_id AS committed, h.snapshot_id AS snapshot, s.files, s.pending
       FROM spec_heads h JOIN spec_snapshots s ON s.id = h.snapshot_id WHERE h.branch = 'cadrage'`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.committed).toBe(row.snapshot);
      expect(row.files).toBeNull();
      expect(row.pending).toBe(false);
    }
  }, 120_000);

  it("migrate diff entre la base et schema.prisma est vide (code 0)", () => {
    const diff = ["migrate", "diff", "--from-config-datasource", "--to-schema", schemaPath];
    const { status, output } = runPrisma([...diff, "--exit-code"], db.url);
    expect(status, output).toBe(0);
  }, 120_000);
});
