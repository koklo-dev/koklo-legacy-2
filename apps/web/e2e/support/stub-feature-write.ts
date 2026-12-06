import type { IncomingMessage } from "node:http";

/**
 * Faux API de l'écriture de la spec (TK-48 / 48e) : `specBatch.submit` et `specBatch.get`. C'est le faux
 * fournisseur des e2e du formulaire de fonctionnalité : aucune requête ne part vers github.com ni vers une base.
 * Piloté par le scénario (`write`) ; l'état d'écriture (version de la spec, fonctionnalités créées ou
 * renommées) est lu par stub-features.ts, si bien que la liste relue après un enregistrement est à jour.
 * Les corps reçus par `submit` et les lots lus par `get` sont consultables par `/__spec-writes`.
 *
 * Contrat 3.21.0 (TK-143) : un lot est `applied` dès qu'il est écrit en tête de travail ; `spec.head` rend alors
 * `pending: true` (la révision est une empreinte provisoire) et `committedSha` (le dernier vrai commit) jusqu'au commit.
 *
 * Modes (`write`) :
 * - `ok` : `submit` répond `applied`, le premier `get` le rend committed ;
 * - `applied` : `submit` répond `applied`, committed à la 3e lecture (l'indicateur montre « Synchronisation… » ~4 s) ;
 * - `queued` : `submit` répond « en attente », `get` répond applied (1re lecture) puis committed (2e) ;
 * - `queuedForever` : le lot reste en attente (dépassement des 60 s) ;
 * - `failedAfterApplied` : le premier lot est `applied` puis `failed` à la 1re lecture (valeur retirée), les suivants
 *   réussissent comme en mode `applied` (« Réessayer ») ; `conflictAfterApplied` : idem, mais le lot est en conflit
 *   (F-001 a changé ailleurs dans la spec) ;
 * - `hold` : `submit` est retenu jusqu'à POST /__release (état « envoi ») ;
 * - `invalid` : 422 SPEC_INVALID avec rapport ; `provider` : 503 ; `forbidden` : 403 ;
 * - `invalid` sur une suppression (48e-2) : 422 SPEC_INVALID dont le diagnostic est une référence (« Le scénario
 *   TS-001 renvoie à F-001 ») qui ne se rattache à aucun champ du formulaire ;
 * - `conflictOnce` : le premier envoi avec `baseSha` répond 409 stale_base et la spec change (nouvelle
 *   version, titre de F-001 modifié), le suivant réussit.
 */
export type WriteMode =
  | "ok"
  | "applied"
  | "queued"
  | "queuedForever"
  | "failedAfterApplied"
  | "conflictAfterApplied"
  | "hold"
  | "invalid"
  | "provider"
  | "forbidden"
  | "conflictOnce";
export type FeatureWriteScenario = { write?: WriteMode };

type Reply = { status: number; body: string };
type Send = (reply: Reply) => void;
const reply = (status: number, body: unknown): Reply => ({ status, body: JSON.stringify(body) });
const typed = (status: number, code: string, data?: unknown): Reply =>
  reply(status, { defined: true, code, message: code, ...(data === undefined ? {} : { data }) });

export const BASE_SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const SHAS = [
  "b2c3d4e5f60718293a4b5c6d7e8f9012345678ab",
  "c3d4e5f60718293a4b5c6d7e8f9012345678abc",
  "d4e5f60718293a4b5c6d7e8f9012345678abcde",
  "e5f60718293a4b5c6d7e8f9012345678abcdef0",
];
const BATCH_ID = "01900000-0000-7000-8000-0000000000d1";
/** Un identifiant par lot (le premier est `BATCH_ID`) : plusieurs lots appliqués se suivent chacun. */
const batchIdOf = (index: number): string =>
  `01900000-0000-7000-8000-${(0xd1 + index).toString(16).padStart(12, "0")}`;

export interface CreatedFeature {
  specId: string;
  title: string;
  status: string;
  priority: string;
  criteriaCount: number;
}
interface Batch {
  id: string;
  status: string;
  commitSha: string | null;
  results: Array<{ position: number; kind: string; specId: string | null }>;
  reads: number;
  body: Record<string, unknown>;
  errorCode?: string;
  /** État de la spec avant le lot : restauré si le lot échoue après `applied` (la valeur est retirée). */
  before: { created: CreatedFeature[]; titles: Record<string, string>; deleted: string[] };
}

let commits = 0;
let created: CreatedFeature[] = [];
let titles: Record<string, string> = {};
let batches: Batch[] = [];
let conflicted = false;
let failedOnce = false;
let deleted: string[] = [];
const journal: unknown[] = [];

export function resetFeatureWrites(): void {
  commits = 0;
  created = [];
  titles = {};
  batches = [];
  conflicted = false;
  failedOnce = false;
  deleted = [];
  tablesCreated.length = 0;
  journal.length = 0;
}
/** Empreinte provisoire de la tête de travail tant que des lots appliqués attendent leur commit (ne désigne aucun commit). */
export const PROVISIONAL_SHA = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";
const committedSha = (): string => (commits === 0 ? BASE_SHA : (SHAS[commits - 1] ?? BASE_SHA));
const hasApplied = (): boolean => batches.some((batch) => batch.status === "applied");
/** Révision de la tête de travail lue par `spec.head` et `spec.getFeature` : l'empreinte tant qu'un lot est appliqué. */
export const currentSha = (): string => (hasApplied() ? PROVISIONAL_SHA : committedSha());
/** `spec.head` 3.21.0 : `pending` et `committedSha` (le dernier commit réel). */
export const headRevision = () => ({
  commitSha: currentSha(),
  pending: hasApplied(),
  committedSha: committedSha(),
});
/** Fonctionnalités supprimées par un lot committed ou en cours (la liste relue et la fiche ne les montrent plus). */
export const deletedFeatures = (): string[] => deleted;
export const createdFeatures = (): CreatedFeature[] => created;
export const renamed = (specId: string): string | undefined => titles[specId];
export const writeCount = (): number =>
  created.length + Object.keys(titles).length + deleted.length;

const nextId = (): string => `F-${String(4 + created.length).padStart(3, "0")}`;

const slugOf = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Tables créées pendant le scénario (`table.create`, TK-107) : la page Données les relit. */
export interface CreatedTable {
  specId: string;
  name: string;
  zone: string;
  description: string;
  sources: string[];
  fields: Array<{
    name: string;
    type: string;
    primaryKey?: boolean;
    constraints?: string;
    personalData?: boolean;
  }>;
}
const tablesCreated: CreatedTable[] = [];
export const createdTables = (): CreatedTable[] => tablesCreated;

function recordTable(op: Record<string, unknown>): string {
  const specId = `T-${slugOf(String(op.name))}`;
  tablesCreated.push({
    specId,
    name: String(op.name),
    zone: String(op.zone),
    description: typeof op.description === "string" ? op.description : "",
    sources: Array.isArray(op.sources) ? (op.sources as string[]) : [],
    fields: Array.isArray(op.fields) ? (op.fields as CreatedTable["fields"]) : [],
  });
  return specId;
}

/** Identifiant attribué à la création d'une règle, d'un rôle, d'un parcours (TK-103), d'une table ou d'un jeu (TK-107). */
function domainCreateId(op: Record<string, unknown>): string | null {
  if (op.kind === "table.create") return recordTable(op);
  if (op.kind === "fixture.create") return `FX-${slugOf(String(op.title))}`;
  if (op.kind === "rule.create") return "R-005";
  if (op.kind === "role.create") return `RL-${slugOf(String(op.name))}`;
  if (op.kind === "flow.create") return `P-${slugOf(String(op.title))}`;
  return null;
}

function applyOne(op: Record<string, unknown>, position: number): Batch["results"][number] {
  const made = domainCreateId(op);
  if (made) return { position, kind: String(op.kind), specId: made };
  if (op.kind === "feature.create") {
    const specId = nextId();
    created.push({
      specId,
      title: String(op.title),
      status: String(op.status ?? "brouillon"),
      priority: String(op.priority),
      criteriaCount: Array.isArray(op.criteria) ? op.criteria.length : 0,
    });
    return { position, kind: "feature.create", specId };
  }
  const specId = String(op.specId);
  if (op.kind === "feature.delete") deleted.push(specId);
  if (typeof op.title === "string") titles[specId] = op.title;
  return { position, kind: String(op.kind), specId };
}

/** Applique toutes les opérations du lot (TK-59 : un lot de N créations), dans l'ordre. */
function apply(body: Record<string, unknown>): Batch["results"] {
  const operations = (body.operations as Array<Record<string, unknown>> | undefined) ?? [];
  return operations.map((op, position) => applyOne(op, position));
}

/** Rapport d'un lot refusé : diagnostics du formulaire (échec) ou élément changé ailleurs (conflit). */
const reportOf = (batch: Batch) => {
  if (batch.status === "conflict") return CONFLICT_REPORT;
  return batch.status === "failed" ? REPORT : null;
};

const batchView = (batch: Batch) => ({
  id: batch.id,
  branch: "main",
  status: batch.status,
  idempotencyKey: String(batch.body.idempotencyKey),
  baseSha: (batch.body.baseSha as string | undefined) ?? null,
  commitSha: batch.commitSha,
  errorCode: batch.errorCode ?? null,
  report: reportOf(batch),
  results: batch.results,
  enqueuedAt: "2026-10-31T12:00:00.000Z",
  committedAt: batch.status === "committed" ? "2026-10-31T12:00:02.000Z" : null,
});

const REPORT = {
  ok: false,
  counts: { error: 2, warning: 0 },
  truncated: false,
  issues: [
    {
      rule: 4,
      code: "unknown_screen",
      severity: "error",
      path: "features/F-004.md",
      pointer: "/screens/0",
      entityId: "S-inconnu",
      message: "L'écran S-inconnu n'existe pas dans la spec.",
    },
    {
      rule: "structure",
      code: "bad_shape",
      severity: "error",
      path: "features/F-004.md",
      pointer: "/schemaVersion",
      message: "La structure du fichier est inattendue.",
    },
  ],
};

/** Conflit après `applied` : F-001 a été modifiée ailleurs dans la spec. */
const CONFLICT_REPORT = {
  ok: false,
  counts: { error: 1, warning: 0 },
  truncated: false,
  issues: [
    {
      rule: "structure",
      code: "changed_elsewhere",
      severity: "error",
      path: ".koklo/features/F-001.yaml",
      pointer: "",
      entityId: "F-001",
      message: "F-001 a changé ailleurs dans la spec.",
    },
  ],
};

/** Refus d'une suppression : une référence (scénario de test) empêche d'effacer la fonctionnalité. */
const REFERENCE_REPORT = {
  ok: false,
  counts: { error: 1, warning: 0 },
  truncated: false,
  issues: [
    {
      rule: 7,
      code: "dangling_reference",
      severity: "error",
      path: "scenarios/TS-001.md",
      pointer: "/features/0",
      entityId: "TS-001",
      message: "Le scénario TS-001 renvoie à F-001, qui n'existerait plus.",
    },
  ],
};

function commit(batch: Batch): void {
  commits += 1;
  batch.status = "committed";
  batch.commitSha = SHAS[commits - 1] ?? BASE_SHA;
}

/** Le lot échoue après `applied` : la spec retrouve son état d'avant (la valeur saisie est retirée). */
function failApplied(batch: Batch, mode: WriteMode): void {
  const conflict = mode === "conflictAfterApplied";
  batch.status = conflict ? "conflict" : "failed";
  batch.errorCode = conflict ? "SPEC_BATCH_CONFLICT" : "SPEC_INVALID";
  created = batch.before.created;
  titles = batch.before.titles;
  deleted = batch.before.deleted;
  failedOnce = true;
}

/** Lectures du lot après lesquelles il est committed, selon le mode (la 1re lecture d'un lot en file l'applique). */
const COMMIT_READS: Partial<Record<WriteMode, number>> = { applied: 3, queued: 2 };

function refusal(mode: WriteMode, body: Record<string, unknown>): Reply | null {
  const op = (body.operations as Array<Record<string, unknown>> | undefined)?.[0];
  if (mode === "invalid") {
    const report = op?.kind === "feature.delete" ? REFERENCE_REPORT : REPORT;
    return typed(422, "SPEC_INVALID", { report });
  }
  if (mode === "provider") return typed(503, "PROVIDER_UNAVAILABLE");
  if (mode === "forbidden") return typed(403, "FORBIDDEN");
  if (mode === "conflictOnce" && !conflicted && body.baseSha) {
    conflicted = true;
    commits += 1; // quelqu'un d'autre a écrit : la version lue change
    titles["F-001"] = "Titre de la spec";
    return typed(409, "SPEC_BATCH_CONFLICT", { reason: "stale_base", batchId: BATCH_ID });
  }
  return null;
}

function readBody(req: IncomingMessage, done: (body: Record<string, unknown>) => void): void {
  let raw = "";
  req.on("data", (chunk) => {
    raw += chunk;
  });
  req.on("end", () => done(JSON.parse(raw || "{}")));
}

interface Handlers {
  mode: WriteMode;
  knownProject: (id: string) => boolean;
  send: Send;
  hold: (release: () => void) => void;
}

function submit(body: Record<string, unknown>, h: Handlers): void {
  journal.push({ kind: "submit", ...body });
  const refused = refusal(h.mode, body);
  if (refused) {
    h.send(refused);
    return;
  }
  const existing = batches.find((b) => b.body.idempotencyKey === body.idempotencyKey);
  const before = { created: [...created], titles: { ...titles }, deleted: [...deleted] };
  const batch: Batch = existing ?? {
    id: batchIdOf(batches.length),
    status: "queued",
    commitSha: null,
    results: apply(body),
    reads: 0,
    body,
    before,
  };
  if (!existing) batches.push(batch);
  const queuedMode = h.mode === "queued" || h.mode === "queuedForever";
  if (!queuedMode && batch.status === "queued") batch.status = "applied";
  const answer = reply(200, batchView(batch));
  if (h.mode === "hold") h.hold(() => h.send(answer));
  else h.send(answer);
}

function settleApplied(batch: Batch, mode: WriteMode): void {
  const refusing = mode === "failedAfterApplied" || mode === "conflictAfterApplied";
  if (refusing && !failedOnce) failApplied(batch, mode);
  else if (batch.reads >= (COMMIT_READS[mode] ?? 1)) commit(batch);
}

function get(id: string, h: Handlers): void {
  const batch = batches.find((b) => b.id === id);
  if (!batch) {
    h.send(typed(404, "NOT_FOUND"));
    return;
  }
  batch.reads += 1;
  journal.push({ kind: "get", batchId: id, read: batch.reads });
  if (h.mode === "queued" && batch.status === "queued") batch.status = "applied";
  else if (batch.status === "applied") settleApplied(batch, h.mode);
  h.send(reply(200, batchView(batch)));
}

const ROUTE = /^\/projects\/([^/]+)\/spec\/batches(?:\/([^/]+))?$/;

export function handleFeatureWrites(req: IncomingMessage, url: URL, h: Handlers): boolean {
  if (url.pathname === "/__spec-writes") {
    h.send(reply(200, journal));
    return true;
  }
  const match = ROUTE.exec(url.pathname);
  if (!match) return false;
  const [, projectId = "", batchId] = match;
  if (!h.knownProject(projectId)) {
    h.send(typed(404, "NOT_FOUND"));
    return true;
  }
  if (req.method === "POST" && !batchId) {
    readBody(req, (body) => submit({ projectId, ...body }, h));
    return true;
  }
  if (req.method === "GET" && batchId) {
    // Lot inconnu d'ici : le faux API de l'Idée (passage au cadrage) peut le connaître.
    if (!batches.some((b) => b.id === batchId)) return false;
    get(batchId, h);
    return true;
  }
  return false;
}
