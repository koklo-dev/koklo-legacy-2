import { PROPOSAL_SCHEMAS } from "@koklo/schema";
import { describe, expect, it } from "vitest";
import { proposalFormOf } from "../src/components/proposal-forms.tsx";
import { fake } from "./support/proposals.tsx";

/**
 * TK-115m : ouvrir une proposition dans son formulaire puis l'accepter ne perd ni n'invente rien, et une correction
 * reste conforme au schéma de son type.
 */
const SAMPLES: Record<string, Record<string, unknown>> = {
  rule: {
    title: "Créneau unique",
    statement: "Un créneau n'est réservé qu'une fois.",
    type: "workflow",
    example: "Deux clients, un seul gagne.",
    states: ["Libre", "Réservé"],
    features: ["F-001"],
  },
  role: {
    name: "Gérant",
    description: "Gère le salon.",
    permissions: [{ id: "PM-reservation.annuler", restriction: "les siennes" }],
  },
  flow: {
    title: "Réserver",
    actor: "Cliente",
    start: "Page d'accueil",
    steps: ["Choisir un service", "Confirmer"],
    errors: [{ step: 1, text: "Aucun service → message" }],
    features: ["F-001"],
  },
  table: {
    name: "reservations",
    description: "Les réservations.",
    clientSummary: ["La date du rendez-vous."],
    sources: ["F-001"],
    fields: [
      { name: "id", type: "uuid", primaryKey: true },
      { name: "etat", type: "enum", values: ["libre", "pris"] },
      { name: "telephone", type: "texte(20)", personalData: true },
      { name: "motif", type: "texte(200)", constraints: "facultatif", rule: "R-001" },
    ],
  },
  component: {
    name: "API",
    type: "service",
    zone: "Réservation",
    responsibility: "Seule à écrire en base.",
    owns: ["T-reservation"],
    serves: ["F-001"],
    dependsOn: [{ to: "C-base", via: "SQL" }],
    decisions: ["ADR-001"],
    clientSummary: ["Le cœur du produit."],
  },
  archflow: {
    flow: "P-reserver",
    participants: ["C-web", "C-api"],
    messages: [
      { from: "C-web", to: "C-api", text: "Réserver", reply: "Confirmé", error: "Pris" },
      { block: "separator", label: "La veille" },
      {
        block: "alt",
        label: "Annulé",
        messages: [{ from: "C-web", to: "C-api", text: "Annuler" }],
      },
    ],
    features: ["F-001"],
    rules: ["R-001"],
    decisions: ["ADR-001"],
  },
  adr: {
    title: "Monolithe plutôt que services",
    context: "Deux personnes.",
    decision: "Une application.",
    positives: ["Simple"],
    accepted: ["Moins souple"],
    alternatives: [{ name: "Microservices", reason: "Trop lourd" }],
    plain: "Un seul programme.",
    links: ["C-api"],
  },
  stack: {
    role: "E-mails",
    layer: "external",
    components: ["C-mail"],
    status: "open",
    recommended: "Brevo",
    options: ["Brevo", "Resend"],
    criteria: [{ label: "Prix", estimate: true, values: ["≈ 9 €", "≈ 20 €"] }],
    why: "Envois transactionnels.",
    plain: "Le facteur du produit.",
    requirements: [],
    decisions: ["ADR-001"],
  },
  op: {
    name: "reservations.creer",
    type: "write",
    zone: "Réservation",
    component: "C-api",
    summary: "Crée une réservation.",
    permission: "public",
    input: [{ field: "creneau", type: "uuid", constraint: "libre" }],
    output: [],
    errors: [{ code: "PRIS", when: "créneau réservé", rule: "R-001" }],
    rules: ["R-001"],
    features: ["F-001"],
    rateLimit: "10 par minute",
  },
  nfr: {
    category: "performance",
    title: "Réponse rapide",
    target: "p95 < 300 ms",
    statement: "Les lectures répondent vite.",
    verification: "ci_measure",
    verificationDetail: "k6",
    links: ["C-api"],
  },
  env: {
    name: "Recette",
    address: "recette.example",
    hosting: "VPS",
    database: "PostgreSQL",
    data: "anonymized",
    deployment: "merge",
    access: "Équipe",
    variables: [{ name: "DATABASE_URL", usage: "Base" }],
    integrations: [{ service: "E-mails", usage: "Envois", status: "to_choose" }],
  },
  threat: {
    title: "Double réservation",
    surfaces: ["F-001", "api"],
    category: "abuse",
    severity: "high",
    risk: "Un créneau pris deux fois.",
    measures: ["Contrainte unique"],
    verification: "scenario",
    scenario: { when: "deux envois", expected: "un seul accepté" },
    links: [],
  },
  sensitive: {
    data: "Téléphone",
    fields: ["clients.telephone"],
    category: "contact",
    access: ["Gérant"],
    protection: "Chiffré",
    retention: "3 ans après la dernière visite",
  },
  right: { role: "RL-gerant", permission: "PM-reservation.annuler", restriction: "les siennes" },
  asvs: {
    requirement: {
      chapter: "authentication",
      title: "Mots de passe hachés",
      level: 1,
      answer: "Argon2.",
      links: [],
    },
  },
  summary: {
    location: "En France.",
    protection: "Chiffré.",
    access: "L'équipe.",
    signIn: "Par lien.",
    checks: "À chaque changement.",
    incident: "Nous prévenons.",
  },
};

type Kind = keyof typeof PROPOSAL_SCHEMAS;
const formOf = (kind: string, content = SAMPLES[kind] as Record<string, unknown>) => {
  const form = proposalFormOf(fake(1, { kind: kind as never, zone: "Réservation", content }));
  if (!form) throw new Error(`pas de formulaire pour ${kind}`);
  return form;
};

describe("correction d'une proposition (TK-115m)", () => {
  it.each(Object.keys(SAMPLES))("%s : sans correction, le contenu revient tel quel", (kind) => {
    const schema = PROPOSAL_SCHEMAS[kind as Kind];
    expect(schema.safeParse(SAMPLES[kind]).error?.issues).toBeUndefined();
    const form = formOf(kind);
    expect(form.issuesOf(form.start)).toEqual([]);
    const content = form.contentOf(form.start);
    expect(schema.safeParse(content).error?.issues).toBeUndefined();
    expect(content).toEqual(SAMPLES[kind]);
  });

  it.each([
    ["rule", { title: "Autre titre" }, { title: "Autre titre" }],
    ["adr", { title: "Autre", positives: "" }, { title: "Autre", positives: [] }],
    ["nfr", { target: "p95 < 200 ms" }, { target: "p95 < 200 ms", verificationDetail: "k6" }],
    ["env", { access: "" }, { variables: SAMPLES.env?.variables }],
    ["summary", { location: " En Europe. " }, { location: "En Europe." }],
    ["right", { restriction: "toutes" }, { restriction: "toutes", role: "RL-gerant" }],
  ])("%s : la correction reste conforme et garde le reste", (kind, patch, expected) => {
    const form = formOf(kind);
    const content = form.contentOf({ ...form.start, ...patch });
    expect(PROPOSAL_SCHEMAS[kind as Kind].safeParse(content).error?.issues).toBeUndefined();
    expect(content).toMatchObject(expected);
  });

  it("choix : une option ajoutée garde les valeurs connues, la recommandation suit son option", () => {
    const form = formOf("stack");
    const content = form.contentOf({ ...form.start, options: ["Resend", "Postmark"] });
    expect(PROPOSAL_SCHEMAS.stack.safeParse(content).error?.issues).toBeUndefined();
    expect(content.criteria).toEqual([{ label: "Prix", estimate: true, values: ["≈ 20 €", "—"] }]);
    expect(content).not.toHaveProperty("recommended");
    expect(content.decisions).toEqual(["ADR-001"]);
  });

  it("choix tranché à la main : le choix part avec le statut", () => {
    const form = formOf("stack");
    const content = form.contentOf({ ...form.start, status: "chosen", choice: "Resend" });
    expect(PROPOSAL_SCHEMAS.stack.safeParse(content).error?.issues).toBeUndefined();
    expect(content).toMatchObject({ status: "chosen", choice: "Resend" });
  });

  it("limites propres aux propositions, signalées avant l'envoi", () => {
    const stack = formOf("stack");
    const many = { ...stack.start, options: ["a", "b", "c", "d", "e"] };
    expect(stack.issuesOf(many).map((issue) => issue.field)).toContain("options");
    const adr = formOf("adr");
    expect(adr.issuesOf({ ...adr.start, alternatives: "" }).map((i) => i.field)).toEqual([
      "alternatives",
    ]);
  });

  it("sans formulaire : fonctionnalité, section, relations, jeux d'exemple, composant repris", () => {
    for (const kind of ["feature", "criteria", "doc_section", "relations", "fixtures"]) {
      expect(proposalFormOf(fake(1, { kind: kind as never, content: {} }))).toBeNull();
    }
    const taken = { ...SAMPLES.component, specId: "C-api" };
    expect(proposalFormOf(fake(1, { kind: "component" as never, content: taken }))).toBeNull();
  });
});
