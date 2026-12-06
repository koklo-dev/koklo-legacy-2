import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const migrationsDir = join(packageRoot, "prisma", "migrations");
export const schemaPath = join(packageRoot, "prisma", "schema.prisma");

export const expectedTables = [
  "users",
  "sessions",
  "accounts",
  "verifications",
  "organizations",
  "members",
  "invitations",
  "projects",
  "tickets",
  "ticket_labels",
  "ticket_features",
  "acceptance_criteria",
  "ticket_dependencies",
  "sprints",
  "project_states",
  "leases",
  "ticket_comments",
  "audit_log",
  "project_counters",
  // TK-41 : installations, repos, index de spec, lots d'écriture, journal de webhooks.
  "provider_installations",
  "project_repos",
  "spec_snapshots",
  "spec_heads",
  "spec_features",
  "spec_criteria",
  "spec_tables",
  "spec_endpoints",
  "spec_feature_tables",
  "spec_feature_endpoints",
  "spec_write_batches",
  "spec_write_operations",
  "webhook_deliveries",
  // TK-48a1 : états d'installation à usage unique, jetons utilisateur chiffrés.
  "provider_auth_states",
  "provider_user_credentials",
  // TK-51a : identifiants BYOK chiffrés (un par organisation et fournisseur).
  "llm_provider_credentials",
  // TK-51b : propositions client `SG-n`.
  "suggestions",
  // TK-51c : validations client liées au SHA (journal append-only) et baselines.
  "reviews",
  "baselines",
  // TK-51d : notifications in-app (destinataire membre, sans charge utile libre).
  "notifications",
  // TK-55a : liaison client <-> projet (cloisonnement par projet).
  "project_client_access",
  // TK-95 : réglages d'IA, modèle par usage, consommation mensuelle par fournisseur.
  "ai_organization_settings",
  "ai_usage_models",
  "ai_usage_monthly",
  // TK-88 : dernier projet ouvert par membre (carte projet, redirection de `/`).
  "project_visits",
  // TK-97 : projets proposés à une invitation, préférences d'e-mail.
  "invitation_projects",
  "notification_preferences",
  // TK-89 : espace Idée (pages, publications, contributeurs, présence).
  "idea_pages",
  "idea_publications",
  "idea_page_contributors",
  "idea_presence",
  "idea_proposals",
  "idea_messages",
  "idea_ai_locks",
  "idea_gap_runs",
  // TK-91 : versions figées de l'idée et Synthèse.
  "idea_versions",
  "idea_synthesis",
  // TK-93 : création du dépôt de spec par le worker (une ligne par tentative).
  "project_creations",
  // TK-99a : lancements d'agent, propositions et journal des décisions.
  "agent_launches",
  "agent_proposals",
  "agent_proposal_decisions",
  // TK-100 : forçage de l'ouverture d'un livrable (owner, admin).
  "deliverable_overrides",
  // TK-100 lot B : index d'entités générique et hachage du contenu validé.
  "spec_entities",
  "spec_blobs",
  "review_versions",
  // TK-117 : contact en cas d'incident d'un projet (écrit par le client lié).
  "project_incident_contacts",
] as const;

/** Tables à clé primaire composite : pas d'`id` uuid (§18.1). */
export const compositeKeyTables: readonly string[] = [
  "ticket_labels",
  "ticket_features",
  "ticket_dependencies",
  "project_counters",
  "spec_heads",
  "spec_feature_tables",
  "spec_feature_endpoints",
  "ai_usage_models",
  "ai_usage_monthly",
  "idea_ai_locks",
  // TK-143 : contenu adressé par (repo_id, sha) de blob git, immuable (pas de updated_at).
  "spec_blobs",
];

/**
 * Tables sans `created_at`/`updated_at` obligatoires : liaisons à clé composite et journaux jamais modifiés
 * (`audit_log`, `agent_proposal_decisions` : une ligne par décision, horodatée par `decided_at` ; `deliverable_overrides` : horodatée par `forced_at` ;
 * `project_incident_contacts` : horodatée par `updated_at`).
 */
export const stampExemptTables: readonly string[] = [
  ...compositeKeyTables,
  "audit_log",
  "agent_proposal_decisions",
  "deliverable_overrides",
  "project_incident_contacts",
];

export interface CliResult {
  status: number | null;
  output: string;
}

/** Exécute la CLI Prisma du paquet contre `databaseUrl` (jamais d'autre base). */
export function runPrisma(args: string[], databaseUrl: string): CliResult {
  const bin = join(packageRoot, "node_modules", ".bin", "prisma");
  const result = spawnSync(bin, args, {
    cwd: packageRoot,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
}

/** Comme `runPrisma` mais lève une erreur portant la sortie complète si le code est non nul. */
export function runPrismaOrThrow(args: string[], databaseUrl: string): string {
  const { status, output } = runPrisma(args, databaseUrl);
  if (status !== 0) {
    throw new Error(`prisma ${args.join(" ")} a échoué (code ${status})\n${output}`);
  }
  return output;
}

/** Noms des dossiers de migration, triés (ordre d'application). */
export function listMigrationDirs(): string[] {
  if (!existsSync(migrationsDir)) {
    throw new Error(`Dossier de migrations absent : ${migrationsDir}`);
  }
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
