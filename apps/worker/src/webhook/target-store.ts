import { type PrismaClient, type TenantClient, withOrganization } from "@koklo/db";
import { headUpdate } from "./index-writer.ts";
import type { Target } from "./types.ts";

/** Installation telle que lue en base (colonnes utiles seulement). */
export type InstallationRow = Target["installation"];

export type Resolution =
  | { readonly kind: "unknown-installation" }
  | { readonly kind: "unknown-repo" }
  | { readonly kind: "found"; readonly target: Target };

/**
 * Résolution installation -> dépôt -> organisation. Les identifiants externes viennent d'une charge
 * signée mais c'est la base qui décide : un dépôt rattaché à une AUTRE installation est inconnu.
 * Lectures par le client brut (l'organisation n'est connue qu'à l'issue de la lecture).
 */
export class TargetStore {
  private readonly raw: PrismaClient;
  private readonly client: TenantClient;
  constructor(raw: PrismaClient, client: TenantClient) {
    this.raw = raw;
    this.client = client;
  }

  async installation(externalId: string): Promise<InstallationRow | null> {
    return this.raw.providerInstallation.findUnique({
      where: { provider_externalId: { provider: "github", externalId } },
      select: {
        id: true,
        organizationId: true,
        externalId: true,
        status: true,
        ownerKind: true,
        ownerLogin: true,
      },
    });
  }

  async resolve(installationId: string, repositoryId: string): Promise<Resolution> {
    const installation = await this.installation(installationId);
    if (!installation) return { kind: "unknown-installation" };
    const repo = await this.raw.projectRepo.findUnique({
      where: {
        installationId_externalId: { installationId: installation.id, externalId: repositoryId },
      },
    });
    if (!repo) return { kind: "unknown-repo" };
    return {
      kind: "found",
      target: {
        installation,
        repo: {
          id: repo.id,
          projectId: repo.projectId,
          name: repo.name,
          ownerLogin: repo.ownerLogin,
          role: repo.role,
          specPath: repo.specPath,
        },
      },
    };
  }

  /** Le snapshot du commit, s'il existe (`ready`, `building` ou `failed`). */
  async snapshotOf(
    repoId: string,
    commitSha: string,
  ): Promise<{
    id: string;
    status: "building" | "ready" | "failed";
    /** Les entités génériques (`spec_entities`) du snapshot sont écrites (TK-100) ; faux = à réindexer. */
    entitiesIndexed: boolean;
    /** L'arbre (`files`) du snapshot est écrit (TK-143) ; faux = ancien snapshot, à compléter une fois. */
    treeIndexed: boolean;
  } | null> {
    const row = await this.raw.specSnapshot.findFirst({
      where: { repoId, commitSha },
      select: { id: true, status: true, entitiesIndexedAt: true, files: true },
    });
    return (
      row && {
        id: row.id,
        status: row.status,
        entitiesIndexed: row.entitiesIndexedAt !== null,
        treeIndexed: row.files !== null,
      }
    );
  }

  /** Pointe la branche vers un snapshot déjà indexé (rafale, rejeu, force-push en arrière) ; la tête de travail ne recule pas sous des lots appliqués. */
  async moveHead(target: Target, branch: string, snapshotId: string): Promise<void> {
    const { organizationId } = target.installation;
    const repoId = target.repo.id;
    await withOrganization(organizationId, () =>
      this.client.$transaction(async (tx) => {
        await tx.specHead.upsert({
          where: { repoId_branch: { repoId, branch } },
          create: { organizationId, repoId, branch, snapshotId, committedSnapshotId: snapshotId },
          update: await headUpdate(tx, { repoId, branch }, snapshotId),
        });
      }),
    );
  }

  /** Retire le pointeur d'une branche supprimée ; les snapshots restent adressables par commit. */
  async deleteHead(target: Target, branch: string): Promise<void> {
    await withOrganization(target.installation.organizationId, () =>
      this.client.specHead.deleteMany({ where: { repoId: target.repo.id, branch } }),
    );
  }
}
