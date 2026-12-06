-- Retour exact à 20261127200000_project_incident_contacts : les lots `applied` redeviennent `queued` (le worker d'avant les
-- rejoue), les instantanés provisoires disparaissent avec leurs entités (cascade), les colonnes et la table ajoutées sont
-- supprimées, puis l'enum est recréé sans `applied` (un enum ne perd pas de valeur autrement).
UPDATE "public"."spec_write_batches" SET "status" = 'queued' WHERE "status"::text = 'applied';

-- Les têtes qui pointaient un instantané provisoire reviennent sur le commité.
UPDATE "public"."spec_heads" h SET "snapshot_id" = h."committed_snapshot_id"
 FROM "public"."spec_snapshots" s
 WHERE s."id" = h."snapshot_id" AND s."pending" AND h."committed_snapshot_id" IS NOT NULL;
DELETE FROM "public"."spec_heads" h USING "public"."spec_snapshots" s WHERE s."id" = h."snapshot_id" AND s."pending";
UPDATE "public"."spec_heads" SET "committed_snapshot_id" = NULL;
DELETE FROM "public"."spec_snapshots" WHERE "pending" OR "commit_sha" IS NULL;

-- Avant TK-143 un SHA n'appartenait qu'à un seul lot : parmi les lots d'un même commit groupé, le plus ancien garde le SHA,
-- les autres sont réglés `failed` / `INTERNAL` sans SHA (l'état de leurs opérations reste dans le dépôt, dans ce commit).
UPDATE "public"."spec_write_batches" b SET "status" = 'failed', "error_code" = 'INTERNAL', "commit_sha" = NULL, "committed_at" = NULL
 WHERE b."commit_sha" IS NOT NULL AND EXISTS (
   SELECT 1 FROM "public"."spec_write_batches" o
    WHERE o."repo_id" = b."repo_id" AND o."commit_sha" = b."commit_sha"
      AND (o."enqueued_at", o."id") < (b."enqueued_at", b."id")
 );
DROP INDEX "public"."spec_write_batches_commit_sha_idx";
CREATE UNIQUE INDEX "spec_write_batches_commit_sha_key" ON "public"."spec_write_batches"("repo_id", "commit_sha")
  WHERE "commit_sha" IS NOT NULL;

ALTER TABLE "public"."spec_write_batches" DROP CONSTRAINT "spec_write_batches_applied_check";
ALTER TABLE "public"."spec_snapshots" DROP CONSTRAINT "spec_snapshots_commit_sha_check", DROP CONSTRAINT "spec_snapshots_pending_check";

DROP TABLE "public"."spec_blobs";
ALTER TABLE "public"."spec_heads" DROP CONSTRAINT "spec_heads_organization_id_committed_snapshot_id_fkey";
DROP INDEX "public"."spec_heads_committed_snapshot_id_idx";
ALTER TABLE "public"."spec_heads" DROP COLUMN "committed_snapshot_id";

ALTER TABLE "public"."spec_snapshots" DROP CONSTRAINT "spec_snapshots_parent_snapshot_id_fkey";
DROP INDEX "public"."spec_snapshots_parent_snapshot_id_idx";
ALTER TABLE "public"."spec_snapshots" DROP COLUMN "files", DROP COLUMN "pending", DROP COLUMN "batch_id",
  DROP COLUMN "parent_snapshot_id", ALTER COLUMN "commit_sha" SET NOT NULL;

-- L'enum dépend de l'index partiel de reprise et de trois CHECK de `spec_write_batches` : ils sont posés à nouveau après le changement de type.
DROP INDEX "public"."spec_write_batches_pending_idx";
ALTER TABLE "public"."spec_write_batches" DROP CONSTRAINT "spec_write_batches_committed_check",
  DROP CONSTRAINT "spec_write_batches_error_code_check", DROP CONSTRAINT "spec_write_batches_commit_sha_status_check";
ALTER TYPE "public"."write_batch_status" RENAME TO "write_batch_status_old";
CREATE TYPE "public"."write_batch_status" AS ENUM ('queued', 'committing', 'committed', 'failed', 'conflict');
ALTER TABLE "public"."spec_write_batches" ALTER COLUMN "status" TYPE "public"."write_batch_status" USING "status"::text::"public"."write_batch_status";
DROP TYPE "public"."write_batch_status_old";
ALTER TABLE "public"."spec_write_batches" ADD CONSTRAINT "spec_write_batches_committed_check" CHECK (
  "status" <> 'committed' OR ("commit_sha" IS NOT NULL AND "committed_at" IS NOT NULL)
);
ALTER TABLE "public"."spec_write_batches" ADD CONSTRAINT "spec_write_batches_error_code_check" CHECK (
  "status" NOT IN ('failed', 'conflict') OR "error_code" IS NOT NULL
);
ALTER TABLE "public"."spec_write_batches" ADD CONSTRAINT "spec_write_batches_commit_sha_status_check" CHECK (
  "commit_sha" IS NULL OR "status" = 'committed'
);
CREATE INDEX "spec_write_batches_pending_idx" ON "public"."spec_write_batches"("repo_id", "branch", "enqueued_at")
  WHERE "status" IN ('queued', 'committing');
