import { type AdrValues, adrValuesOf } from "../lib/architecture-decision.ts";
import { componentValuesOf } from "../lib/component-operations.ts";
import {
  flowValuesOf as businessFlowValuesOf,
  roleValuesOf,
  ruleValuesOf,
} from "../lib/domain-operations.ts";
import type { FormIssue } from "../lib/feature-form.ts";
import { flowValuesOf as archflowValuesOf } from "../lib/flow-operations.ts";
import {
  type Content,
  criteriaOf,
  fieldsOfOperation,
  mergeContent,
  records,
  str,
  strings,
} from "../lib/proposal-content-merge.ts";
import { retentionOf } from "../lib/proposal-security.ts";
import type { ProposalOutput } from "../lib/proposal-types.ts";
import { sensitiveValuesOf, threatValuesOf } from "../lib/security-operations.ts";
import { tableValuesOf } from "../lib/table-operations.ts";
import { nfrValuesOf, operationValuesOf } from "../lib/technical-api-forms.ts";
import {
  environmentValuesOf,
  type StackValues,
  stackValuesOf,
} from "../lib/technical-operations.ts";
import { COMPONENT_FORM } from "./architecture-component-sheet.tsx";
import { DECISION_FORM } from "./architecture-decision-sheet.tsx";
import { archflowFormOf } from "./architecture-flow-sheet.tsx";
import { FLOW_FORM } from "./flow-form-sheet.tsx";
import type { FormShell, ProposalForm } from "./proposal-form-sheet.tsx";
import { SECURITY_TEXT_FORMS } from "./proposal-forms-security.tsx";
import { ROLE_FORM } from "./role-form-sheet.tsx";
import { RULE_FORM } from "./rule-form-sheet.tsx";
import { SENSITIVE_FORM } from "./security-sensitive-sheet.tsx";
import { THREAT_FORM } from "./security-threat-sheet.tsx";
import { TABLE_FORM } from "./table-form-sheet.tsx";
import { ENVIRONMENT_FORM } from "./technical-environment-sheet.tsx";
import { NFR_FORM } from "./technical-nfr-sheet.tsx";
import { OPERATION_FORM } from "./technical-operation-sheet.tsx";
import { STACK_FORM } from "./technical-stack-sheet.tsx";

/** La part d'une feuille d'élément que la correction réutilise : sa configuration, sans la lecture ni l'envoi. */
interface Config<V> extends FormShell<V> {
  issuesOf: (values: V, baseline?: V) => FormIssue[];
  operationOf: (values: V) => object | null;
}

interface Spec<V> {
  config: Config<V>;
  /** Saisie de départ, lue de la proposition comme d'un élément enregistré. */
  start: V;
  /** Champs du contenu que le formulaire porte. */
  keys: readonly string[];
  /** Champs du formulaire absents d'une proposition : jamais contrôlés. */
  hidden?: readonly string[];
  /** Contrôles propres au schéma des propositions. */
  extra?: (values: V) => FormIssue[];
  /** Ce que la saisie devient quand elle diffère de l'opération de création. */
  adapt?: (saved: Content, values: V) => Content;
}

function formOf<V>(content: Content, spec: Spec<V>): ProposalForm<V> {
  const { config, start, keys, hidden = [], extra, adapt } = spec;
  return {
    config,
    start,
    editing: typeof content.specId === "string",
    issuesOf: (values) => [
      ...config.issuesOf(values, start).filter((issue) => !hidden.includes(issue.field)),
      ...(extra?.(values) ?? []),
    ],
    contentOf: (values) => {
      const saved = fieldsOfOperation(config.operationOf(values));
      return mergeContent(content, adapt ? adapt(saved, values) : saved, keys);
    },
  };
}

/** Un contenu de proposition lu comme la fiche d'un élément : les lecteurs de saisie n'en lisent que ces champs. */
const read = <I, V>(valuesOf: (item: I) => V, item: Content): V => valuesOf(item as unknown as I);

type Builder = (proposal: ProposalOutput) => ProposalForm<object> | null;

const build = <V extends object>(content: Content, spec: Spec<V>): ProposalForm<object> =>
  formOf(content, spec) as unknown as ProposalForm<object>;

const labelOf = (step: unknown): string => {
  const { label, screen } = step as { label?: string; screen?: string };
  return screen ? `${label} · ${screen}` : str(label);
};

const rule: Builder = ({ content }) =>
  build(content, {
    config: RULE_FORM,
    start: read(ruleValuesOf, {
      ...content,
      type: content.type ?? "contrainte",
      examples: content.example ? [content.example] : [],
      states: strings(content.states),
      features: strings(content.features),
    }),
    keys: ["title", "type", "statement", "example", "states", "features"],
    adapt: (saved) => ({ ...saved, example: strings(saved.examples)[0] }),
  });

const role: Builder = ({ content }) =>
  build(content, {
    config: ROLE_FORM,
    start: read(roleValuesOf, {
      ...content,
      permissions: records(content.permissions).map((p) => ({ ...p, specId: p.id })),
    }),
    keys: ["name", "description", "permissions"],
  });

/** Parcours proposé : acteur « Client » et départ sur la première étape quand l'agent ne les donne pas, comme à l'envoi. */
const flow: Builder = ({ content }) => {
  const labels = strings(content.steps);
  const given = str(content.start).trim();
  const rest = given || labels.length < 2 ? labels : labels.slice(1);
  return build(content, {
    config: FLOW_FORM,
    start: read(businessFlowValuesOf, {
      title: content.title,
      actor: str(content.actor) || "Client",
      start: { label: given || labels[0] || "" },
      steps: rest.map((label) => ({ label })),
      errors: records(content.errors),
      features: strings(content.features),
    }),
    keys: ["title", "actor", "start", "steps", "errors", "features"],
    adapt: (saved) => ({
      ...saved,
      start: labelOf(saved.start),
      steps: records(saved.steps).map(labelOf),
    }),
  });
};

/** La zone est celle de la proposition : le formulaire la reçoit pour son contrôle, sans la montrer. */
const table: Builder = ({ content, zone }) =>
  build(content, {
    config: TABLE_FORM,
    start: read(tableValuesOf, {
      ...content,
      zone,
      description: str(content.description),
      sources: strings(content.sources),
    }),
    keys: ["name", "description", "clientSummary", "sources", "fields"],
    hidden: ["zone"],
  });

/** Un composant repris (`specId`) n'ajoute que des liens à l'envoi : le corriger ici n'aurait pas d'effet. */
const component: Builder = ({ content }) =>
  typeof content.specId === "string"
    ? null
    : build(content, {
        config: COMPONENT_FORM,
        start: read(componentValuesOf, {
          ...content,
          owns: strings(content.owns),
          serves: strings(content.serves),
          dependsOn: records(content.dependsOn),
        }),
        keys: ["name", "type", "zone", "responsibility", "owns", "dependsOn", "serves"],
      });

const flowItem = (message: Content): Content => {
  if (!("block" in message)) return { ...message, kind: "message" };
  return { ...message, kind: message.block };
};

const archflow: Builder = ({ content }) =>
  build(content, {
    config: archflowFormOf("create"),
    start: read(archflowValuesOf, {
      specId: content.flow,
      participants: strings(content.participants).map((id) => ({ id })),
      items: records(content.messages).map(flowItem),
      features: strings(content.features),
      rules: strings(content.rules),
      decisions: strings(content.decisions),
    }),
    keys: ["flow", "participants", "messages", "features", "rules", "decisions"],
  });

const adr: Builder = ({ content }) =>
  build(content, {
    config: DECISION_FORM,
    start: read(adrValuesOf, {
      ...content,
      status: "acceptee",
      consequences: {
        positive: strings(content.positives),
        toAccept: strings(content.accepted),
      },
      alternatives: records(content.alternatives),
      links: strings(content.links),
    }),
    keys: ["title", "context", "decision", "positives", "accepted", "alternatives", "links"],
    extra: (v: AdrValues) =>
      v.alternatives.trim()
        ? []
        : [{ field: "alternatives", message: "Une alternative écartée au moins." }],
  });

const STACK_OPTIONS_MAX = 4;
const STACK_CRITERIA_MAX = 8;

const stack: Builder = ({ content }) =>
  build(content, {
    config: STACK_FORM,
    start: read(stackValuesOf, {
      ...content,
      components: strings(content.components),
      options: strings(content.options),
      criteria: records(content.criteria),
      requirements: strings(content.requirements),
    }),
    keys: [
      "role",
      "components",
      "status",
      "choice",
      "recommended",
      "options",
      "criteria",
      "why",
      "requirements",
    ],
    extra: (v: StackValues) => [
      ...(v.options.length > STACK_OPTIONS_MAX
        ? [{ field: "options", message: `Au plus ${STACK_OPTIONS_MAX} options à comparer.` }]
        : []),
      ...(v.criteria.length > STACK_CRITERIA_MAX
        ? [{ field: "criteria", message: `Au plus ${STACK_CRITERIA_MAX} critères.` }]
        : []),
    ],
    adapt: (saved, v: StackValues) => ({
      ...saved,
      criteria: criteriaOf(content, v.criteria, v.options),
      // La recommandation ne survit pas au retrait de son option.
      recommended: v.options.includes(str(content.recommended)) ? content.recommended : undefined,
    }),
  });

const operation: Builder = ({ content }) =>
  build(content, {
    config: OPERATION_FORM,
    start: read(operationValuesOf, {
      ...content,
      specId: content.name,
      input: records(content.input),
      output: records(content.output),
      errors: records(content.errors),
      rules: strings(content.rules),
      features: strings(content.features),
    }),
    keys: [
      "name",
      "type",
      "zone",
      "summary",
      "permission",
      "input",
      "output",
      "errors",
      "rules",
      "features",
      "rateLimit",
    ],
  });

const nfr: Builder = ({ content }) =>
  build(content, {
    config: NFR_FORM,
    start: read(nfrValuesOf, { ...content, links: strings(content.links) }),
    keys: ["category", "title", "target", "statement", "verification", "links"],
  });

const env: Builder = ({ content }) =>
  build(content, {
    config: ENVIRONMENT_FORM,
    start: read(environmentValuesOf, content),
    keys: ["name", "address", "hosting", "database", "data", "deployment", "access"],
  });

const threat: Builder = ({ content }) =>
  build(content, {
    config: THREAT_FORM,
    start: read(threatValuesOf, {
      ...content,
      surfaces: strings(content.surfaces),
      measures: strings(content.measures),
    }),
    keys: ["title", "category", "severity", "surfaces", "risk", "measures", "verification"],
  });

const sensitive: Builder = ({ content }) =>
  build(content, {
    config: SENSITIVE_FORM,
    start: read(sensitiveValuesOf, {
      ...content,
      fields: strings(content.fields),
      access: strings(content.access),
      retention: retentionOf(content),
    }),
    keys: [
      "data",
      "fields",
      "category",
      "access",
      "protection",
      "retention",
      "retentionSuggestion",
    ],
  });

const BUILDERS: Record<string, Builder> = {
  rule,
  role,
  flow,
  table,
  component,
  archflow,
  adr,
  stack,
  op: operation,
  nfr,
  env,
  threat,
  sensitive,
};

/**
 * Formulaire de correction d'une proposition (TK-115m), `null` quand elle n'en a pas : les fonctionnalités, critères et
 * sections ont leur propre saisie ; les relations et les jeux d'exemple se corrigent après enregistrement.
 */
export function proposalFormOf(proposal: ProposalOutput): ProposalForm<object> | null {
  const text = SECURITY_TEXT_FORMS[proposal.kind];
  if (text) return text(proposal.content);
  return BUILDERS[proposal.kind]?.(proposal) ?? null;
}
