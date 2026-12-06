import { randomUUID } from "node:crypto";
import type { TestDatabase } from "../../src/testing/test-database.ts";
import {
  insertMember,
  type NotificationScope,
  notificationScope,
} from "./notifications-fixtures.ts";
import { insertUser } from "./oauth-fixtures.ts";

/** Table ajoutée par TK-55a : liaison d'un membre `client` à un projet (cloisonnement par projet). */
export const PROJECT_CLIENT_TABLES = ["project_client_access"] as const;
export const PROJECT_CLIENT_MODELS = ["ProjectClientAccess"] as const;

/** Table ajoutée par TK-88 : dernier projet ouvert par membre (carte projet de la coquille). */
export const PROJECT_VISIT_TABLES = ["project_visits"] as const;
/** TK-93 : création du dépôt de spec par le worker (une ligne par tentative) et colonne `projects.eu_only`. */
export const PROJECT_CREATION_TABLES = ["project_creations"] as const;
/** TK-99a : lancements d'agent, propositions et journal des décisions (migration `*_agent_proposals`). */
export const AGENT_PROPOSAL_TABLES = [
  "agent_launches",
  "agent_proposals",
  "agent_proposal_decisions",
] as const;
/** TK-100 : forçage de l'ouverture d'un livrable (migration `*_deliverable_overrides`). */
export const DELIVERABLE_OVERRIDE_TABLES = ["deliverable_overrides"] as const;

/** TK-117 : contact en cas d'incident d'un projet (migration `*_project_incident_contacts`). */
export const INCIDENT_CONTACT_TABLES = ["project_incident_contacts"] as const;
/** TK-143 : contenu des fichiers indexés (migration `*_spec_deferred_write`). */
export const SPEC_DEFERRED_WRITE_TABLES = ["spec_blobs"] as const;
/** TK-143 : index ajoutés aux tables existantes par `*_spec_deferred_write`. */
export const SPEC_DEFERRED_WRITE_INDEXES = [
  "spec_snapshots_parent_snapshot_id_idx",
  "spec_heads_committed_snapshot_id_idx",
  // B900 : un commit groupé porte plusieurs lots, l'unicité (repo_id, commit_sha) devient un index simple.
  "spec_write_batches_commit_sha_idx",
] as const;
export const INCIDENT_CONTACT_MODELS = ["ProjectIncidentContact"] as const;

/** TK-100 lot B : index d'entités générique et hachage du contenu validé (migration `*_spec_entities_review_versions`). */
export const SPEC_ENTITY_TABLES = ["spec_entities", "review_versions"] as const;
/** TK-97 : projets proposés à une invitation, préférences d'e-mail. */
export const SETTINGS_TABLES = ["invitation_projects", "notification_preferences"] as const;

export const PROJECT_CLIENT_SUFFIX = "_project_client_access";
export const PROJECT_CLIENT_MIGRATION = "20261102090000_project_client_access";

/** Colonnes exactes (`udt_name/is_nullable`) : aucune JSON, aucun texte libre. */
export const PROJECT_CLIENT_COLUMNS = {
  created_at: "timestamptz/NO",
  created_by_user_id: "uuid/YES",
  id: "uuid/NO",
  organization_id: "uuid/NO",
  project_id: "uuid/NO",
  updated_at: "timestamptz/NO",
  user_id: "uuid/NO",
} as const;

/** Une organisation, un projet et un utilisateur membre (le « client » lié). */
export type ProjectClientScope = NotificationScope;

export const projectClientScope = (db: TestDatabase, label: string): Promise<ProjectClientScope> =>
  notificationScope(db, label);

/** Second projet de la même organisation. */
export async function secondProject(
  db: Pick<TestDatabase, "query">,
  scope: ProjectClientScope,
  label = "second",
): Promise<string> {
  const id = randomUUID();
  await db.query(
    "INSERT INTO projects (id, organization_id, name, created_at, updated_at) VALUES ($1, $2, $3, now(), now())",
    [id, scope.organizationId, `project-${label}`],
  );
  return id;
}

/** Un second utilisateur membre de la même organisation. */
export async function secondClient(
  db: TestDatabase,
  scope: ProjectClientScope,
  label = "second-client",
): Promise<string> {
  const userId = await insertUser(db, label);
  await insertMember(db, scope.organizationId, userId);
  return userId;
}

export interface ProjectClientOverrides {
  id?: string;
  organizationId?: string;
  projectId?: string;
  userId?: string;
  createdByUserId?: string | null;
}

/** Insère un lien valide ; chaque colonne est fournie explicitement. */
export async function insertProjectClient(
  db: Pick<TestDatabase, "query">,
  scope: ProjectClientScope,
  o: ProjectClientOverrides = {},
): Promise<string> {
  const id = o.id ?? randomUUID();
  await db.query(
    `INSERT INTO project_client_access (id, organization_id, project_id, user_id, created_by_user_id,
       created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, now(), now())`,
    [
      id,
      o.organizationId ?? scope.organizationId,
      o.projectId ?? scope.projectId,
      o.userId ?? scope.userId,
      o.createdByUserId === undefined ? null : o.createdByUserId,
    ],
  );
  return id;
}
