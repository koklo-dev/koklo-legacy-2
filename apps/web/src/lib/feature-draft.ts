import { isDraft, isPending, isRecord } from "./feature-draft-schema.ts";
import type { FeatureFormValues } from "./feature-form.ts";

/**
 * Brouillon (7 jours) et marqueur de suivi (24 h) en `localStorage`, sans jamais lever : l'écran fonctionne sans.
 * Ils ne contiennent que la saisie (jamais de jeton ni de secret), portent leur propriétaire (utilisateur et
 * organisation) et sont effacés à la déconnexion ou quand la session se termine. Un contenu d'un autre compte,
 * d'une autre organisation ou mal formé est supprimé à la lecture.
 */
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const DRAFT_PREFIX = "koklo:feature-draft:";
const PENDING_PREFIX = "koklo:feature-pending:";
/** Brouillon de l'ancien Assistant de cadrage (TK-59, retiré en TK-102) : purgé au chargement du cahier et à la fin de session. */
export const FRAMING_DRAFT_PREFIX = "koklo:framing-draft:";
/** Copie locale d'une page de l'espace Idée (TK-89) : même cycle de vie, purgée avec les autres. */
export const IDEA_DRAFT_PREFIX = "koklo:idea-draft:";
/** Lots appliqués suivis par l'indicateur de synchronisation (TK-144) : même cycle de vie, purgés avec les autres. */
export const SYNC_LOTS_PREFIX = "koklo:sync-lots:";

export interface FeatureDraft {
  values: FeatureFormValues;
  /** Valeurs lues à l'ouverture (modification) ; `null` en création. */
  baseline: FeatureFormValues | null;
  /** `commitSha` de la fiche lue à l'ouverture ; `null` en création. */
  baseCommitSha: string | null;
  idempotencyKey: string | null;
  /** Date ISO de la dernière sauvegarde. */
  savedAt: string;
}
export interface PendingSave {
  batchId: string;
  kind: "create" | "update" | "delete";
  specId?: string;
  title: string;
  savedAt: string;
  /** Nombre d'éléments d'un lot enregistré ensemble (TK-115d). */
  count?: number;
  /** Nature d'un lot ; absente : des choix de stack. */
  lot?: "adr";
}

/** Propriétaire des données locales : le compte connecté et son organisation active. */
export interface StorageScope {
  userId: string;
  organizationId: string;
}
type Scope = StorageScope | null;

/** `target` : `new` ou `F-nnn`. */
export const draftKey = (projectId: string, target: string): string =>
  `${DRAFT_PREFIX}${projectId}:${target}`;
export const pendingKey = (projectId: string): string => `${PENDING_PREFIX}${projectId}`;

/** Vrai une fois la session terminée : plus rien n'est écrit (le démontage d'un formulaire ne réécrit pas). */
let sessionEnded = false;

export function writeStored(key: string, value: unknown): boolean {
  if (sessionEnded) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeStored(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // stockage indisponible : rien à effacer
  }
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const owned = (data: Record<string, unknown>, scope: StorageScope): boolean =>
  data.ownerId === scope.userId && data.organizationId === scope.organizationId;

/** Lit un objet JSON valide, non expiré, de ce propriétaire ; sinon `null` et la clé est supprimée. */
export function readStored(
  key: string,
  scope: Scope,
  now: number,
  ttl: number,
  valid: (data: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (!scope) return null;
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const data = parse(raw);
  const savedAt =
    isRecord(data) && typeof data.savedAt === "string" ? Date.parse(data.savedAt) : Number.NaN;
  if (!isRecord(data) || Number.isNaN(savedAt) || now - savedAt > ttl) return discard(key);
  if (!owned(data, scope) || !valid(data)) return discard(key);
  const { ownerId: _owner, organizationId: _organization, ...content } = data;
  return content;
}

function discard(key: string): null {
  removeStored(key);
  return null;
}

export const withOwner = (scope: StorageScope, value: object) => ({
  ...value,
  ownerId: scope.userId,
  organizationId: scope.organizationId,
});

/**
 * Cibles dont l'écriture vient d'aboutir : le démontage du formulaire ne doit pas réécrire leur brouillon (le panneau
 * se ferme dès `applied`, avant que le formulaire ait rendu la phase « écrit »). Levée à la réouverture.
 */
const written = new Set<string>();
export const markWritten = (projectId: string, target: string): void => {
  written.add(draftKey(projectId, target));
};
export const reopenDraft = (projectId: string, target: string): void => {
  written.delete(draftKey(projectId, target));
};
/** Oublie toutes les écritures abouties (changement de session, tests). */
export const resetWrittenMarks = (): void => written.clear();

export const saveDraft = (
  scope: Scope,
  projectId: string,
  target: string,
  draft: FeatureDraft,
): boolean => {
  const key = draftKey(projectId, target);
  return scope && !written.has(key) ? writeStored(key, withOwner(scope, draft)) : false;
};

export const readDraft = (
  scope: Scope,
  projectId: string,
  target: string,
  now: number = Date.now(),
): FeatureDraft | null =>
  readStored(draftKey(projectId, target), scope, now, DRAFT_TTL_MS, isDraft) as FeatureDraft | null;

export const clearDraft = (projectId: string, target: string): void =>
  removeStored(draftKey(projectId, target));

const OWNED_PREFIXES = [
  DRAFT_PREFIX,
  PENDING_PREFIX,
  FRAMING_DRAFT_PREFIX,
  IDEA_DRAFT_PREFIX,
  SYNC_LOTS_PREFIX,
];

function removeWhere(drop: (key: string, data: unknown) => boolean): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      if (!key || !OWNED_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
      if (drop(key, parse(localStorage.getItem(key) ?? ""))) removeStored(key);
    }
  } catch {
    // stockage indisponible : rien à effacer
  }
}

/** Chargement du cahier fonctionnel : les brouillons de l'ancien Assistant de cadrage ne servent plus, ils sont effacés. */
export function purgeFramingDrafts(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.startsWith(FRAMING_DRAFT_PREFIX)) removeStored(key);
  } catch {
    // stockage indisponible : rien à effacer
  }
}

/** Efface tous les brouillons et marqueurs de suivi de l'appareil. */
export function clearAllFeatureStorage(): void {
  removeWhere(() => true);
}

/** Fin de session (déconnexion, session expirée) : tout est effacé et plus rien n'est écrit jusqu'à la suivante. */
export function endFeatureSession(): void {
  sessionEnded = true;
  resetWrittenMarks();
  clearAllFeatureStorage();
}

/** Début de session pour ce compte et cette organisation : le contenu des autres est effacé. */
export function beginFeatureSession(scope: StorageScope): void {
  sessionEnded = false;
  removeWhere((_key, data) => !isRecord(data) || !owned(data, scope));
}

export const savePending = (scope: Scope, projectId: string, pending: PendingSave): boolean =>
  scope ? writeStored(pendingKey(projectId), withOwner(scope, pending)) : false;

export const readPending = (
  scope: Scope,
  projectId: string,
  now: number = Date.now(),
): PendingSave | null =>
  readStored(pendingKey(projectId), scope, now, PENDING_TTL_MS, isPending) as PendingSave | null;

export const clearPending = (projectId: string): void => removeStored(pendingKey(projectId));
