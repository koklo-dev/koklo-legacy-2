import { withOrganization } from "@koklo/db";
import type { GitAuth, GitInstallation, GitProvider, GitUserCredentials } from "@koklo/domain";
import type { CreationAuth, ProviderStep } from "@koklo/github";
import { Inject, Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.module.ts";
import { mapProviderError } from "./provider-errors.ts";
import type { InstallationRecord } from "./repo.repository.ts";
import { USER_CREDENTIALS, type UserCredentialsStore } from "./tokens.ts";

export const gitInstallationOf = (installation: InstallationRecord): GitInstallation => ({
  id: installation.externalId,
  owner: { kind: installation.ownerKind, login: installation.ownerLogin },
});

/** Un échec de l'étape donnée devient l'erreur typée du contrat, sans rien dire du fournisseur. */
export async function step<T>(name: ProviderStep, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw mapProviderError(error, name);
  }
}

/** Authentification auprès du fournisseur pour une installation ; aucun jeton n'est conservé ici. */
@Injectable()
export class GitAccess {
  constructor(
    @Inject(USER_CREDENTIALS) private readonly credentials: UserCredentialsStore,
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

  /**
   * Contenu d'un fichier de la spec indexé en base (`spec_blobs`, TK-143), adressé par son sha de blob ; `undefined` s'il n'est
   * pas stocké. Lecture sous l'organisation de l'index : la source vient d'une lecture déjà autorisée sous `ProjectScope`.
   */
  async committedBlob(
    organizationId: string,
    repoId: string,
    sha: string,
  ): Promise<string | undefined> {
    const blob = await withOrganization(organizationId, () =>
      this.database.client.specBlob.findUnique({
        where: { repoId_sha: { repoId, sha } },
        select: { content: true },
      }),
    );
    return blob?.content;
  }

  /** Jeton d'installation seul : lecture d'un dépôt, commit, branche. */
  installationAuth(provider: GitProvider, installation: InstallationRecord): Promise<GitAuth> {
    return step("authenticate", () =>
      provider.authenticate({ installation: gitInstallationOf(installation) }),
    );
  }

  /**
   * Pour `createRepo` sur un compte personnel : le jeton utilisateur de l'appelant s'il en a un
   * (rafraîchi par le fournisseur, puis re-enregistré s'il a changé) ; sans lui, le port lève
   * `UserTokenRequiredError`. Le magasin est multi-tenant : ses accès s'exécutent sous
   * l'organisation de l'appelant. Le jeton utilisateur ne sert qu'à cette opération : commit et
   * branche repartent d'un jeton d'installation.
   */
  async creationAuth(
    provider: GitProvider,
    actor: { organizationId: string; userId: string },
    installation: InstallationRecord,
  ): Promise<CreationAuth> {
    const { organizationId, userId } = actor;
    const stored =
      installation.ownerKind === "user"
        ? await withOrganization(organizationId, () =>
            this.credentials.find(userId, installation.id),
          )
        : undefined;
    if (stored === undefined) {
      const auth = await this.installationAuth(provider, installation);
      return { create: auth, write: auth };
    }
    const create = await step("authenticate", () =>
      provider.authenticate({ installation: gitInstallationOf(installation), user: stored }),
    );
    await withOrganization(organizationId, () =>
      this.saveIfRenewed(userId, installation, stored, create),
    );
    return { create, write: await this.installationAuth(provider, installation) };
  }

  private async saveIfRenewed(
    userId: string,
    installation: InstallationRecord,
    stored: GitUserCredentials,
    auth: GitAuth,
  ): Promise<void> {
    if (auth.kind !== "user" || auth.token === stored.token) return;
    const { kind: _kind, ...renewed } = auth;
    await this.credentials.save(userId, installation.id, renewed);
  }
}
