import { screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savePending } from "../src/lib/feature-draft.ts";
import {
  advance,
  appliedBatch,
  batch,
  conflictBatch,
  NEW_SHA,
  NEW_SHORT_SHA,
  queuedBatch,
  submitInputs,
} from "./support/feature-form.tsx";
import { head, inputsOf, SCOPE } from "./support/features.tsx";
import { fake, serveProposals } from "./support/proposals.tsx";
import {
  commitOnSubmit,
  PROJECT_ID,
  renderTechnical,
  serveTechnical,
  stackChoice,
} from "./support/technical.tsx";
import {
  apiError,
  polyfillRadix,
  procedures,
  resetWebMocks,
  specDeliverables,
  watchUrl,
} from "./support/web-mocks.ts";
import { DESKTOP, setViewport } from "./viewport.ts";

vi.mock("next/navigation", async () => {
  const m = await import("./support/web-mocks.ts");
  return {
    useRouter: () => m.router,
    usePathname: () => m.pathname.current,
    useSearchParams: m.useSearchParams,
  };
});
vi.mock("../src/lib/auth-client.ts", async () => ({
  authClient: (await import("./support/web-mocks.ts")).authClient,
}));
vi.mock("../src/lib/orpc.ts", async () => ({
  orpc: (await import("./support/web-mocks.ts")).orpc,
}));

const SECOND = 1000;
const ENTRY = "Trancher plusieurs choix";
const NO_PICK = "Choisissez une option : sans elle, ce choix ne sera pas enregistré.";
const NOTHING = "Cochez au moins un choix avec son option.";
const BEHIND = "La liste se met à jour après la dernière écriture.";
const BUSY = "Un enregistrement est en cours.";
const VALIDATED =
  "Ce livrable est validé : enregistrer cette modification annule sa validation, qui devra être reposée sur la nouvelle version.";

const SMS = stackChoice("ST-sms", {
  role: "Fournisseur SMS",
  layer: "external",
  status: "open",
  choice: undefined,
  recommended: "Brevo",
  components: ["C-sms"],
  options: ["Brevo", "Twilio"],
});
const PAY = stackChoice("ST-paiement", {
  role: "Paiement en ligne",
  layer: "services",
  status: "open",
  choice: undefined,
  options: ["Stripe", "Mollie"],
});
const TWO_OPEN = [stackChoice("ST-api"), PAY, SMS];

let user = userEvent.setup();

beforeEach(() => {
  user = userEvent.setup();
  setViewport(DESKTOP);
  resetWebMocks();
  polyfillRadix();
  watchUrl();
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

const entry = () => screen.findByRole("button", { name: ENTRY }, { timeout: 5000 });
const sheet = () => screen.getByRole("dialog", { name: ENTRY });
const inSheet = () => within(sheet());
const box = (name: RegExp | string) => inSheet().getByRole("checkbox", { name });
const radio = (group: string, name: RegExp) =>
  within(inSheet().getByRole("radiogroup", { name: `Option pour ${group}` })).getByRole("radio", {
    name,
  });
const save = () => inSheet().getByRole("button", { name: /^(Enregistrer|Enregistrement)/ });
const count = (text: string) =>
  waitFor(() => expect(inSheet().getByRole("status")).toHaveTextContent(text));
const listInputs = () =>
  inputsOf(procedures.specTechnicalStackList).filter((input) => input.limit === 100);

/** Page servie, feuille ouverte et liste complète. */
async function openSheet(choices: Parameters<typeof serveTechnical>[1] = { choices: TWO_OPEN }) {
  serveTechnical("owner", choices);
  renderTechnical();
  await user.click(await entry());
  await inSheet().findByRole("checkbox", { name: "Tout sélectionner" });
  await inSheet().findByRole("checkbox", { name: /ST-sms/ });
}

/** Coche les deux choix et donne son option à celui qui n'a pas de recommandation. */
async function pickBoth() {
  await user.click(box("Tout sélectionner"));
  await user.click(radio("Paiement en ligne", /Stripe/));
  await count("2 à enregistrer sur 2");
}

describe("C6 : qui voit « Trancher plusieurs choix »", () => {
  it.each(["owner", "admin", "dev"] as const)("%s : entrée affichée", async (role) => {
    serveTechnical(role, { choices: TWO_OPEN });
    renderTechnical();
    expect(await entry()).toBeEnabled();
  });

  it("designer : aucune entrée", async () => {
    serveTechnical("designer", { choices: TWO_OPEN });
    renderTechnical();
    expect(await screen.findByText("· 2 à trancher")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ENTRY })).toBeNull();
  });

  it.each(["client", "business"] as const)("%s (vue client) : aucune entrée", async (role) => {
    serveTechnical(role, { choices: TWO_OPEN });
    renderTechnical();
    await waitFor(() => expect(procedures.clientSpaceTechnical).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: ENTRY })).toBeNull();
  });

  it("un seul choix à trancher : aucune entrée", async () => {
    serveTechnical("owner", { choices: [stackChoice("ST-api"), SMS] });
    renderTechnical();
    expect(await screen.findByText("· 1 à trancher")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: ENTRY })).toBeNull();
  });

  it("relecture ouverte : aucune entrée", async () => {
    serveTechnical("owner", { choices: TWO_OPEN });
    serveProposals([fake(1, { kind: "stack", title: "Fournisseur SMS", content: {} })]);
    renderTechnical({ search: "view=review&tab=stack" });
    expect(
      await screen.findByRole("group", { name: "Mode relecture" }, { timeout: 5000 }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("· 2 à trancher")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: ENTRY })).toBeNull();
  });

  it("une recherche sans résultat ne retire pas l'entrée", async () => {
    serveTechnical("owner", { choices: TWO_OPEN });
    renderTechnical({ search: "q=zzz" });
    expect(await entry()).toBeEnabled();
  });
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("C1 : un seul enregistrement pour tout le lot", () => {
  it("un appel `specBatch.submit`, N `stack.update`, branche et version lues", async () => {
    await openSheet();
    commitOnSubmit(procedures.specBatchSubmit);
    await pickBoth();
    await user.click(inSheet().getByRole("button", { name: "Enregistrer 2 choix" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(procedures.specBatchSubmit).toHaveBeenCalledTimes(1);
    const [input] = submitInputs();
    expect(input).toMatchObject({
      projectId: PROJECT_ID,
      branch: "main",
      baseSha: head().commitSha,
      operations: [
        { kind: "stack.update", specId: "ST-paiement", status: "chosen", choice: "Stripe" },
        { kind: "stack.update", specId: "ST-sms", status: "chosen", choice: "Brevo" },
      ],
    });
    expect(input).not.toHaveProperty("message");
    expect(listInputs()[0]).toMatchObject({ commitSha: head().commitSha });
    expect(procedures.specTechnicalStackChoose).not.toHaveBeenCalled();
  });

  it("« 2 choix enregistrés » : annonce, avis, toast ; focus au titre", async () => {
    await openSheet();
    commitOnSubmit(procedures.specBatchSubmit);
    await pickBoth();
    await user.click(save());
    expect(
      await screen.findByText(
        `2 choix enregistrés dans la spec · commit ${NEW_SHORT_SHA}`,
        undefined,
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("2 choix enregistrés")).toBeInTheDocument();
    expect(screen.getByText("2 choix enregistrés.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Voir la fiche" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "Cahier technique" })).toHaveFocus(),
    );
  });

  it("Ctrl + Entrée enregistre ; rien ne part tant que le bouton est désactivé", async () => {
    await openSheet();
    commitOnSubmit(procedures.specBatchSubmit);
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(procedures.specBatchSubmit).not.toHaveBeenCalled();
    await user.click(box(/ST-sms/));
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(procedures.specBatchSubmit).toHaveBeenCalledTimes(1));
  });

  it("reprise au rechargement : « N choix enregistrés », sans nouvel envoi", async () => {
    savePending(SCOPE, PROJECT_ID, {
      batchId: batch().id,
      kind: "update",
      title: "2 choix",
      savedAt: new Date().toISOString(),
      count: 2,
    });
    serveTechnical("owner", { choices: TWO_OPEN });
    procedures.specBatchGet.mockResolvedValue(batch());
    procedures.specHead.mockResolvedValue(head({ commitSha: NEW_SHA, counts: { stack: 3 } }));
    renderTechnical();
    expect(
      await screen.findByText(
        `2 choix enregistrés dans la spec · commit ${NEW_SHORT_SHA}`,
        undefined,
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
    expect(procedures.specBatchSubmit).not.toHaveBeenCalled();
  });
});

describe("C2 et C3 : cases et options", () => {
  it("rien coché à l'ouverture, recommandée présélectionnée, sections par couche", async () => {
    await openSheet();
    expect(inSheet().getByText("Cahier technique · 2 choix à trancher")).toBeInTheDocument();
    for (const item of inSheet().getAllByRole("checkbox")) expect(item).not.toBeChecked();
    expect(radio("Fournisseur SMS", /Brevo.*Recommandé/)).toBeChecked();
    for (const option of [/Stripe/, /Mollie/]) {
      expect(radio("Paiement en ligne", option)).not.toBeChecked();
    }
    for (const layer of ["Services et API", "Services externes"]) {
      expect(inSheet().getByRole("region", { name: layer })).toBeInTheDocument();
    }
    expect(inSheet().queryByRole("region", { name: "Applications" })).toBeNull();
    expect(inSheet().queryByRole("heading", { level: 3 })).toBeNull();
    expect(inSheet().queryByRole("checkbox", { name: /ST-api/ })).toBeNull();
    expect(inSheet().queryByRole("checkbox", { name: "Toute la couche Applications" })).toBeNull();
    expect(inSheet().getByText("Pour C-sms")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    expect(save()).toHaveAccessibleDescription(NOTHING);
    await count("0 à enregistrer sur 2");
    expect(inSheet().getAllByRole("status")).toHaveLength(1);
  });

  it("choix, couche et « Tout sélectionner » : trois états", async () => {
    await openSheet();
    await user.click(box(/ST-sms/));
    expect(box("Toute la couche Services externes")).toBeChecked();
    expect(box("Tout sélectionner")).toHaveAttribute("aria-checked", "mixed");
    await user.click(box("Tout sélectionner"));
    expect(box(/ST-paiement/)).toBeChecked();
    expect(box("Tout sélectionner")).toBeChecked();
    await user.click(box("Toute la couche Services et API"));
    expect(box(/ST-paiement/)).not.toBeChecked();
    expect(box("Tout sélectionner")).toHaveAttribute("aria-checked", "mixed");
  });

  it("coché sans option : signalé, non compté ; avec option : compté", async () => {
    await openSheet();
    await user.click(box(/ST-paiement/));
    expect(inSheet().getByText(NO_PICK)).toBeInTheDocument();
    await count("0 à enregistrer sur 2");
    expect(save()).toBeDisabled();
    await user.click(radio("Paiement en ligne", /Mollie/));
    expect(inSheet().queryByText(NO_PICK)).toBeNull();
    await count("1 à enregistrer sur 2");
    expect(inSheet().getByRole("button", { name: "Enregistrer 1 choix" })).toBeEnabled();
  });
});

describe("C4 : toutes les pages de la liste", () => {
  const OPEN_AT = [0, 30, 110];
  const MANY = Array.from({ length: 130 }, (_, index) => {
    const id = `ST-c${String(index).padStart(3, "0")}`;
    return OPEN_AT.includes(index)
      ? stackChoice(id, { role: `Rôle ${index}`, status: "open", choice: undefined })
      : stackChoice(id);
  });

  it("propose les choix à trancher des pages suivantes ; envoi bloqué avant la dernière", async () => {
    serveTechnical("owner", { choices: MANY });
    const pages = procedures.specTechnicalStackList.getMockImplementation() as (
      input: unknown,
    ) => Promise<unknown>;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    procedures.specTechnicalStackList.mockImplementation(async (input: unknown) => {
      if ((input as { cursor?: string }).cursor === "100") await held;
      return pages(input);
    });
    renderTechnical();
    await user.click(await entry());
    await user.click(await inSheet().findByRole("checkbox", { name: /ST-c000/ }));
    expect(inSheet().getByRole("status")).toHaveTextContent("Chargement des choix à trancher…");
    await user.click(radio("Rôle 0", /oRPC/));
    expect(save()).toBeDisabled();
    release();
    await inSheet().findByRole("checkbox", { name: /ST-c110/ });
    expect(box(/ST-c030/)).not.toBeChecked();
    expect(inSheet().queryByRole("checkbox", { name: /ST-c001/ })).toBeNull();
    await waitFor(() => expect(save()).toBeEnabled());
    expect(listInputs()).toEqual([
      { projectId: PROJECT_ID, limit: 100, commitSha: head().commitSha },
      { projectId: PROJECT_ID, limit: 100, commitSha: head().commitSha, cursor: "100" },
    ]);
  });
});

describe("C7 : refus de version", () => {
  const CHOSEN_PAY = { ...PAY, status: "chosen", choice: "Mollie" };

  it("alerte dans la feuille, sélection gardée, « Recharger », envoi avec la nouvelle version", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await openSheet();
    let indexed = head();
    procedures.specHead.mockImplementation(async () => indexed);
    procedures.specBatchSubmit.mockResolvedValueOnce(conflictBatch("stale_base"));
    await pickBoth();
    await user.click(save());
    const alert = await inSheet().findByRole("alert");
    expect(alert).toHaveTextContent("La spec a changé depuis l'affichage de cette page");
    expect(screen.getAllByRole("alert", { hidden: true })).toHaveLength(1);
    expect(save()).toBeDisabled();
    expect(box(/ST-sms/)).toBeChecked();

    // La nouvelle version tranche le paiement et retire « Brevo » des options.
    serveTechnical("owner", {
      choices: [
        CHOSEN_PAY,
        stackChoice("ST-sms", { ...SMS, recommended: "Twilio", options: ["Twilio", "OVHcloud"] }),
      ],
    });
    indexed = head({ commitSha: NEW_SHA });
    procedures.specHead.mockImplementation(async () => indexed);
    await advance(6 * SECOND);
    await user.click(within(alert).getByRole("button", { name: "Recharger" }));
    await waitFor(() => expect(box("Tout sélectionner")).toHaveFocus());
    expect(
      await inSheet().findByText(
        "1 choix coché n'est plus à trancher : il ne sera pas enregistré.",
      ),
    ).toBeInTheDocument();
    expect(box(/ST-sms/)).toBeChecked();
    // L'option choisie n'existe plus : aucune n'est reprise à sa place.
    expect(radio("Fournisseur SMS", /Twilio/)).not.toBeChecked();
    expect(save()).toBeDisabled();
    await user.click(radio("Fournisseur SMS", /OVHcloud/));
    commitOnSubmit(procedures.specBatchSubmit);
    await waitFor(() => expect(save()).toBeEnabled());
    await user.click(save());
    await waitFor(() => expect(procedures.specBatchSubmit).toHaveBeenCalledTimes(2));
    const [first, second] = submitInputs();
    expect(second).toMatchObject({
      baseSha: NEW_SHA,
      operations: [{ specId: "ST-sms", choice: "OVHcloud" }],
    });
    expect(second?.operations).toHaveLength(1);
    expect(second?.idempotencyKey).not.toBe(first?.idempotencyKey);
  });
});

describe("C8 : envoi en cours et index en retard", () => {
  it("commandes désactivées pendant l'envoi, un seul appel", async () => {
    await openSheet();
    procedures.specBatchSubmit.mockImplementation(() => new Promise(() => {}));
    await pickBoth();
    await user.click(save());
    expect(save()).toBeDisabled();
    expect(save()).toHaveTextContent("Enregistrement…");
    for (const item of inSheet().getAllByRole("checkbox")) expect(item).toBeDisabled();
    for (const item of inSheet().getAllByRole("radio")) expect(item).toBeDisabled();
    expect(inSheet().getByRole("list", { name: "Avancement de l'enregistrement" })).toBeVisible();
    await count("Envoi de votre modification…");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(procedures.specBatchSubmit).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("échec après fermeture : l'alerte est sur la page", async () => {
    await openSheet();
    let refuse = (_: unknown) => {};
    procedures.specBatchSubmit.mockImplementation(
      () =>
        new Promise((resolve) => {
          refuse = resolve;
        }),
    );
    await pickBoth();
    await user.click(save());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    refuse(conflictBatch("stale_base"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La spec a changé depuis l'affichage de cette page",
    );
  });

  it("écriture en cours : entrée désactivée avec sa raison ; une fois appliquée, réactivée sans attendre l'index", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    serveTechnical("owner", { choices: TWO_OPEN });
    procedures.specHead.mockImplementation(async () => head());
    procedures.specTechnicalStackChoose.mockResolvedValue(queuedBatch());
    procedures.specBatchGet.mockResolvedValue(queuedBatch());
    renderTechnical();
    expect(await entry()).toBeEnabled();
    await user.click(await screen.findByRole("button", { name: "Choisir Stripe" }));
    await waitFor(async () => expect(await entry()).toBeDisabled());
    expect(await entry()).toHaveAccessibleDescription(BUSY);
    procedures.specBatchGet.mockResolvedValue(appliedBatch());
    await advance(3 * SECOND);
    await waitFor(async () => expect(await entry()).toBeEnabled());
    expect(screen.queryByText(BEHIND)).toBeNull();
  });
});

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("C9 : états de la feuille", () => {
  /** La liste complète (`limit` 100) répond autrement que celle de la page. */
  function serveBulkList(answer: () => Promise<unknown>) {
    serveTechnical("owner", { choices: TWO_OPEN });
    const pages = procedures.specTechnicalStackList.getMockImplementation() as (
      input: unknown,
    ) => Promise<unknown>;
    procedures.specTechnicalStackList.mockImplementation(async (input: unknown) =>
      (input as { limit: number }).limit === 100 ? answer() : pages(input),
    );
    return pages;
  }
  const openBare = async () => {
    renderTechnical();
    await user.click(await entry());
  };

  it("chargement : texte annoncé, envoi désactivé", async () => {
    serveBulkList(() => new Promise(() => {}));
    await openBare();
    expect(inSheet().getByRole("status")).toHaveTextContent("Chargement des choix à trancher…");
    expect(save()).toBeDisabled();
    expect(inSheet().queryByText("Aucun choix à trancher")).toBeNull();
  });

  it("erreur : message et « Réessayer »", async () => {
    const answer = vi.fn(async (): Promise<unknown> => {
      throw apiError("INTERNAL_SERVER_ERROR");
    });
    const pages = serveBulkList(answer);
    await openBare();
    expect(
      await inSheet().findByText("Impossible de charger les choix à trancher"),
    ).toBeInTheDocument();
    expect(save()).toBeDisabled();
    answer.mockImplementation(async () => pages({ limit: 100 }));
    await user.click(inSheet().getByRole("button", { name: "Réessayer" }));
    expect(await inSheet().findByRole("checkbox", { name: /ST-sms/ })).toBeInTheDocument();
  });

  it("vide : « Aucun choix à trancher »", async () => {
    serveBulkList(async () => ({
      items: [stackChoice("ST-api")],
      nextCursor: null,
      previousCursor: null,
      offset: 0,
      total: 1,
      facets: {},
    }));
    await openBare();
    expect(await inSheet().findByText("Aucun choix à trancher")).toBeInTheDocument();
    expect(inSheet().getByText("Tous les choix de cette version sont tranchés.")).toBeVisible();
    expect(save()).toBeDisabled();
  });

  it("cahier validé : avertissement d'annulation de la validation", async () => {
    serveTechnical("owner", { choices: TWO_OPEN });
    procedures.specDeliverables.mockResolvedValue(
      specDeliverables({ status: { technical: "validated" } }),
    );
    await openBare();
    expect(await inSheet().findByText(VALIDATED)).toBeInTheDocument();
  });

  it("cahier à valider : aucun avertissement ; textes de la feuille", async () => {
    await openSheet();
    expect(inSheet().queryByText(VALIDATED)).toBeNull();
    expect(
      inSheet().getByText(
        "Cochez les choix à trancher ensemble : ils sont enregistrés en une seule version de la spec. L'option recommandée est présélectionnée.",
      ),
    ).toBeInTheDocument();
    expect(inSheet().getByText("tech/stack/")).toBeInTheDocument();
    expect(inSheet().getByText(/un seul commit à l'enregistrement/)).toBeInTheDocument();
    expect(inSheet().getByRole("region", { name: "Choix à trancher" })).toBeInTheDocument();
  });

  it("sans saisie, Échap ferme et rend le focus à l'entrée", async () => {
    await openSheet();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(async () => expect(await entry()).toHaveFocus());
  });

  it("avec une saisie : « Fermer sans enregistrer ? », puis rien n'est coché à la réouverture", async () => {
    await openSheet();
    await user.click(box(/ST-sms/));
    await user.click(inSheet().getByRole("button", { name: "Annuler" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Fermer sans enregistrer ?" });
    await user.click(within(confirm).getByRole("button", { name: "Fermer sans enregistrer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(await entry());
    expect(await inSheet().findByRole("checkbox", { name: /ST-sms/ })).not.toBeChecked();
    expect(procedures.specBatchSubmit).not.toHaveBeenCalled();
  });
});
