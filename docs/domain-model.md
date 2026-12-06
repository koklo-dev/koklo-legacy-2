---
title: Domain model
audience: technical
doc_version: 0.2.0
status: draft
last_reviewed: 2026-11-27
covers_release: unreleased
sources: []
covers_commit: 9f186946
---
# Domain model

## Entities and responsibilities
Source of truth: `packages/db/prisma/schema.prisma` (TK-7). Models are PascalCase;
tables and columns are `snake_case` through `@@map` / `@map`.

| Table | Model | Owns |
|-------|-------|------|
| `users` | `User` | Identity (`name`, unique `email`, `email_verified`, `image`) |
| `sessions` | `Session` | Login session (unique `token`, `expires_at`, `ip_address`, `user_agent`, `active_organization_id`) |
| `accounts` | `Account` | Credentials per provider (`account_id`, `provider_id`, OAuth tokens, `password`) |
| `verifications` | `Verification` | Pending verification values (`identifier`, `value`, `expires_at`) |
| `organizations` | `Organization` | Tenant (`name`, unique `slug`, `logo`, `metadata`) |
| `members` | `Member` | A user's membership and `role` (default `member`) in an organization |
| `invitations` | `Invitation` | Invitation to an organization (`email`, `role`, `status` default `pending`, `expires_at`, `inviter_id`) |
| `projects` | `Project` | Business table: a named project of an organization |
| `tickets` | `Ticket` | Work item (`key` `TK-n`, `status`, `type`, `priority`, `pkg`, `sensitivity`, `attempts`, `review_rounds`, `estimate_hours`, optional `sprint_id`) |
| `ticket_labels`, `ticket_features` | `TicketLabel`, `TicketFeature` | Labels and feature tags of a ticket (composite key) |
| `acceptance_criteria` | `AcceptanceCriterion` | Ordered criteria of a ticket (`position` >= 1, `proof_status`) |
| `ticket_dependencies` | `TicketDependency` | Edge `ticket_id` depends on `depends_on_id` (composite key, no self-edge) |
| `sprints` | `Sprint` | Time box of a project (`number`, `key`, `starts_on`/`ends_on`, `status`) |
| `project_states` | `ProjectState` | Versioned optimistic project state (`version` >= 1, JSON object `content`) |
| `leases` | `Lease` | Ticket lease (`holder_kind`, `holder_id`, `branch`, `worktree`, `expires_at`, `ttl_ms`, `released_at`) |
| `ticket_comments` | `TicketComment` | Comments on a target (`target_kind`, `target_id`) |
| `audit_log` | `AuditLog` | Append-only audit trail (`actor_kind`, `action`, `target_kind`, `target_id`) |
| `project_counters` | `ProjectCounter` | Per-project monotonic counter (`name`: `ticket`, `sprint`, `feature`, `suggestion`; `last_value`) feeding ticket, sprint, `F-nnn` and `SG-n` keys |
| `suggestions` | `Suggestion` | Client suggestion on a project, keyed `SG-n` (see [Suggestions table](#suggestions-table-tk-51b)) |
| `reviews` | `Review` | Immutable journal of client reviews of a feature, screen or baseline at a SHA (see [Reviews and baselines](#reviews-and-baselines-tables-tk-51c)) |
| `baselines` | `Baseline` | Project baselines (`number`, `status`: `proposed`, `validated`, `tagged`) |
| `notifications` | `Notification` | In-app notification per recipient, without payload (see [Notifications table](#notifications-table-tk-51d)) |

The first seven are the Better Auth tables (organization plugin), with fields aligned on
the Better Auth documentation (ASSUMPTION: not re-checked against the library in this
pass). Business tables carry an indexed `organization_id` (schema comment citing
vision §18.4).

### Roles (TK-23)
`members.role` holds one of `owner`, `admin`, `dev`, `designer`, `client`, `business` (CDC §14;
`roleSchema` in the contract). The creator is the only `owner`; `owner` is never assignable by
invitation or `setRole`, and an organization always keeps at least one owner.

### Spec entities (TK-40, `packages/schema`)
Distinct from the database tables above: these are the files of a project's spec repository,
validated by `@koklo/schema` (not persisted by `packages/db`). Feature `F-nnn` (status
`brouillon` | `specifiee` | `implementee` | `adoptee`, acceptance criteria `AC-n`), table `T-*`
(fields), relation (`T-a.champ` to `T-b.champ`, `1-1` | `1-n` | `n-1` | `n-n`), endpoint `E-*`,
screen `S-*` (annotated node tree), test scenario (feature + criteria covered), product roles
`RL-*` with permissions `PM-*` (`domain/roles.yaml`; action `lire` | `creer` | `modifier` |
`supprimer` | `executer` on a table or endpoint) and business rules `R-nnn`
(`domain/rules/R-nnn-slug.md`; `contrainte` | `calcul` | `workflow`, statement and examples). Invariants
enforced as issues: rule 4 (every link resolves, roles, permissions and rules included, even when `roles: []`), rule 5 (`specifiee` has a screen or endpoint,
`implementee` has a test per criterion; from `specifiee`, each criterion has Given, When, Then
steps in that order, `R5_CRITERION_INCOMPLETE`), rule 7 (no orphan entity, role, permission or rule, warning). See
`packages/schema/README.md` for the 61 issue codes. Spec format v2 (TK-106): table `data/tables/<slug>.yaml` with
`id: T-<slug>`, endpoint `<zone>.<verb>`, no `data/relations.yaml` (relations live in the source table); `migrateSpecToV2`
(`packages/schema/src/migrate`, pure) turns a v1 spec into v2 and the worker applies it as one bot batch (`spec.migrate`).

## Relationships and cardinalities

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ accounts : has
  users ||--o{ members : "belongs via"
  users ||--o{ invitations : invites
  organizations ||--o{ members : has
  organizations ||--o{ invitations : has
  organizations ||--o{ projects : owns
  projects ||--o{ tickets : has
  projects ||--o{ sprints : plans
  projects ||--o{ project_states : versions
  projects ||--o{ project_counters : counts
  sprints |o--o{ tickets : contains
  tickets ||--o{ ticket_labels : tagged
  tickets ||--o{ ticket_features : tagged
  tickets ||--o{ acceptance_criteria : has
  tickets ||--o{ ticket_dependencies : "depends on"
  tickets ||--o{ leases : locked_by
  organizations ||--o{ ticket_comments : has
  organizations ||--o{ audit_log : records
  organizations ||--o{ provider_installations : connects
  projects ||--o{ project_repos : "has repos"
  provider_installations ||--o{ project_repos : "gives access to"
  project_repos ||--o{ spec_snapshots : indexed_as
  project_repos ||--o{ spec_heads : "branch heads"
  spec_snapshots ||--o{ spec_heads : "pointed by"
  spec_snapshots ||--o{ spec_features : contains
  spec_snapshots ||--o{ spec_tables : contains
  spec_snapshots ||--o{ spec_endpoints : contains
  spec_features ||--o{ spec_criteria : has
  spec_features ||--o{ spec_feature_tables : "links (no FK to target)"
  spec_features ||--o{ spec_feature_endpoints : "links (no FK to target)"
  projects ||--o{ spec_write_batches : queues
  project_repos ||--o{ spec_write_batches : "commits to"
  spec_write_batches ||--o{ spec_write_operations : holds
  webhook_deliveries {
    text provider
    text delivery_id "UNIQUE with provider"
  }
```

`sessions.active_organization_id` is a plain UUID column, not a foreign key.

### Ticket, sprint, lease and audit tables (TK-28)
All eleven are tenant models (`organization_id` FK `ON DELETE CASCADE`, indexed). Hand-written
SQL in migration `*_tickets_sprints_leases` (Prisma cannot express it): partial unique indexes
(one unreleased lease per ticket, one `active` sprint per project), `CHECK` constraints
(counters and durations non-negative, `ends_on >= starts_on`), an `audit_log` trigger refusing
UPDATE/DELETE/TRUNCATE (except the cascade of an organization deletion) and a trigger keeping
`project_counters.last_value` from decreasing. Procedure in `packages/db/README.md`.

`audit_log.project_id` (TK-96, migration `*_audit_project`): nullable UUID without foreign key (the log is append-only
and outlives a project), set by the server from the explicit `projectId` of the request. NULL means an
organization-level entry (member, provider key, project creation, AI call). `audit.list` reads the entries of the
requested project plus the NULL ones. Existing rows are back-filled from their ticket, sprint, project state,
suggestion or review.

### Git provider and spec index tables (TK-41)
Thirteen tables, migration `*_provider_spec_index` (additive, reversible):
- **Installations and repos** (tenant): `provider_installations` holds only public provider
  identifiers; `project_repos` (role `spec|front|back|monorepo|mobile`, mode `new|adopted`,
  `spec_path` for a monorepo). A partial unique index allows at most one spec-carrying repo per
  project.
- **Spec index** (tenant, a projection of git rebuilt per commit): `spec_snapshots`
  (`UNIQUE(repo_id, commit_sha)`, so reindexing a commit is idempotent), `spec_heads` (the UI reads a
  branch head, not a SHA), features, criteria, tables, endpoints and two link tables without FK to
  their target (a dangling reference is a validator error, not an indexing failure). Titles and
  paths only: bodies stay in git.
  **The index is the source of truth for reads** (`spec.head|listFeatures|getFeature`, TK-45c2); a
  feature's body is read from git at the indexed `commit_sha`. A snapshot is `ready` or `failed`
  (`error_code`); `building` is never written today and reads as `ready`. A SHA may be pointed by
  several heads (first branch alphabetically is reported).
- **Bot write batches** (tenant): `spec_write_batches` (one batch = one bot commit; its `id` is the
  `Koklo-Ops:` trailer) and `spec_write_operations`; no list column (incident 6). A batch also keeps
  its outcome: `report` (JSON object), the requested commit `message` and the author's role
  (`author_role`); `failed` and `conflict` require an `error_code`, and a `commit_sha` exists only
  for a `committed` batch. `project_counters.name` gains `feature` (the `F-nnn` counter).
  Operation `position` is 1-based in the database and 0-based in the contract.
- **`webhook_deliveries`** is outside the tenant filter: a delivery arrives before the organization
  is known, so it has no `organization_id` and no FK, and is read through the raw client.
  Deduplication: `UNIQUE(provider, delivery_id)` with `INSERT ... ON CONFLICT DO NOTHING`; a
  redelivery never creates a second row or a second processing.
  A migration adds a plain index on `webhook_deliveries(installation_external_id)` (TK-45a) to find
  the deliveries of an installation. The normalized payloads (`PushWebhook`, `InstallationWebhook`,
  `OtherWebhook` in `@koklo/domain`) keep identifiers, ref and SHAs only: no commit, author, email or
  message.
- **No secret in the database**: no installation token, private key, webhook secret or user access
  token is stored (a test rejects secret-looking column names). Webhook payloads hold personal data
  (commit authors) and are meant to be purged after a bounded retention.
- **Composite foreign keys**: children reference `(organization_id, parent_id)` against
  `UNIQUE(organization_id, id)` on `projects` and on the parent tables, so a row cannot point to a
  parent of another organization even when bypassing the tenant extension.
- Enums `repo_role` and `repo_mode` mirror `REPO_ROLES` and `REPO_MODES` in `@koklo/domain`.

### OAuth tables (TK-48a1)
Two tenant tables (`TENANT_MODELS`), migrations `*_provider_auth_states` and
`*_provider_user_credentials` (additive, each with a `down.sql`):
- **`provider_auth_states`**: single-use authorization state. `nonce` is unique, `expires_at` is
  indexed, `consumed_at` marks use (consumption is an atomic conditional update: 48a2). A CHECK
  bounds the lifetime to 10 minutes; a partial index on `user_id WHERE consumed_at IS NULL` serves
  the per-user cap. `installation_id` is null for a first installation. Expired rows are purged
  opportunistically at each `installation.start` (48a2); no worker.
- **`provider_user_credentials`**: one encrypted user token per `(user_id, installation_id)`
  (unique). `ciphertext` (BYTEA, encrypted bytes then the 16-byte tag), `nonce` (12 bytes),
  `key_version` (>= 1); `expires_at` and `refresh_expires_at` stay in clear. CHECKs enforce the
  nonce length, the key version and a ciphertext longer than the tag.
- Both carry `organization_id` and a composite FK `(organization_id, installation_id)` to
  `provider_installations(organization_id, id)`, so a row cannot point at another organization's
  installation. Deleting the installation, the organization or the user cascades. No clear token
  is ever stored.

### BYOK credentials table (TK-51a)
One tenant table (`TENANT_MODELS`: `LlmProviderCredential`), migration
`20261101090000_llm_provider_credentials` (additive: one enum, one table; `down.sql` drops the table
then the enum). Prisma cannot express the CHECKs: they are written by hand in `migration.sql`.
- **`llm_provider_credentials`**: one encrypted key per `(organization_id, provider)` (`UNIQUE`);
  replacing a key is an in-place `UPDATE`. Exactly 12 columns: `id`, `organization_id`, `provider`
  (enum `llm_provider`: `anthropic`, `openai`, `google`, the values of `LLM_PROVIDER_IDS`; `fake` is
  never stored), `ciphertext` (BYTEA, encrypted bytes then the 16-byte GCM tag), `nonce` (BYTEA, 12
  bytes), `key_version` (default 1), `default_model` (nullable text), `created_by_user_id`
  (nullable, no foreign key: the user may disappear), `last_used_at`, `invalidated_at`,
  `created_at`, `updated_at`.
- CHECKs: `octet_length(nonce) = 12`; `key_version >= 1`; `octet_length(ciphertext)` between 17 and
  2064; `default_model` null or 1 to 100 characters without `/` nor `..`.
- Foreign key to `organizations` with `ON DELETE CASCADE`; `organization_id` is indexed.
- **Design**: direct encryption with the master key, see [ADR 0013](adr/0013-byok-credentials-storage.md).
- **AAD convention** (derived from the row, never stored, so no AAD column):
  `llm:v1:<organization_id>:<provider>`. A ciphertext copied to another organization or provider
  fails to decrypt. No clear key, hint or last-4 column exists.

### AI layer tables (TK-95, lot C)
Three more tenant tables (`TENANT_MODELS`: `AiOrganizationSettings`, `AiUsageModel`, `AiUsageMonthly`),
migration `20261107090000_ai_providers` (enum `llm_provider` widened with `mistral`, `openrouter`,
`openai_compatible`; new enum `ai_usage`; `llm_provider_credentials.base_url`; data migration). `down.sql`
drops the tables and the enum, deletes the keys of the three added providers and recreates the previous enum.
- **`llm_provider_credentials.base_url`**: present if and only if `provider = 'openai_compatible'`, `https://`
  only, 9 to 2048 characters (hand-written CHECK, written with `provider::text` because a value added to an
  enum cannot be used in the same transaction). Not a secret. Validated by `assertSafeBaseUrl` (anti-SSRF) at
  registration and again at each resolution.
- **`ai_organization_settings`** (PK `organization_id`): `primary_provider`, `fallback_provider` (composite
  foreign keys `(organization_id, provider)` to the keys, `NO ACTION`; CHECK primary is not fallback),
  `fallback_enabled` (default true), `monthly_cap_micro_usd BIGINT` (null = no cap, otherwise `> 0`),
  `cap_warned_month DATE` (first day of the month whose 80 % alert was emitted).
- **`ai_usage_models`** (PK `(organization_id, usage)`): model chosen for each of the four usages; composite
  foreign key to the keys with `ON DELETE CASCADE` (removing a key removes its usage rows); `model` follows the
  `default_model` rule.
- **`ai_usage_monthly`** (PK `(organization_id, month, provider)`): `calls INTEGER`, `input_tokens`,
  `output_tokens`, `cost_micro_usd` all `BIGINT`, every counter `CHECK >= 0`, `month` is the first day of the
  UTC month. No foreign key to the keys: the history survives the removal of a key. No generated column.
- **Data migration**: each existing Anthropic key becomes the organization's Principal; its four usages point
  to Anthropic with the key's `default_model`, else `claude-sonnet-5-5` (A4). An organization without an
  Anthropic key gets no row. See questions B61 to B66 for the decisions.
- **Counters**: `PrismaAiUsageMeter` increments with an upsert (`increment`, atomic in the database) and
  marks the 80 % alert with a single conditional update; `PrismaAiRoutingStore` reads the settings;
  `PrismaAiCredentialSource` is the only way from the engine to a decrypted key.
- **Writes (lot D, no route yet)**: `AiSettingsService` is the only writer of `ai_organization_settings` and
  `ai_usage_models` (key-holding Principal and Secours, different from each other; cap `null` or a positive safe
  integer, a new cap clears `cap_warned_month`; a usage model must be in the qualified catalog for that usage and
  its provider must hold a valid key). Each write adds an `ai_settings.update` audit line (target kind
  `organization`) in the same transaction. The engine adds `ai.cap_warning` (once per organization and month,
  signed by the user whose call crossed 80 %). `AiUsageReportService` reads `ai_usage_monthly` for one UTC month.

### Suggestions table (TK-51b)
One tenant table (`TENANT_MODELS`: `Suggestion`), migration `20261101100000_suggestions` (additive: two
enums, one new `counter_name` value, one table; `down.sql` drops the table then the enums, deletes the
`suggestion` counters and recreates `counter_name` as in `20261030150000_spec_batch_outcome`).
- **`suggestions`**: `id`, `organization_id`, `project_id`, `key` (`SG-n`, unique per project),
  `target_kind` (enum `suggestion_target_kind`: `feature`, `screen`, `project`), `target_ref`
  (nullable), `body`, `author_user_id`, `author_role`, `base_sha` (nullable), `status` (enum
  `suggestion_status`: `open` default, `accepted`, `rejected`, `withdrawn`), `decided_by_user_id`,
  `decided_at`, `decision_note`, `created_at`, `updated_at`. `author_role` is null or 1 to 64 characters.
- **Key and counter**: `SG-n` is allocated from the per-project `project_counters` row named
  `suggestion` (monotonic, gap-free on rollback, concurrency-safe like `ticket` and `feature`).
- CHECKs: `key ~ '^SG-[1-9][0-9]*$'`; `target_ref IS NULL` exactly when `target_kind = 'project'`,
  otherwise 1 to 64 characters, and `F-nnn` for a `feature`; `body` 1 to 5000 characters;
  `decision_note` at most 2000; `base_sha` null or 40/64 lowercase hex characters; `decided_at` is set
  exactly when `status <> 'open'`; an `open` suggestion has no `decided_by_user_id` nor `decision_note`.
- Keys: a single foreign key, composite `(organization_id, project_id)` to
  `projects(organization_id, id)` `ON DELETE CASCADE` (an organization deletion cascades through the
  project). Indexes: `(organization_id)`, `(project_id, status, created_at)`, unique `(project_id, key)`
  and `(organization_id, id)`.
- **Untrusted text**: `body` and `decision_note` are client text, stored raw (never sanitised, so a
  round trip is exact). They enter an LLM prompt only through `Untrusted("client-suggestion")`.
- **Author without GDPR foreign key**: `author_user_id` and `decided_by_user_id` reference no table, so
  erasing a user leaves the suggestion (and its `author_role`) in place.

### Reviews and baselines tables (TK-51c)
Two tenant tables (`TENANT_MODELS`: `Review`, `Baseline`), migration `20261101110000_reviews_baselines`
(additive: three enums, two tables, the function `reviews_immutable()` and two triggers; `down.sql`
drops `baselines`, then the triggers, `reviews`, the function and the enums, in that order).
- **`reviews`**: `id`, `organization_id`, `project_id`, `repo_id`, `target_kind` (enum
  `review_target_kind`: `feature`, `screen`, `baseline`), `target_ref`, `sha`, `status` (enum
  `review_status`: `approved`, `changes_requested`, and since TK-104 `withdrawn`, "Cancel" a decision: migration `20261112170000_review_withdrawn`, whose `down.sql` deletes the `withdrawn` rows with the journal trigger suspended, then recreates the type), `author_user_id` (no foreign key, GDPR),
  `author_role`, `comment`, `created_at`, `updated_at`. CHECKs: `sha` is 40/64 lowercase hex;
  `target_ref` 1 to 64 characters, `F-nnn` for a `feature`, `baseline-<n>` (`baseline-0` allowed) for a
  `baseline`, free for a `screen`; `comment` at most 2000; `author_role` null or 1 to 64 characters.
- **Append-only journal**: there is no uniqueness on target, SHA or author; every review is a new row
  and the latest one for a target (index `(project_id, target_kind, target_ref, created_at DESC)`)
  is authoritative. `UPDATE` and `TRUNCATE` are always refused (`restrict_violation`, 23001) by the
  triggers `reviews_no_update_delete` and `reviews_no_truncate`. A direct `DELETE` is refused too, except
  when the row's project no longer exists, i.e. the cascade of a project or of an organization (through
  the project). There is no exception for the repo: `repo_id` has no foreign key, so unlinking a repo or
  uninstalling the GitHub App (which cascades `provider_installations` to `project_repos`) never removes a
  review or a baseline, which are customer validation evidence tied to a SHA. The function is
  `SET search_path = public` with qualified names. The trigger does not protect against the table owner,
  a superuser or `SET session_replication_role`: see the operations note.
- **`baselines`**: `id`, `organization_id`, `project_id`, `repo_id`, `number` (>= 0, unique per
  project; baseline 0 is the starting point), `status` (`proposed` default, `validated`, `tagged`),
  `proposed_sha`, `proposed_by_user_id` (no foreign key), `review_id`, `validated_at`, `tag_sha`,
  `tagged_at`. State CHECK: `proposed` has no review, validation date, tag SHA nor tag date;
  `validated` has a review and `validated_at`; `tagged` has all four. A partial unique index allows at most
  one non-`tagged` baseline per project.
- **Keys**: only the project has a composite `(organization_id, project_id)` foreign key `ON DELETE CASCADE`
  (no `ON UPDATE CASCADE`) on both tables; `repo_id` is a plain column with no foreign key (like the target
  of a suggestion); `baselines` reference `reviews` by `(organization_id, project_id, review_id)`
  in NO ACTION, so a review cannot be deleted alone while a baseline points to it (the cascade
  removes both).
- **Human only, and API invariants**: baselines and client validations are human-only actions (vision).
  The database does not check that the review validates the right target and SHA, nor that `repo_id`
  belongs to the same project: the API (TK-55) must verify these invariants. `tagged` baselines are not
  immutable in the database: the transitions are controlled by the API (TK-55).

### Notifications table (TK-51d)
One tenant table (`TENANT_MODELS`: `Notification`), migration `20261101120000_notifications` (additive:
a single `CREATE TABLE`, no enum, no function, no trigger; `down.sql` is one `DROP TABLE`).
- **`notifications`**: `id`, `organization_id`, `recipient_user_id`, `type`, `project_id` (nullable),
  `subject_kind`, `subject_ref`, `dedupe_key`, `read_at` (nullable), `created_at`, `updated_at`.
  No JSON, bytea or array column.
- **Closed lists** (text constrained by `CHECK`, D7): `type` in `suggestion.created`, `suggestion.decided`,
  `review.submitted`, `baseline.proposed`, `baseline.validated`, `baseline.tagged`, `ticket.blocked`;
  `subject_kind` in `suggestion`, `review`, `baseline`, `ticket`. Adding a value is an additive migration
  that replaces the `CHECK`. `subject_ref` is 1 to 64 characters, `dedupe_key` 1 to 120.
- **Idempotence**: `UNIQUE (recipient_user_id, dedupe_key)`. A producer replaying an event derives the same key
  and the insert is a no-op (`ON CONFLICT DO NOTHING` or `createMany skipDuplicates`). References such as
  `SG-1` repeat across projects, so the key must include the project (for example
  `suggestion.created:<project_id>:SG-1`). When `project_id` is NULL, `(subject_kind, subject_ref)` alone is
  ambiguous: only subjects whose reference is unique in the organization may be notified without a project.
- **No sensitive content**: a notification holds only a type and a reference. The API reads the object again
  through `(subject_kind, subject_ref)` with the recipient's rights, so a notification never leaks text,
  and a recipient who lost access sees nothing.
- **Keys**: `(organization_id, recipient_user_id)` references `members(organization_id, user_id)` and
  `(organization_id, project_id)` references `projects`, both `ON DELETE CASCADE` (no `ON UPDATE CASCADE`):
  the recipient must be a member of the same organization, and removing the member, user, project or
  organization removes the notifications.
- **Indexes**: `(organization_id)`; partial `(recipient_user_id, created_at DESC) WHERE read_at IS NULL`
  (unread list, written in SQL like the other partial indexes, `migrate diff` stays empty).
- **Read**: marking as read is an `UPDATE` of `read_at`, no trigger.
- **Retention deferred (D8)**: nothing purges notifications in this ticket; a `created_at` index will be
  added with the retention job.

### Client access by project table (TK-55a)
One tenant table (`TENANT_MODELS`: `ProjectClientAccess`), migration `20261102090000_project_client_access`
(additive: a single `CREATE TABLE`, no enum, function or trigger; `down.sql` is one `DROP TABLE`). It closes the
gap where a `client` saw every project of its organization ([ADR 0016](adr/0016-client-access-by-project.md)).
- **`project_client_access`**: `id`, `organization_id`, `project_id`, `user_id`, `created_by_user_id`
  (nullable, no foreign key: the trace survives the user), `created_at`, `updated_at`. No free text, JSON or array.
- **Keys**: `(organization_id, project_id)` references `projects(organization_id, id)` and
  `(organization_id, user_id)` references `members(organization_id, user_id)`, both `ON DELETE CASCADE`: a link
  across organizations is impossible, and removing the project, the member, the user or the organization removes it.
- **Uniqueness and indexes**: `UNIQUE (project_id, user_id)` (one link per client and project, so a replayed
  `add` is a no-op), `UNIQUE (organization_id, id)`, indexes `(organization_id)` and `(organization_id, user_id)`.
- **Invariants the database does not see**: the member has the `client` role (checked by `projectClient.add`);
  leaving the `client` role purges the links (`member.setRole`, same transaction). A link without the `client`
  role (role changed in SQL) is ignored by the API.
- **Reading rule (fail-closed)**: only `owner`, `admin`, `dev`, `designer` and `business` see the whole
  organization; any other role, absent included, sees only the projects it is linked to.

### Last opened project table (TK-88)
One tenant table (`TENANT_MODELS`: `ProjectVisit`), migration `20261107150000_project_visits` (additive: a single
`CREATE TABLE`, no enum, function, trigger or generated column; `down.sql` is one `DROP TABLE`). It remembers the last
project a member opened, to fill the project card of the application shell and to redirect `/` and `/kanban` (question B80).
- **`project_visits`**: `id`, `organization_id`, `project_id`, `user_id`, `visited_at`, `created_at`, `updated_at`.
- **Keys**: `(organization_id, project_id)` references `projects(organization_id, id)` and
  `(organization_id, user_id)` references `members(organization_id, user_id)`, both `ON DELETE CASCADE`.
- **Uniqueness and indexes**: `UNIQUE (project_id, user_id)` (one row per member and project, refreshed by an upsert),
  index `(organization_id, user_id, visited_at DESC)` serving `project.recent` (8 rows at most).
- **Not a right**: a visit grants nothing. `project.recent` re-checks access on every read (organization, client link),
  so a row may outlive the access that created it without leaking the project.

### Project creation table and EU data (TK-93)
One tenant table (`TENANT_MODELS`: `ProjectCreation`) and one column, migration `20261109120000_project_creations`
(additive; `down.sql` drops the table then the column). It tracks the background creation of a project's spec
repository (questions B301 to B304).
- **`projects.eu_only`**: `boolean not null default false`. A project "data in the EU" never reaches a non-EU AI
  provider (OpenRouter), as primary or as fallback; the engine (`AiCallRunner`) reads it for every call, an unknown
  project counting as EU.
- **`project_creations`**: `id`, `organization_id`, `project_id`, `status` (`pending`, `running`, `succeeded`, `failed`,
  `skipped`), `error_code` (12 closed codes), `retry_after_ms`, `repo_name`, `installation_id` (null = no GitHub
  account chosen), `idea_template` (`default` or `empty`), `idempotency_key`, `requested_by`, `invitation_failed`,
  timestamps. One row per attempt: a retry adds a row, the latest one is the current state. A project card keeps its creation card until the latest row is `succeeded` (`skipped` included: "Relier GitHub", then "Réessayer"). `CHECK` constraints
  (written by hand) keep status, error code, template, `retry_after_ms >= 0` and `char_length(repo_name) <= 100` closed.
- **Keys and indexes**: `(organization_id, project_id)` references `projects(organization_id, id)` `ON DELETE CASCADE`;
  `UNIQUE (organization_id, idempotency_key)` (same key, same project); index
  `(organization_id, project_id, created_at DESC)`.

### Agent launches and proposals (TK-99a)
Three tenant tables (`TENANT_MODELS`: `AgentLaunch`, `AgentProposal`, `AgentProposalDecision`), migration
`20261111090000_agent_proposals` (additive; `down.sql` restores the `notifications` CHECK lists, then drops the three
tables). Constants and the queue name (`agent-propose`) live in `packages/domain/src/agent-launch.ts`; one Zod schema
per proposal type (`feature`, `criteria`, `rule`, `role`, `flow`) and the plain-text policy live in
`packages/schema/src/proposals/` (questions B314, B315).
- **`agent_launches`**: one generation of proposals for a deliverable. `deliverable` (7 keys), `mode`, `instruction`
  (500 characters at most), `status` (`queued`, `running`, `done`, `failed`, `canceled`), `error_code` (only when
  `failed`, a lowercase code), `requested_by` (no foreign key), `sources` (what the agent read, a JSONB array: no list column), `base_version` (the
  `idea-vN` read), `discarded_count`, `proposed_count`, `heartbeat_at`, `last_seen_at` (last `proposal.list`),
  `started_at`, `finished_at`.
- **Lock**: the partial unique index `agent_launches_one_active (project_id, deliverable) WHERE status IN ('queued',
  'running')` (written by hand: Prisma does not model partial indexes). A violation (23505) is the API's
  `409 PROPOSAL_IN_PROGRESS`. A `running` launch without a heartbeat for 5 minutes is retaken (`failed` /
  `worker_lost`) by the next launch request.
- **`agent_proposals`**: `launch_id`, `deliverable` and `project_id` (denormalised for the list index), `kind`, `zone`,
  `position`, `title`, `rationale`, `payload` (JSONB object), `status` (`pending`, `accepted`, `rejected`),
  `applied_batch_id` (only when `accepted`, CHECK; set by `specBatch.submit` with `proposalIds`; an applied proposal
  is never modified again). Index `agent_proposals_list_idx (project_id, deliverable, status, kind, zone, id)`.
- **`agent_proposal_decisions`**: the journal, one row per decision (`accept`, `reject`, `reset`), `decided_by` (no
  foreign key), `edited` (the content was corrected first). Never modified.
- **Keys**: `(organization_id, project_id)` and `(organization_id, launch_id)` / `(organization_id, proposal_id)`
  `ON DELETE CASCADE`. `notifications` accepts the type `proposal.ready` and the subject `agent_launch`, and since TK-104 the type `review.reminded` (reminder sent to a client by the team; same migration as `withdrawn`).
- **`seed:large`**: one `done` launch and 400 proposals in three groups of more than 30 (120, 140, 140), statuses mixed.

### TK-51 summary: BYOK, suggestions, reviews, notifications
Five tables over four additive and reversible migrations, each with a `down.sql` that returns to the
previous state (data of the dropped tables is lost by design):

| Migration | Tables | Model(s) |
| --- | --- | --- |
| `20261101090000_llm_provider_credentials` | `llm_provider_credentials` | `LlmProviderCredential` |
| `20261101100000_suggestions` | `suggestions` + `SG-n` counter | `Suggestion` |
| `20261101110000_reviews_baselines` | `reviews` (immutable), `baselines` | `Review`, `Baseline` |
| `20261101120000_notifications` | `notifications` | `Notification` |

All five are tenant models (`TENANT_MODELS`). The API layers (TK-54, TK-55) enforce the rules the database
cannot express.

### Deferred write of the spec (TK-143)

`spec_snapshots` gains `commit_sha` nullable (a provisional snapshot has none), `pending`, `batch_id`,
`parent_snapshot_id`, and `files` (path to blob SHA); `spec_blobs (repo_id, sha)` holds file contents. `spec_heads`
has two pointers: `snapshot_id` (working head, team) and `committed_snapshot_id` (committed head, client).
`write_batch_status` gains `applied` (not terminal). The revision of a snapshot is its commit SHA or, while
provisional, `sha1("koklo-pending:" + batch_id)` (`revisionOf`). Several batches may share one `commit_sha`
(grouped commit), so `spec_write_batches(commit_sha)` is a plain index, no longer unique.

### Tenant classification (TK-20)
Every model carrying `organization_id` is classified in `packages/db/src/tenant-extension.ts`:
`Project` is a tenant model (filtered by organization, see
[architecture.md](architecture.md#multi-tenant-isolation-tk-20)); `User`, `Session`, `Account`,
`Verification`, `Organization`, `Member` and `Invitation` are excluded, each with a reason.
No entity or migration changed. `ProjectClientAccess` (TK-55a) is a tenant model.

## Enums, invariants and constraints
- Primary keys: `uuid` (`@db.Uuid`), generated by Prisma with `uuid(7)`.
- `created_at` (default `now()`) and `updated_at` (`@updatedAt`) on every table.
- Unique: `users.email`, `sessions.token`, `organizations.slug`,
  `members (organization_id, user_id)`.
- Every foreign key is `ON DELETE CASCADE`: session, account, member, invitation and
  project rows disappear with their parent.
- Indexes: `sessions.user_id`, `accounts.user_id`, `verifications.identifier`,
  `members.user_id`, `invitations.organization_id`, `invitations.inviter_id`,
  `projects.organization_id`.
- No SQL enum: `role` and `status` are free-form strings.

## Lifecycle and state machines
No state machine is enforced in the database. `invitations.status` defaults to
`pending`; its other values are TO DOCUMENT.

### Ticket lifecycle (TK-25, `packages/domain`)
Pure module (no I/O, no clock, no runtime dependency, relative imports only; enforced by
`test/purity.test.ts`). Statuses: `backlog`, `todo`, `in_progress`, `in_review`, `blocked`,
`done`, `cancelled`. `done` and `cancelled` are terminal; `blocked` never resumes straight
into `in_progress`. `canTransition` / `transitionTicket` apply this table (rule H1, 17
transitions); tickets are frozen values and every change returns a copy. A ticket carries
exactly one package (`parseTicketPackage`), a `TK-<n>` key, a `safe | sensitive`
sensitivity, and `attempts` / `reviewRounds` counters that only `escalate` resets.

```mermaid
stateDiagram-v2
  [*] --> backlog
  [*] --> todo
  backlog --> todo
  backlog --> cancelled
  todo --> in_progress
  todo --> backlog
  todo --> blocked
  todo --> cancelled
  in_progress --> in_review
  in_progress --> blocked
  in_progress --> todo
  in_progress --> cancelled
  in_review --> done
  in_review --> in_progress
  in_review --> blocked
  in_review --> cancelled
  blocked --> todo
  blocked --> backlog
  blocked --> cancelled
  done --> [*]
  cancelled --> [*]
```

#### `Ticket.pullRequest` format (TK-46b)

`Ticket.pullRequest` holds the pull request URL `https://github.com/<owner>/<repo>/pull/<n>`
(`parsePullRequestRef` in `@koklo/domain`: https and `github.com` only, `n` an integer from 1 to
2^31-1 without leading zero, never throws; any other text yields `undefined`). The reconciliation
pass P3 uses it and records the system audit entries `ticket.reconcile.pr_merged` and
`ticket.reconcile.pr_closed` (`actor_kind = system`, no actor, `target_kind = ticket`).

### Dependencies, eligibility and selection order (TK-26, `packages/domain`)
`DependencyGraph` is a frozen set of edges `{ ticket, dependsOn, type }` with `type` in
`blocks | related`. `addDependency` is idempotent on a duplicate edge, validates both keys and
the type, and rejects any edge that closes a cycle (`DependencyCycleError`, `path` = added edge
plus the existing path back). The no-cycle rule covers `blocks` and `related` together. Edges are
kept in a deterministic order (ticket number, target number, type). `createTicket` now requires
`createdAt` (ISO-8601 UTC, real calendar date), kept as given.

A ticket is eligible (`isEligible`) when it is `todo` and every `blocks` target is `done`
(`related` never blocks; a missing target counts as unsatisfied). `rankTickets` sorts all
tickets and `selectionOrder` keeps the eligible ones; `nextTicket` returns the first eligible
ticket of the active sprint, or `null` without an active sprint (CDC §7.3).

```mermaid
flowchart LR
  A[Sprint actif] --> B[Priorité décroissante]
  B --> C[Dépendances satisfaites]
  C --> D[createdAt croissant]
  D --> E[Numéro de clé croissant]
```

### Leases, locks and versioned project state (TK-27, `packages/domain`)
Same purity rules as the ticket module: time is always injected as an ISO-8601 UTC string
(`instant.ts` parses and formats it; the domain never reads a clock).
- **Lease** (`lease.ts`): claims one ticket for a holder (`member` or `runner`) with its
  branch and worktree. Default TTL 15 min (`DEFAULT_LEASE_TTL_MS = 900000`). `heartbeat`
  pushes `expiresAt` to `now + ttl`; only the holder may heartbeat or `release`; an expired or
  released lease cannot be renewed (`LeaseExpiredError`). At most one active lease per ticket
  (`LeaseAlreadyHeldError`); `releaseExpired` splits active from expired leases.
- **Lock** (`lock.ts`): short-lived exclusive lock of kind `merge` or `spec-write` on a scope.
  A held target refuses other holders (`LockAlreadyHeldError`); a holder already owning an
  active lock cannot take a second one (`NestedLockError`, refusal order: conflict, then
  nesting). Only the holder releases (`LockNotHeldByError`).
- **Project state** (`project-state.ts`): `{ version, content }`, created at version 1.
  `writeProjectState` is an optimistic write: it succeeds only if `expectedVersion` equals the
  current version, then increments it; otherwise `StaleProjectStateError` carries the current
  state so the caller can re-read and retry.

```mermaid
stateDiagram-v2
  [*] --> Active: acquireLease
  Active --> Active: heartbeat (holder)
  Active --> Released: release (holder)
  Active --> Expired: now >= expiresAt
  Released --> [*]
  Expired --> [*]: releaseExpired
```

### Spec deliverables and their availability (TK-100 lot A, `packages/domain`)
Pure rule (`deliverables.ts`), no persistence. `DELIVERABLE_DEPENDENCIES` is the B1 graph of the seven deliverables (Functional;
Data and Design after Functional; Architecture after Data; Technical after Architecture; Security after Technical; Quality after
Technical, Security and Design); its keys follow `DELIVERABLE_KEYS` of `@koklo/contract` (the single ordered list, parity tested in the
API). `deliverablesAvailabilityOf(facts)` returns the seven entries `{ key, status, available, forced, condition }`: Functional is
open from `idea-v1` or once features are indexed; Data and Design as soon as Functional holds an indexed entity; the four others when
every upstream deliverable is `validated`; a forcing (`deliverable_overrides`, owner or admin) opens one deliverable and never
validates it. `condition` is "Disponible apres ..." while closed. The status comes from a replaceable `DeliverableStatusSource`
(lot A: Functional from per-feature reviews, six others `todo`).

### Untrusted data, framed prompts and validated outputs (TK-50a, `packages/domain`)
Pure value types (no persistence), see [ADR 0011](adr/0011-llm-port-and-untrusted-data.md).
- **Untrusted** (`untrusted.ts`): content from outside Koklo plus its `origin`, one of `spec-file`,
  `client-suggestion`, `ticket-comment`, `issue`, `pull-request`, `git-content`, `user-input`, `brief`,
  `model-output` (`InvalidUntrustedOriginError` otherwise). Frozen, content private; interpolation,
  JSON and `util.inspect` give `[untrusted:<origin>]`. Read only through `revealUntrusted`.
- **Trusted** (`trusted.ts`): an instruction written by Koklo, built only by the `trusted` template
  tag; any interpolation is a type error and raises `TrustedInterpolationError`.
- **FramedPrompt** (`llm-prompt.ts`): `{ system, user }`, produced only by `framePrompt`. `system` is
  the fixed `UNTRUSTED_DATA_POLICY` then the instruction; `user` holds one block per datum,
  `<<<DATA n origin=… nonce=…>>>` / `<<<END n nonce=…>>>`, n from 1. The nonce is 16 to 64
  alphanumeric characters (`InvalidPromptNonceError`), supplied by the caller. Control characters
  (except newline and tab) and bidi/invisible marks become U+FFFD; content containing the nonce,
  `<<<DATA` or `<<<END` raises `UntrustedDelimiterCollisionError` (rank only).
- **Unvalidated / Validated** (`llm-output.ts`): a raw model output is `Unvalidated`;
  `validateLlmOutput(output, parse)` returns `{ status: "proposal", value }` or throws
  `LlmInvalidOutputError` (which never quotes the output). A proposal is never a decision.
  `isValidated` is true only for a proposal produced by `validateLlmOutput`; a thenable or async
  `parse` is refused.

### LLM port, budget and credential (TK-50b, `packages/domain`)
Pure types and guards, no persistence ([ADR 0011](adr/0011-llm-port-and-untrusted-data.md)).
- **LlmProvider** (`llm-provider.ts`): `{ id, complete(request) }`, one operation, no streaming, no
  tools. `id` is an `LlmServingProviderId`: `anthropic | openai | google` (`LLM_PROVIDER_IDS`,
  BYOK, the future `provider` column of TK-51) or `fake` (tests only, never stored).
- **LlmRequest / LlmResponse** (`llm-request.ts`): the request carries the model, an `LlmCredential`,
  a `FramedPrompt`, the wanted output (`text` or `json` + schema), a mandatory `LlmBudget`, an
  optional temperature (0 to 2) and `AbortSignal`, and a `trace` (`purpose`, `correlationId`,
  pattern `[A-Za-z0-9._:-]{1,64}`, never content). The response holds an `Unvalidated` output, the
  stop reason (`end | max-tokens | stop-sequence | refusal`), the usage and the provider and model
  actually served.
- **LlmBudget** (`llm-budget.ts`): `maxOutputTokens`, `timeoutMs`, `maxPromptChars`,
  `maxCostMicroUsd`, all positive integers and mandatory. Domain ceilings: 32 000 tokens, 120 000 ms,
  400 000 characters (`system` + `user`), 5 000 000 micro-USD (5 USD per call).
  `InvalidLlmBudgetError(field)` for a missing or invalid field, `LlmBudgetExceededError { limit }`
  (`output-tokens | timeout | cost | prompt-chars`) above a ceiling.
- **LlmCredential** (`llm-credential.ts`): opaque BYOK key (private field, frozen, no own property);
  every rendering gives `[redacted]`; `revealLlmCredential` is the only reader, for the adapter's last
  step. 1 to 512 characters, no control character, otherwise `InvalidLlmCredentialError(reason)`.
- **Errors** (`llm-provider-errors.ts`): root `LlmProviderError { operation, provider?, status? }`
  (operation `[a-z][a-z0-9-]{0,39}` else `unknown`, known provider, HTTP status 100 to 599, absent
  fields omitted, never a `cause`) and `LlmAuthError`, `LlmRateLimitedError { retryAfterMs }`,
  `LlmQuotaExceededError`, `LlmTimeoutError`, `LlmAbortedError`, `LlmBudgetExceededError`,
  `LlmContextTooLongError`, `LlmRefusedError`, `LlmModelNotFoundError`,
  `LlmProviderUnavailableError`, plus `LlmInvalidOutputError` (`operation = "validate"`, `reason` in
  the closed list `LLM_INVALID_OUTPUT_REASONS` = `shape | not-synchronous`). `retryAfterMs` is
  truncated and capped at `LLM_MAX_RETRY_AFTER_MS` (1 hour); a `null` diagnostic gives
  `operation = "unknown"`.
- **Adapter guard**: `assertLlmRequest` reads each field once, checks the request shape
  (`InvalidLlmRequestError(reason)`: the signal must be a real `AbortSignal`, the model has no `/`
  or `..`), then the budget, then an already aborted signal (`LlmAbortedError`), before any network
  call. It returns a deeply frozen snapshot (budget and trace copied, JSON schema cloned) that the
  adapter must use instead of the original request.

### Fake LLM and conformance (TK-50c, `@koklo/domain/testing`)
Test-support types, outside the public index ([ADR 0011](adr/0011-llm-port-and-untrusted-data.md)).
- **FakeLlm** (`testing/fake-llm.ts`): `LlmProvider` with id `fake`; `FakeLlmStep` is
  `{ reply, stop? } | { fail }` with an optional `when(call)`; `FakeLlmCall` records model, framed
  prompt, output spec, frozen budget and trace, never the credential.
  `FakeLlmScriptExhaustedError` when a script has no step left.
- **Conformance** (`testing/llm-conformance.ts`): `LlmConformanceSubject` (`provider`, `validKey`,
  `invalidKey`, `servedModel`, `replyWith`, `failWith(trigger)`, `callsMade`), triggers
  `LLM_FAILURE_TRIGGERS`, cases `LLM_CONFORMANCE_CASE_NAMES`, failure `LlmConformanceFailure`.

### Run lifecycle (TK-72 lots 1 and 2, `packages/delivery`)
A `Run` is an immutable, JSON-serialisable value (`ticket`, `state`, `attempts`, `reviewRounds`,
`ciWaits`, `blocked`, `branch`, `pullRequest`, `lastReviewedAfterFix`, `version`). `startRun`
creates it `leased`, version 0. `applyEvent(run, event, limits)` is pure and returns
`{ run, effects }`: a new deeply frozen run (`version + 1`) and the commands it describes; the
machine executes nothing and Koklo runs no agent ([ADR 0023](adr/0023-agents-sur-les-postes.md)).
It is kept for `ticket.progress` (lot 12c, which will judge its fit with the workflow steps).
Checks run in this order: unknown run state
(`InvalidRunStateError`), unknown or malformed event (`InvalidRunEventError`), invalid
`RunLimits` (`InvalidRunEventError`, for every event), idempotent replay (no-op), `expectedVersion`
different from `run.version` (`StaleRunError`), pair absent from the table
(`InvalidRunTransitionError(from, event)`, never carrying event data), then the ceilings.

```mermaid
stateDiagram-v2
  [*] --> leased
  leased --> developing: worktree_ready
  developing --> local_gates: dev_done
  developing --> blocked: dev_done (empty diff, no_output)
  local_gates --> pr_open: gates_green
  local_gates --> developing: gates_red
  pr_open --> ci_wait: pr_opened
  ci_wait --> reviewing: ci_green
  ci_wait --> developing: ci_red, conflict_detected
  ci_wait --> ci_wait: ci_timeout (ciWaits + 1)
  ci_wait --> blocked: ci_timeout at ceiling (ci_timeout)
  local_gates --> blocked: gates_red at ceiling (ci_failed)
  ci_wait --> blocked: ci_red at ceiling (ci_failed)
  leased --> blocked: block (any active state)
  ci_wait --> ci_wait: quota_hit (neutral, any active state)
  reviewing --> blocked: request_changes at ceiling (review_exhausted)
  merged --> merged: merge_done (replay)
  deployed_staging --> deployed_staging: deploy_green (replay)
  escalated --> escalated: escalate (replay)
  [*] --> ci_wait: startRun with branch and PR (resume)
  reviewing --> merge_requested: verdict_approve
  reviewing --> developing: verdict_request_changes
  merge_requested --> merged: merge_done
  merged --> deployed_staging: deploy_green
  blocked --> escalated: escalate
  deployed_staging --> [*]
  escalated --> [*]
```

Every non-terminal state except `blocked` also accepts `block` (-> `blocked`) and `quota_hit`
(neutral: same run, same version, no effect). `blocked` accepts only `escalate`; the terminals
`deployed_staging` and `escalated` accept nothing; `merged` and `blocked` are not terminal.
`conflict_detected` is accepted only in `ci_wait`. `ci_timeout` is an event that stays in
`ci_wait`, never a failure.

| Transition | Effect described |
|---|---|
| leased -> developing | `start_dev` |
| developing -> local_gates | `run_gates` |
| local_gates -> pr_open | `open_pr` |
| pr_open -> ci_wait, ci_wait -> ci_wait | `wait_ci` (`bounded: true`) |
| ci_wait -> reviewing | `start_review` |
| any return to developing | `start_dev` |
| reviewing -> merge_requested | `request_merge` |
| merge_requested -> merged | `await_deploy` |
| merged -> deployed_staging | none |
| any -> blocked | `notify` (cause) |
| blocked -> escalated | `escalate` |

**Block causes** (`BLOCK_CAUSES`, closed list, no catch-all): `dependency`, `ambiguous_spec`,
`ci_failed`, `conflict`, `quota`, `review_exhausted`, `no_output`, `git_error`, `ci_timeout`
(distinct from `ci_failed`). The `quota_hit` event and the `quota` cause remain in the machine; the
detection of provider quotas was removed (TK-130). A block carries
`{ cause, detail: { output, remoteBranchExists? } }`;
the raw output is mandatory, `no_output` also requires `remoteBranchExists`. A `dev_done` with an
empty diff becomes `blocked(no_output)`, never "PR impossible". `resumePoint(run)` maps a
persisted state to the step to resume (`blocked` -> `escalate`, terminals -> `null`).

#### Counters, ceilings and `RunLimits` (lot 2)
`RunLimits { maxAttempts, maxReviewRounds, maxCiWaits }` (integers >= 0) is an argument of
`applyEvent`; the package hardcodes no value. Project defaults are 3 / 4 / 3 and live in the
project state, outside the machine. Counters are monotonic, capped, and never exceed their
ceiling; a ceiling hit blocks with a non-empty raw output, leaves the counter unchanged and
emits `notify{cause}`, with `version + 1`.

| Counter | Incremented by | At the ceiling |
|---|---|---|
| `attempts` | `gates_red`, `ci_red` (shared); ticket attempts passed to `startRun` count (D7) | `blocked(ci_failed)` |
| `reviewRounds` | `verdict_request_changes` (the round reaching the ceiling is accepted) | `blocked(review_exhausted)` |
| `ciWaits` | `ci_timeout` (no attempt cost) | `blocked(ci_timeout)`, never `ci_failed` |

- **Final review**: `ci_green` enters `reviewing` with `lastReviewedAfterFix = (reviewRounds >=
  maxReviewRounds)`; `verdict_request_changes` resets it to false. `review_exhausted` can thus only
  follow a review of the last fix, and `verdict_approve` then leads to `merge_requested`.
- **Conflict**: `conflict_detected` (`ci_wait -> developing`) touches no counter and never blocks.
  Repeated conflicts are not bounded here.
- **Escalation**: `escalate` (`blocked -> escalated`) resets the three counters to 0 and keeps the
  block cause.
- **Idempotence**: `merge_done` on `merged`, `deploy_green` on `deployed_staging` and `escalate` on
  `escalated` return an equal, deeply frozen copy of the run, no effect, version unchanged,
  without an `expectedVersion` check. Neutral steps (`quota_hit`) do the same; every `effects`
  array is frozen at construction, so a caller cannot corrupt later calls. Any other replay raises `StaleRunError` (stale version) or
  `InvalidRunTransitionError`, so counters are never counted twice.
- **Resume**: `startRun` with both `branch` and `pullRequest` creates a `ci_wait` run (version 0).
  `canRestartDevelopment(run)` is false when both are set. A persisted `leased` run with a branch
  and a PR refuses `worktree_ready` and `resumePoint` with `ResumeRequiredError(ticket, branch,
  pullRequest)`; a fix loop (`developing` with a PR) stays normal.

| Incident (annexe C §C.5) | Named test (`test/run-incidents.test.ts`) |
|---|---|
| 11 CI timeout is not a failure | `incident-11-ci-timeout-is-not-a-failure` |
| 12 conflict costs no review round | `incident-12-conflict-costs-no-review-round` |
| 13 last fix reviewed before exhaustion | `incident-13-last-fix-reviewed-before-exhaustion` |
| 17 pushed branch never restarts development | `incident-17-pushed-branch-never-restarts-development` |
| 18 empty diff is `no_output` with git output | `incident-18-empty-diff-is-no_output-with-git-output` |

- **Input validation**: `startRun` requires a non-empty `ticket`, `attempts` and `reviewRounds`
  as integers >= 0, and non-empty `branch`/`pullRequest` when present (`InvalidRunEventError`).
  Events must carry their payload: `worktree_ready.branch` and `pr_opened.pullRequest` non-empty
  strings, `dev_done.diffEmpty` and `remoteBranchExists` booleans, `expectedVersion` an integer
  >= 0. Errors never echo the faulty value; `InvalidRunStateError.value` is bounded to 32 characters.
  `worktree_ready` cannot replace an already set branch with another one (incident 17).
- **Known gaps** (documented; the runner tickets that owned them are cancelled, lot 12c decides when
  it connects the machine to `ticket.progress`):
  - A caller MUST always pass `expectedVersion` for events that count (`ci_timeout`, `ci_red`,
    `gates_red`, `verdict_request_changes`): without it a replay doubles the counter. The type does
    not make it mandatory.
  - `lastReviewedAfterFix` is informative: the machine does not refuse `verdict_approve` on it.
  - Conflicts are accepted only in `ci_wait` (no `conflict_detected` in `reviewing` or
    `merge_requested`), repeated conflicts are unbounded, and a late `merge_done` on
    `deployed_staging` is refused.
  - Raw git output must be redacted upstream before entering `Run.blocked` or `notify`.
- **Dependencies**: none at runtime since TK-130; the package imports only its own files.

## Rules catalog (TK-71 lot A, `packages/rules`)
A **catalog** is a versioned set of engineering rules and the profiles that group them. The
input is JSON in snake_case (`schema_version`, `catalog_version`, `protected_rule_ids`); the
parsed value is camelCase (`schemaVersion`, `catalogVersion`, `protectedRuleIds`). Every object
is strict: an unknown key is refused.

- **Profile** (`profiles{id}`): `kind` in `global | language | domain | infrastructure |
  business | standard`, and a `description`.
- **Rule**: `id` (`^[a-z0-9]+(\.[a-z0-9-]+)+$`), `title`, `description`, `profiles` (at least
  one, each an existing profile), `agents` (at least one, no duplicate, among the 8 roles
  `product-owner`, `analyst`, `designer`, `developer`, `test-writer`, `qa-reviewer`,
  `tech-lead`, `doc-writer`), `severity` (`blocking | advisory`), `protected` (default
  `false`), `enforcement`.
- **Enforcement** (how a rule is checked): `gate` (`adapter`, optional `command`: a tool
  decides), `evidence` (`evidence`: the stage artifact must cite proof) or `instruction`
  (guidance only).
- **Protected rules**: `protected_rule_ids` must equal exactly the set of rules with
  `protected: true`, each id must exist, and a protected rule is always `blocking`.
  The shipped catalog protects `global.secrets`, `global.dependency-integrity`,
  `security.authorization` and `privacy.sensitive-logging`.
- A catalog has at least one rule and one profile, unique rule ids and `schema_version` 1.

`parseCatalog(json)` never throws and returns `{ ok: true, value }` or
`{ ok: false, error: { code, message, path? } }`. Checks run in this order: size, JSON,
version, protected flag and enforcement per rule (raw document), zod shape, then ids,
profiles and the protected set. The first failure wins; `path` is dotted (`rules.3.id`).

| Code | Cause | Typical `path` |
|---|---|---|
| `catalog.too-large` | more than 1 MiB (1 048 576 UTF-8 bytes) | none |
| `catalog.invalid-json` | not parseable JSON | none |
| `catalog.invalid-shape` | schema violation (type, empty list, unknown key, unknown severity or role, protected rule not blocking) | `rules.1.agents` |
| `catalog.unknown-version` | `schema_version` is not 1 | `schema_version` |
| `catalog.duplicate-id` | second occurrence of a rule id | `rules.3.id` |
| `catalog.missing-enforcement` | rule without `enforcement` | `rules.1.enforcement` |
| `catalog.unknown-enforcement` | `enforcement.kind` outside `gate | evidence | instruction` | `rules.1.enforcement.kind` |
| `catalog.unknown-profile` | rule references an undefined profile | `rules.1.profiles.1` |
| `catalog.unknown-protected-id` | `protected_rule_ids` entry matches no rule | `protected_rule_ids.1` |
| `catalog.protected-mismatch` | a rule's `protected` flag and `protected_rule_ids` disagree | `rules.1.protected` |

A protected rule that is not listed is reported as `protected-mismatch` (raw check) before the
shape check can call it `invalid-shape`.

## Rules composition (TK-71 lot B, `packages/rules`)
`resolveEffectiveRules({ catalog, layers, role, path, now, profiles?, packages? })` returns
`{ ok: true, value: Resolution }` or `{ ok: false, error: RulesError }`; it never throws.

- **Layer** (`RuleLayer`, camelCase, strict): `level` (`organization | group | project`),
  optional `author`, `profiles` (declared, never deduced), `add` (rules, with optional `paths`,
  `excludePaths`, `replaces`), `override`, `waivers`, `lock` (ids). Levels rank
  organization < group < project; the array order has no effect and a level appears once
  (`layer.duplicate-level`). A layer at level `catalog` or unknown has no right to override:
  `layer.invalid-level` (an error, not a conflict).
- **Override**: `ruleId`, `author`, `justification` (all required), optional `expires`, and at
  least one effect among `severity`, `enforcement`, `disabled`, `agents` (non-empty),
  `excludePaths`, `protected`. Weakening a rule that is not locked is allowed and traced
  (`overridden`; `hardened` when it only strengthens). `isWeaker` ranks `gate > evidence >
  instruction` and `blocking > advisory`; one weaker axis is enough. `protected: true` has no
  effect: locking goes through `lock`.
- **Waiver** (derogation, section 17.2): `ruleId`, `file` (path or pattern), `author`,
  `justification`, `expires` (mandatory). It removes the rule for matching paths only and is
  listed in `Resolution.waivers` with its `level`; it is never applied to a locked rule.
- **Expiry**: `YYYY-MM-DD`, valid up to and including `now`'s day (`now` is a date or an ISO
  date-time). An expired override or waiver is ignored and reported as `expired`.
- **Locked rule**: protected in the catalog (flag or `protectedRuleIds`), added with
  `protected: true`, or listed in the `lock` of a higher level. The lock binds strictly lower
  levels, only ever tightens, and is traced (`locked`). A lower level that tries to disable,
  weaken severity or enforcement, drop an agent, add `excludePaths`, unlock
  (`protected: false`), waive, re-add the id or `replaces` it gets a `Conflict` with reason
  `locked`. The whole override is rejected, the rule stays strictly unchanged (trace included)
  and the other changes of the layer still apply. Strengthening stays allowed.
- **Collision**: adding an existing, unlocked id without `replaces` fails with `layer.collision`.
- **Profiles**: `core` + the root selection, or that of the package with the longest path
  prefix + profiles declared by layers; unique and sorted. An unknown profile in a selection is
  `resolve.unknown-profile`; an unknown profile declared by a layer is a `unknown-profile`
  conflict (`attempted: "profile"`).

**Conflict** `{ ruleId, level, attempted, reason }`: `reason` in `locked`, `unknown-rule`,
`unknown-profile`, `expired`; `attempted` in `disable`, `severity`, `enforcement`, `agents`,
`exclude-paths`, `unlock`, `waiver`, `re-add`, `replace`, `override`, `lock`, `profile`.
Sorted by level rank, then `ruleId`, then `attempted`.

**Resolution** (JSON-serialisable, deep-frozen, never aliasing the input): `catalogVersion`,
`role`, `path` (normalised), `profiles`, `rules` (`EffectiveRule` = rule + `origin`, `locked`,
`paths`, `excludePaths`, `trace`; sorted by id), `conflicts`, `disabled` (overrides that
disabled a rule, sorted by `ruleId`), `waivers`. Only rules matching the active profiles, the
role and the path scope appear.

| Code | Cause | Typical `path` |
|---|---|---|
| `layer.invalid-shape` | schema violation, unknown key, override without effect | `override.0.author` |
| `layer.invalid-level` | level `catalog` or unknown | `level` |
| `layer.duplicate-level` | two layers at the same level | `1.level` |
| `layer.collision` | added id already taken, no `replaces` | `add.node.esm` |
| `layer.invalid-pattern` | pattern with `..`, absolute, `\` or empty | `add.0.paths.0` |
| `waiver.missing-expires` | waiver without `expires` | `waivers.0.expires` |
| `waiver.invalid-expires` | `expires` is not a real `YYYY-MM-DD` day (also for overrides) | `override.0.expires` |
| `resolve.invalid-role` / `invalid-path` / `invalid-now` | invalid input | `role`, `path`, `now` |
| `resolve.unknown-profile` | unknown profile in the root or a package selection | `profiles.0` |

**Matcher (D6)**: `*` inside one segment, a `**` segment matches 0..n segments, anything else is
literal and case-sensitive; dotfiles are matched; no `?`, no `[]`. A pattern without wildcard
covers the path and its descendants. An invalid pattern or path (`..`, absolute, `\`, NUL)
never matches. The catalog of koklo is the source of truth (D5): no automatic synchronisation
with Shipyard. `koklo-strict` and `validateEvidence` belong to lot C.

## Profile koklo-strict and evidence verdicts (TK-71 lot C, `packages/rules`)
**Profile.** `koklo-strict` (kind `standard`) groups 16 rules `strict.*` (vision §17.1 to 17.3), all
for `developer`, `qa-reviewer` and `tech-lead`; 15 are `blocking`, `strict.english-code-french-ui`
is `advisory`. It is activated explicitly (layer `profiles`, root or package selection), never
deduced from other profiles or from a role; on a catalog without `withKokloStrict` the root
selection gives `resolve.unknown-profile` and a layer declaration gives `Conflict(unknown-profile)`.

| Group | Rules |
|---|---|
| Locked (`protected`, D3) | `strict.fn-lines` (50), `strict.cognitive-complexity` (15), `strict.no-explicit-any` (`error`), `strict.file-size-source` (300), `strict.file-size-test` (500), `strict.max-params` (4, instruction), `strict.domain-purity`, `strict.conventional-commits` |
| Free (traced override or waiver) | `strict.adr-per-decision`, `strict.waiver-traced` (evidence); `strict.naming-kebab-case`, `strict.thin-controllers`, `strict.typed-errors`, `strict.structured-logs`, `strict.english-code-french-ui` (instructions); `strict.no-dead-code-or-orphan-todo` (gate `check-todo`) |

`Enforcement.params` is an object of finite scalars (number, string, boolean); nesting, `NaN`
and `Infinity` are `catalog.invalid-shape`. For `isWeaker`, on an identical adapter, a higher or
removed `params.max` is weaker; a lower or added one is a hardening. Raising a locked limit is
therefore `Conflict(locked, "enforcement")`; lowering it stays allowed (trace `hardened`).

**Verdicts.** `validateEvidence(resolution, artifact)` returns `{ ok: true, value: EvidenceReport }`
or `{ ok: false, error: { code: "evidence.invalid-shape", path? } }` (no proof text in errors).
The artifact is `{ evidence?: { ruleId, references[] }[], gates?: { ruleId, status: "pass" | "fail" }[] }`.

| Rule kind | Input | Verdict | Reason |
|---|---|---|---|
| `gate` | status `pass` | PASS | `gate-passed` |
| `gate` | status `fail` (worst wins) | FAIL | `gate-failed` |
| `gate` | no result | UNVERIFIED | `gate-not-run` |
| `evidence` | at least one non-blank reference | PASS | `evidence-provided` |
| `evidence` | only empty or blank references | UNVERIFIED | `evidence-incomplete` |
| `evidence` | nothing | UNVERIFIED | `evidence-missing` |

`instruction` rules have no verdict. `overall` is FAIL if a blocking rule is FAIL, else UNVERIFIED
if a blocking rule is UNVERIFIED, else PASS; `canPass = overall === "PASS"`; advisory rules never
block. `unknownRuleIds` lists proven ids absent from the resolution (unknown, out of role,
disabled, instruction), sorted and unique, without effect on verdicts.

**Biome drift.** `checkBiomeLimits(config)` returns `BiomeDrift { ruleId, setting, expected, actual? }`
sorted by `ruleId` for `maxLines` (50), `maxAllowedComplexity` (15) and `noExplicitAny` (`"error"`).

**Open point (tech-lead).** Vision §17.2 allows a `waivers.yaml` waiver on the limits; this package
treats them as locked (`locked` conflict). A waivable limit would be another ticket.

## Persistence and migrations
- Engine: PostgreSQL 17 (Docker Compose locally); Prisma 7 with `prisma.config.ts`.
- The generated client is written to `packages/db/src/generated` (TK-10, previously `packages/db/generated`) and consumed through `@koklo/db` (`createDbClient`); no entity changed in TK-10.
- TK-11 changes no entity: the API session resolver reads `members` (membership of the user in the active organization) through Prisma to build the organization context.
- Migrations live in `packages/db/prisma/migrations/`; the first is `20261027065954_init`.
  **Every migration folder must contain a non-empty `down.sql`** (tested).
- To create one: edit the schema, generate `down.sql` with
  `prisma migrate diff --from-schema prisma/schema.prisma --to-migrations prisma/migrations --script`
  **before** `migrate dev` (first migration: `--to-empty`), then copy it into the new
  folder. Full steps: `packages/db/README.md`.
- Apply with `pnpm db:migrate` (`prisma migrate deploy`). Roll back the latest with
  `pnpm db:rollback`: it runs its `down.sql` through `prisma db execute`, then deletes
  its row from `_prisma_migrations` so it can be re-applied. Rollback is not
  transactional and is meant for development and incident recovery.
- Tests (`packages/db/test/`) run on an ephemeral Postgres 17 (Docker, random host port,
  or `TEST_DATABASE_URL`): `up` -> `down` -> `up`, then `migrate diff --exit-code`
  between the database and `schema.prisma` must be empty; plus snake_case, uuid key and
  timestamp checks.

### Entity index, content hash and deliverable status (TK-100 lot B)
`spec_entities(snapshot_id, kind, spec_id, zone, path, data, content_hash, sort, search)` is the generic index of a snapshot (unique
`(snapshot_id, kind, spec_id)`, CHECK on `kind` and on the hash format). `review_versions(review_id, content_hash)` keeps, one row per
review and append only like `reviews`, the hash of the content a verdict was given on. Target hash: an element is its entity hash;
`rules` is the ordered hash of all `R-*`; `roles` the hash of `domain/roles.yaml`; `deliverable` the hash of all its elements
(`DELIVERABLE_ENTITY_KINDS` of `packages/domain`: Functional = feature, rule, roles, flow; Data = table, relations, fixture;
Architecture = component, archflow, adr; Technical = stack, endpoint, nfr, environments; Security = threat, sensitive,
rights, asvs, security_summary; Design and Quality none yet).
`deliverableStatusOf(facts)` (`packages/domain`) gives the status: `todo` without entity, `revise` when a change request is current,
`validated` when the whole deliverable or every element and block target is validated, `pending` otherwise.

Technical entities (TK-115, zone `technical`): `stack` (sorted by layer then id, title « role : choice »), operations as
`endpoint` rows (title = summary; `spec_endpoints` keeps the REST format only), `nfr` (the worker raises the `nfr` counter) and
one `environments` row for `tech/environments.yaml`. The sections of `tech/cahier-technique/` are never indexed. The Technical
deliverable is also « À revoir » when a component or a decision changed since its last decision (`technicalImpactOf`).

TK-116: operations are sorted by zone then name and requirements by category then id (set when a commit is indexed);
each indexed operation also keeps `champs`, the order of its input and output names in the file. An `endpoint` row is an
operation only if its name is `zone.verb` and it names a component. An operation created without a component gets the
first service of its zone, else the first service, else the first component of the zone, else the first component.
Approving the Technical deliverable requires every choice of the head to be closed (`choices_open`); once validated,
Security (which depends on Technical) becomes available. Comment targets `operation` and `requirements` were added to
`comment_target_kind` (migration `20261127140000_comment_operation_targets`). Requirement coverage is not modelled: it
comes with the Quality deliverable.

Security entities (TK-117): `threat` (one row per `security/threats/SEC-Txx.yaml`; counter `threat`), `sensitive` (one
row per entry of `security/data.yaml`, identified by its first field), `rights`, `asvs` and `security_summary`
(`DELIVERABLE_ENTITY_KINDS.security`). The `.feature` files of `quality/scenarios/abuse/` and the sections of
`security/dossier/` are never indexed. Pure rules in `packages/schema/src/security/`: rights matrix (absent = no; held
and restricted = restricted; a restriction never grants), validation blockers (high threat without countermeasure,
model field without entry, `personnelle` / `contact` / `sensible` entry without a typed retention), ASVS level
(recommended 2 as soon as personal data is classified, else 1; a human choice wins), client summary (retention card
composed from typed durations only), GDPR registry and generated abuse scenarios.

Migrations `20261127150000_security_entity_kinds` to `20261127200000_project_incident_contacts` (additive, each with a
`down.sql`): the five entity kinds, proposal types `threat`, `sensitive`, `right`, `asvs`, `summary`, launch modes
`threats`, `classify`, `asvs`, `summary`, counter `threat`, comment target `security_summary`, and the tenant table
**`project_incident_contacts`** (`ProjectIncidentContact`: one row per project, `name` 1 to 120, `phone` 1 to 40
characters, `updated_by` without foreign key, `updated_at`; composite key `(organization_id, project_id)`
`ON DELETE CASCADE`). The contact is never written to Git, never sent to the agent.

Derived states shown by the screen and never stored: a threat is to treat without a countermeasure; a data row is
`unclassified` (model field without entry) or `undecided` (`personnelle`, `contact` or `sensible` entry without a typed
retention).

### Upstream impact (TK-100 lot C)
`DELIVERABLE_SOURCES`: Functional reads `idea`; every other deliverable reads its B1 upstream. `staleLivrables(changed)` returns the
transitive dependents of the changed sources in graph order (a changed deliverable is not its own dependent). `ideaPagesDiff(from, to)`
returns `{ added, modified, removed, changedPages }` (sorted page identifiers). A deliverable is stale when it has a decision older than
the latest frozen idea version; one never validated is untouched, and a forced one stays `revise`.
