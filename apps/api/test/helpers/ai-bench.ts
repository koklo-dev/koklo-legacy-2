import { randomUUID } from "node:crypto";
import type { Role } from "@koklo/contract";
import type { TestDatabase } from "@koklo/db/testing";
import {
  type LlmProvider,
  type LlmProviderId,
  type LlmRequest,
  type LlmResponse,
  type LlmStreamEvent,
  type QualifiedModel,
  revealLlmCredential,
} from "@koklo/domain";
import { FakeLlm } from "@koklo/domain/testing";
import type { INestApplication } from "@nestjs/common";
import type { TestingModuleBuilder } from "@nestjs/testing";
import request from "supertest";
import type { AiLimits } from "../../src/ai/ai-budget.ts";
import { AI_ADAPTERS, AI_CATALOG } from "../../src/ai/ai-tokens.ts";
import { NONCE_SOURCE, type NonceSource } from "../../src/ai/nonce.ts";
import { AgentProposeQueue } from "../../src/queue/agent-propose-queue.ts";
import { SpecWriteQueue } from "../../src/spec-batch/spec-write.queue.ts";
import { createSeededDatabase } from "./app.ts";
import { ENCRYPTION_KEY } from "./installations.ts";
import { ManualClock } from "./leases.ts";
import { makeSentinel } from "./llm-credentials.ts";
import type { Actor } from "./organizations.ts";
import { freezeIdea } from "./proposals.ts";
import type { RepoBench } from "./repo-scene.ts";
import {
  createRepoApp,
  installAuditFailTrigger,
  ProviderHarness,
  TestCredentialsStore,
} from "./repos.ts";
import { createWorld, send, type World } from "./tickets.ts";

/**
 * Banc des tests `ai.*` et `llmCredential.verify` (TK-54b, contrat 0.9.0). Contrat attendu de la
 * production :
 *  - jetons `AI_ADAPTERS` (fabrique d'adaptateur par fournisseur) et `AI_CATALOG` (modèles qualifiés), et
 *    `NONCE_SOURCE` (`src/ai/nonce.ts`, `{ next(): string }`), surchargés ici par `overrideProvider` ; le
 *    moteur `AI_PROVIDER` et ses ports Prisma sont ceux de la production (TK-95) ;
 *  - `AppConfig.ai?: Partial<AiLimits>` ; routes `POST /projects/{projectId}/ai/{features|criteria}`
 *    et `POST /llm-credentials/{provider}/verify` ;
 *  - AUCUN réseau : l'adaptateur est un `FakeLlm` (ou un double de test), le même pour tout fournisseur
 *    sauf ceux déclarés par `useFor`.
 */

/** Double de test : le flux est facultatif (les doubles écrits avant TK-95 n'en ont pas). */
export type TestLlm = Pick<LlmProvider, "id" | "complete"> & Partial<Pick<LlmProvider, "stream">>;

/** Modèle qualifié par fournisseur pour les quatre usages : permet la bascule de secours dans les tests. */
export const TEST_CATALOG: readonly QualifiedModel[] = (
  ["anthropic", "openai", "google", "mistral", "openrouter", "openai_compatible"] as const
).map((provider) => ({
  provider,
  model: provider === "anthropic" ? "claude-sonnet-5-5" : `${provider}-qualifie`.replace("_", "-"),
  usages: ["idea_space", "spec_deliverables", "baseline_summary", "ticket_breakdown"],
  economy: false,
}));
export const PROVIDER = "anthropic";
export const AI_ROUTES = {
  proposeFeatures: (projectId: string) => `/projects/${projectId}/ai/features`,
  proposeCriteria: (projectId: string) => `/projects/${projectId}/ai/criteria`,
  verify: (provider = PROVIDER) => `/llm-credentials/${provider}/verify`,
} as const;
export const AI_ACTIONS = {
  proposeFeatures: "ai.features.propose",
  proposeCriteria: "ai.criteria.propose",
  verify: "llm_credential.verify",
} as const;

/** Limites larges du banc : seuls les tests de quota les resserrent (applications dédiées). */
export const WIDE_LIMITS: AiLimits = {
  maxCallsPerHourOrg: 1000,
  maxCallsPerHourUser: 1000,
  maxVerifyPerHourOrg: 1000,
  maxConcurrentPerOrg: 10,
};

/**
 * File `spec-write` du banc : aucun worker ne tourne ici (il créerait la file pg-boss). Elle retient les lots
 * enfilés, que les tests de l'espace Idée (TK-91) règlent à la main en base.
 */
export class RecordingSpecQueue {
  enqueued: string[] = [];

  enqueue(batch: { id: string }): Promise<void> {
    this.enqueued.push(batch.id);
    return Promise.resolve();
  }
}

/**
 * File `agent-propose` du banc (TK-99a) : aucun worker ne tourne ici. Elle retient les lancements enfilés ;
 * `failNext` simule un pg-boss indisponible.
 */
export class RecordingAgentQueue {
  jobs: { id: string; launchId: string }[] = [];
  failNext = false;

  async enqueue(launch: { id: string }): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("pg-boss indisponible");
    }
    this.jobs.push({ id: launch.id, launchId: launch.id });
  }
}

/** Nonces déterministes, uniques par appel (48 hexadécimaux) ; tout appel de `next()` est compté. */
export class ScriptedNonces implements NonceSource {
  issued: string[] = [];
  private queue: string[] = [];
  private counter = 0;

  push(...nonces: string[]): void {
    this.queue.push(...nonces);
  }

  next(): string {
    const nonce = this.queue.shift() ?? (++this.counter).toString(16).padStart(48, "0");
    this.issued.push(nonce);
    return nonce;
  }

  reset(): void {
    this.issued = [];
    this.queue = [];
    this.counter = 0;
  }
}

/** Fournisseur enregistré sous la clé `anthropic` : délègue au double courant du test. */
export class SwitchableProvider implements LlmProvider {
  readonly id = "anthropic" as const;
  target: TestLlm = new FakeLlm();
  /** Doubles propres à un fournisseur (bascule de secours) ; les autres utilisent `target`. */
  readonly byProvider = new Map<LlmProviderId, TestLlm>();
  /** Clés (déchiffrées) reçues par le double : seule trace de ce que le service a révélé. */
  keysSeen: string[] = [];

  complete(request: LlmRequest): Promise<LlmResponse> {
    this.keysSeen.push(revealLlmCredential(request.credential));
    return this.target.complete(request);
  }

  stream(request: LlmRequest): AsyncIterable<LlmStreamEvent> {
    this.keysSeen.push(revealLlmCredential(request.credential));
    if (this.target.stream === undefined) throw new Error("flux non simulé");
    return this.target.stream(request);
  }

  /** Adaptateur du fournisseur demandé : son double, sinon le double courant. */
  forProvider(id: LlmProviderId): LlmProvider {
    const own = this.byProvider.get(id);
    if (own === undefined) return this;
    return {
      id: this.id,
      complete: (request) => {
        this.keysSeen.push(revealLlmCredential(request.credential));
        return own.complete(request);
      },
      stream: (request) => {
        if (own.stream === undefined) throw new Error("flux non simulé");
        return own.stream(request);
      },
    };
  }
}

/** Double bloquant : `complete` attend `release()`, ce qui permet de mesurer la concurrence. */
export class GatedLlm implements LlmProvider {
  readonly id = "fake" as const;
  started = 0;
  finished = 0;
  /** Appelé au début de chaque `complete` (par exemple pour lire la base en cours d'appel). */
  onCall: ((request: LlmRequest) => Promise<void> | void) | undefined;
  private open: () => void = () => undefined;
  private gate: Promise<void>;

  constructor(private readonly inner: FakeLlm) {
    this.gate = new Promise((resolve) => {
      this.open = resolve;
    });
  }

  stream(request: LlmRequest): AsyncIterable<LlmStreamEvent> {
    return this.inner.stream(request);
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.started += 1;
    try {
      await this.onCall?.(request);
      await this.gate;
      return await this.inner.complete(request);
    } finally {
      this.finished += 1;
    }
  }

  release(): void {
    this.open();
  }

  async untilStarted(count: number): Promise<void> {
    const deadline = Date.now() + 10_000;
    while (this.started < count) {
      if (Date.now() > deadline) throw new Error(`seulement ${this.started} appels démarrés`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

/** Modèle simulé qui répond une sortie valide selon la finalité (scénarios d'audit : jamais le réseau). */
export class PurposeLlm implements LlmProvider {
  readonly id = "fake" as const;

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const replies: Record<string, unknown> = {
      "features-propose": featuresReply(),
      "criteria-propose": criteriaReply(),
      "credential-verify": "OK",
      "idea-chat": "Pour qui est ce produit ?",
      "idea-propose": { proposals: [] },
      "idea-gaps": { items: [] },
      "idea-synthesis": { contentMd: "## Résumé\n\nUne synthèse." },
      "item-prefill": { title: "Annuler une réservation", priority: "must" },
      "proposal-revise": { ...modelFeature({ title: "Proposition révisée" }) },
    };
    const reply = replies[request.trace.purpose];
    return FakeLlm.replying(reply).complete(request);
  }

  stream(request: LlmRequest): AsyncIterable<LlmStreamEvent> {
    return FakeLlm.replying("flux").stream(request);
  }
}

export interface AiBench extends RepoBench {
  provider: SwitchableProvider;
  nonces: ScriptedNonces;
  /** Lots de spec enfilés (aucun worker au banc). */
  queue: RecordingSpecQueue;
  /** Lancements d'agent enfilés (aucun worker au banc, TK-99a). */
  agentQueue: RecordingAgentQueue;
  /** Journaux (niveau info) de l'application principale. */
  lines: string[];
  /** Application sans porte-clés (`KOKLO_ENCRYPTION_KEY` absente). */
  appWithoutKey: INestApplication;
  /** Remplace le double courant ; remis à un `FakeLlm` neuf avant chaque test. */
  use(provider: TestLlm): void;
  /** Double propre à un fournisseur ; remis à zéro avant chaque test. */
  useFor(id: LlmProviderId, provider: TestLlm): void;
  /** Application supplémentaire sur la même base (limites resserrées, autre clé), fermée en fin de fichier. */
  makeApp(over?: {
    limits?: Partial<AiLimits>;
    encryptionKey?: Buffer | null;
    clock?: ManualClock;
    logStream?: { write: (line: string) => void };
    /** Ne surcharge pas `AI_ADAPTERS` ni `AI_CATALOG` : câblage de production. */
    defaultRegistry?: boolean;
  }): Promise<INestApplication>;
}

/**
 * Doubles du banc : nonces déterministes, file `spec-write` muette et, sauf `defaultRegistry` (adaptateurs de
 * production, SDK et `fetch` global, catalogue de lancement), adaptateurs et catalogue de test.
 */
function withDoubles(
  builder: TestingModuleBuilder,
  doubles: {
    nonces: ScriptedNonces;
    queue: RecordingSpecQueue;
    agentQueue: RecordingAgentQueue;
    provider: SwitchableProvider;
  },
  defaultRegistry: boolean,
): TestingModuleBuilder {
  const withNonces = builder
    .overrideProvider(NONCE_SOURCE)
    .useValue(doubles.nonces)
    .overrideProvider(SpecWriteQueue)
    .useValue(doubles.queue)
    .overrideProvider(AgentProposeQueue)
    .useValue(doubles.agentQueue);
  return defaultRegistry
    ? withNonces
    : withNonces
        .overrideProvider(AI_ADAPTERS)
        .useValue((id: LlmProviderId) => doubles.provider.forProvider(id))
        .overrideProvider(AI_CATALOG)
        .useValue({ list: () => TEST_CATALOG });
}

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas d'une même procédure, un test par comportement
export function installAiBench(hooks: {
  beforeAll: (fn: () => Promise<void>, timeout?: number) => void;
  afterAll: (fn: () => Promise<void>, timeout?: number) => void;
  beforeEach: (fn: () => Promise<void>) => void;
}): () => AiBench {
  let bench: AiBench | undefined;
  const extras: INestApplication[] = [];
  hooks.beforeAll(async () => {
    const database = await createSeededDatabase();
    const clock = new ManualClock();
    const harness = await ProviderHarness.create(clock);
    harness.watchTransactions(database);
    await installAuditFailTrigger(database);
    const credentials = new TestCredentialsStore();
    const provider = new SwitchableProvider();
    const nonces = new ScriptedNonces();
    const queue = new RecordingSpecQueue();
    const agentQueue = new RecordingAgentQueue();
    const lines: string[] = [];
    const build = (over: Parameters<AiBench["makeApp"]>[0] = {}) =>
      createRepoApp(database.url, {
        clock: over.clock ?? clock,
        provider: harness.provider,
        credentials,
        ...(over.encryptionKey === null
          ? {}
          : { encryptionKey: over.encryptionKey ?? ENCRYPTION_KEY }),
        logStream: over.logStream ?? { write: (line: string) => void lines.push(line) },
        // Aucun worker sur ce banc : un lot ouvert ne se règle jamais, l'attente de B892 est courte.
        config: { ai: { ...WIDE_LIMITS, ...(over.limits ?? {}) }, specSettledWaitMs: 300 },
        configure: (builder) =>
          withDoubles(
            builder,
            { nonces, queue, agentQueue, provider },
            over.defaultRegistry === true,
          ),
      });
    const app = await build();
    const appWithoutKey = await build({ encryptionKey: null });
    bench = {
      database,
      app,
      appWithoutKey,
      clock,
      harness,
      credentials,
      provider,
      nonces,
      queue,
      agentQueue,
      lines,
      use: (next) => {
        provider.target = next;
      },
      useFor: (id, next) => {
        provider.byProvider.set(id, next);
      },
      makeApp: async (over) => {
        const created = await build(over);
        extras.push(created);
        return created;
      },
    };
  }, 180_000);
  hooks.afterAll(async () => {
    for (const app of extras) await app.close();
    await bench?.app.close();
    await bench?.appWithoutKey.close();
    await bench?.database.dispose();
  }, 60_000);
  hooks.beforeEach(async () => {
    if (!bench) return;
    bench.harness.reset();
    bench.provider.target = new FakeLlm();
    bench.provider.keysSeen = [];
    bench.provider.byProvider.clear();
    bench.nonces.reset();
    bench.queue.enqueued = [];
    bench.agentQueue.jobs = [];
    bench.agentQueue.failNext = false;
    bench.lines.length = 0;
    await bench.database.query("DELETE FROM audit_fail");
  });
  return () => {
    if (!bench) throw new Error("banc de test non initialisé (beforeAll a échoué)");
    return bench;
  };
}

/** Monde avec une clé BYOK `anthropic` posée par l'owner ; `key` est la sentinelle factice. */
export async function keyedWorld(
  b: AiBench,
  options: { defaultModel?: string; app?: INestApplication; freeze?: boolean } = {},
): Promise<{ world: World; key: string }> {
  const world = await createWorld(b.database);
  // `ai.proposeFeatures` lit le dossier figé (idea-vN) : sans version figée, il refuse (422).
  if (options.freeze !== false) await freezeIdea(b.database, world);
  const key = makeSentinel();
  await setKey(options.app ?? b.app, world, key, options.defaultModel);
  return { world, key };
}

export async function setKey(
  app: INestApplication,
  world: World,
  key: string,
  defaultModel?: string,
): Promise<void> {
  const res = await send(app, world.actors.owner.cookie, "put", `/llm-credentials/${PROVIDER}`, {
    provider: PROVIDER,
    apiKey: key,
    ...(defaultModel === undefined ? {} : { defaultModel }),
  });
  if (res.status !== 200) throw new Error(`set : ${JSON.stringify(res.body)}`);
}

/** Dossier figé minimal (`idea-v1`) dont la page « vision » porte `content` : la donnée non fiable que lit `ai.proposeFeatures` (TK-102). */
export async function freezeDossier(
  database: TestDatabase,
  world: { organizationId: string; projectId: string },
  content: string,
): Promise<void> {
  await database.query(
    `INSERT INTO idea_pages (id, organization_id, project_id, slug, title, position, origin, status, content_md, version, updated_at)
     VALUES ($1, $2, $3, 'vision', 'Vision', 1, 'user', 'stable', $4, 1, now())`,
    [randomUUID(), world.organizationId, world.projectId, content],
  );
  await freezeIdea(database, world, 1, { vision: 1 });
}

/** Client HTTP des procédures (cookie de session, en-têtes facultatifs). */
export function aiApi(
  app: INestApplication,
  actor: Pick<Actor, "cookie"> | undefined,
  headers: Record<string, string> = {},
) {
  const post = (path: string, body: Record<string, unknown>) => {
    const req = request(app.getHttpServer()).post(path);
    if (actor?.cookie) req.set("Cookie", actor.cookie);
    for (const [name, value] of Object.entries(headers)) req.set(name, value);
    return req.send(body);
  };
  return {
    proposeFeatures: (projectId: string, over: Record<string, unknown> = {}) =>
      post(AI_ROUTES.proposeFeatures(projectId), {
        projectId,
        ...over,
      }),
    proposeCriteria: (projectId: string, over: Record<string, unknown> = {}) =>
      post(AI_ROUTES.proposeCriteria(projectId), { projectId, specId: "F-001", ...over }),
    verify: (provider = PROVIDER) => post(AI_ROUTES.verify(provider), { provider }),
    raw: post,
  };
}

// --- Réponses simulées du modèle ---
export const STEPS = [
  { type: "etant_donne", text: "un visiteur connecté" },
  { type: "quand", text: "il ouvre la page" },
  { type: "alors", text: "la liste s'affiche" },
] as const;
export const CRITERION = { title: "Affichage de la liste", steps: [...STEPS] };
export const modelFeature = (over: Record<string, unknown> = {}) => ({
  title: "Liste des tickets",
  priority: "should",
  description: "Afficher les tickets du projet.",
  criteria: [CRITERION],
  ...over,
});
export const featuresReply = (...features: Record<string, unknown>[]) => ({
  features: features.length === 0 ? [modelFeature()] : features,
});
export const criteriaReply = (...criteria: Record<string, unknown>[]) => ({
  criteria: criteria.length === 0 ? [CRITERION] : criteria,
});

// --- Lectures de la base ---
export interface AuditLine {
  action: string;
  target_kind: string;
  target_id: string;
  actor_id: string | null;
  occurred_at: Date;
}

export function aiAuditRows(database: TestDatabase, organizationId: string): Promise<AuditLine[]> {
  return database.query<AuditLine>(
    `SELECT action, target_kind, target_id, actor_id, occurred_at FROM audit_log
      WHERE organization_id = $1 AND (action LIKE 'ai.%' OR action = 'llm_credential.verify')
      ORDER BY occurred_at, id`,
    [organizationId],
  );
}

export function allAuditText(database: TestDatabase, organizationId: string): Promise<string> {
  return database
    .query<{ text: string }>("SELECT a::text AS text FROM audit_log a WHERE organization_id = $1", [
      organizationId,
    ])
    .then((rows) => rows.map((row) => row.text).join("\n"));
}

/** Compteurs des tables qu'une proposition ne doit jamais toucher. */
export async function writeCounters(database: TestDatabase, organizationId: string) {
  const one = async (sql: string) =>
    Number((await database.query<{ n: number }>(sql, [organizationId]))[0]?.n ?? -1);
  return {
    batches: await one(
      "SELECT count(*)::int AS n FROM spec_write_batches WHERE organization_id = $1",
    ),
    operations: await one(
      "SELECT count(*)::int AS n FROM spec_write_operations WHERE organization_id = $1",
    ),
    tickets: await one("SELECT count(*)::int AS n FROM tickets WHERE organization_id = $1"),
    features: await one("SELECT count(*)::int AS n FROM spec_features WHERE organization_id = $1"),
    snapshots: await one(
      "SELECT count(*)::int AS n FROM spec_snapshots WHERE organization_id = $1",
    ),
    comments: await one(
      "SELECT count(*)::int AS n FROM ticket_comments WHERE organization_id = $1",
    ),
  };
}

export async function lastUsedAt(
  database: TestDatabase,
  organizationId: string,
): Promise<Date | null> {
  const rows = await database.query<{ last_used_at: Date | null }>(
    "SELECT last_used_at FROM llm_provider_credentials WHERE organization_id = $1",
    [organizationId],
  );
  return rows[0]?.last_used_at ?? null;
}

export async function credentialState(database: TestDatabase, organizationId: string) {
  const rows = await database.query<{
    id: string;
    invalidated_at: Date | null;
    last_used_at: Date | null;
  }>(
    "SELECT id, invalidated_at, last_used_at FROM llm_provider_credentials WHERE organization_id = $1",
    [organizationId],
  );
  return rows[0];
}

/** Ligne d'audit insérée à une date choisie (fenêtre glissante des quotas). */
export async function insertAuditAt(
  database: TestDatabase,
  entry: {
    organizationId: string;
    userId: string;
    action: string;
    targetKind: "project" | "llm_credential";
    targetId: string;
    at: Date;
  },
): Promise<void> {
  await database.query(
    `INSERT INTO audit_log (id, organization_id, actor_kind, actor_id, action, target_kind, target_id, occurred_at)
     VALUES ($1, $2, 'human', $3, $4, $5, $6, $7)`,
    [
      randomUUID(),
      entry.organizationId,
      entry.userId,
      entry.action,
      entry.targetKind,
      entry.targetId,
      entry.at,
    ],
  );
}

export const ROLE_LIST: Role[] = ["owner", "admin", "dev", "designer", "client", "business"];

/** Aplatit une valeur (clés, valeurs, `cause`, non énumérables) pour y chercher une sentinelle. */
export function flatten(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null || seen.has(value)) return String(value ?? "");
  seen.add(value);
  const own = Reflect.ownKeys(value).map((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return `${String(key)}=${flatten(descriptor?.value, seen)}`;
  });
  return own.join("\n");
}
