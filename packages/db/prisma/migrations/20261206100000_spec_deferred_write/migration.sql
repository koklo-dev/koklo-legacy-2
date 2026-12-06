-- TK-143 lot A : écriture différée de la spec, partie base (additive, ADR 0024).
-- Contenu des fichiers lus à l'indexation (`spec_blobs`), arbre de la spec par instantané (`files`), instantané provisoire
-- d'un lot appliqué (`pending`, `batch_id`, `parent_snapshot_id`, `commit_sha` nullable), double tête de branche
-- (`spec_heads.committed_snapshot_id`) et état de lot `applied`. Aucune ligne existante n'est modifiée, sauf le
-- rétro-remplissage de la tête commitée (= la tête actuelle, tous les instantanés existants sont commités).

-- AlterEnum : `applied` n'est utilisé dans aucune contrainte comme littéral d'enum (comparaison en texte), la valeur ajoutée
-- reste inutilisable dans la transaction qui l'ajoute.
ALTER TYPE "write_batch_status" ADD VALUE 'applied';

-- AlterTable
ALTER TABLE "spec_snapshots" ADD COLUMN "files" JSONB,
ADD COLUMN "pending" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "batch_id" UUID,
ADD COLUMN "parent_snapshot_id" UUID,
ALTER COLUMN "commit_sha" DROP NOT NULL;

-- AlterTable
ALTER TABLE "spec_heads" ADD COLUMN "committed_snapshot_id" UUID;

-- CreateTable
CREATE TABLE "spec_blobs" (
    "organization_id" UUID NOT NULL,
    "repo_id" UUID NOT NULL,
    "sha" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spec_blobs_pkey" PRIMARY KEY ("repo_id","sha")
);

-- CreateIndex
CREATE INDEX "spec_blobs_organization_id_idx" ON "spec_blobs"("organization_id");

-- CreateIndex
CREATE INDEX "spec_snapshots_parent_snapshot_id_idx" ON "spec_snapshots"("parent_snapshot_id");

-- CreateIndex
CREATE INDEX "spec_heads_committed_snapshot_id_idx" ON "spec_heads"("committed_snapshot_id");

-- AddForeignKey
ALTER TABLE "spec_snapshots" ADD CONSTRAINT "spec_snapshots_parent_snapshot_id_fkey" FOREIGN KEY ("parent_snapshot_id") REFERENCES "spec_snapshots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spec_heads" ADD CONSTRAINT "spec_heads_organization_id_committed_snapshot_id_fkey" FOREIGN KEY ("organization_id", "committed_snapshot_id") REFERENCES "spec_snapshots"("organization_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spec_blobs" ADD CONSTRAINT "spec_blobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spec_blobs" ADD CONSTRAINT "spec_blobs_organization_id_repo_id_fkey" FOREIGN KEY ("organization_id", "repo_id") REFERENCES "project_repos"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cohérence : un instantané provisoire dit quel lot l'a produit, un instantané définitif porte son SHA de commit.
ALTER TABLE "spec_snapshots" ADD CONSTRAINT "spec_snapshots_pending_check" CHECK ("pending" = false OR "batch_id" IS NOT NULL);
ALTER TABLE "spec_snapshots" ADD CONSTRAINT "spec_snapshots_commit_sha_check" CHECK ("pending" OR "commit_sha" IS NOT NULL);

-- Un lot `applied` n'a ni SHA de commit (la CHECK `commit_sha IS NULL OR status = 'committed'` le garantit déjà) ni date de commit.
ALTER TABLE "spec_write_batches" ADD CONSTRAINT "spec_write_batches_applied_check" CHECK ("status"::text <> 'applied' OR "committed_at" IS NULL);

-- Rétro-remplissage : jusqu'ici la tête est toujours commitée.
UPDATE "spec_heads" SET "committed_snapshot_id" = "snapshot_id";

-- Un commit groupé (TK-143) porte plusieurs lots : un SHA n'appartient plus à un seul lot. L'unicité tombe, la recherche
-- du lot d'un commit (réconciliation) garde un index.
DROP INDEX "spec_write_batches_commit_sha_key";
CREATE INDEX "spec_write_batches_commit_sha_idx" ON "spec_write_batches"("repo_id", "commit_sha")
  WHERE "commit_sha" IS NOT NULL;
