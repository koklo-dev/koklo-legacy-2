import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllFeatureStorage,
  pendingKey,
  readPending,
  savePending,
} from "../src/lib/feature-draft.ts";
import { confirmationText } from "../src/lib/features-region.ts";
import {
  bulkBlockOf,
  bulkGroupsOf,
  bulkOperationsOf,
  bulkRowsOf,
  type CheckState,
  checkStateOf,
  EMPTY_BULK,
  goneCountOf,
  hasBulkInput,
  openChoicesOf,
  pickOption,
  setChecked,
  toggleRows,
} from "../src/lib/stack-bulk.ts";
import { goneChoicesText, stackSavedText } from "../src/lib/technical-labels.ts";
import type { WriteMeta } from "../src/lib/use-feature-submit.ts";
import { PROJECT_ID, stackChoice } from "./support/technical.tsx";

const open = (specId: string, over: Record<string, unknown> = {}) =>
  stackChoice(specId, { status: "open", choice: undefined, ...over }) as unknown as Parameters<
    typeof bulkRowsOf
  >[0][number];

const SMS = open("ST-sms", {
  layer: "external",
  recommended: "Brevo",
  options: ["Brevo", "Twilio"],
});
const PAY = open("ST-paiement", { layer: "services", options: ["Stripe", "Mollie"] });
const PUSH = open("ST-push", { layer: "services", recommended: "FCM", options: ["FCM", "APNs"] });
const CHOICES = [PAY, PUSH, SMS];

const rows = (state = EMPTY_BULK, choices = CHOICES) => bulkRowsOf(choices, state);
const checkedAll = () => setChecked(EMPTY_BULK, rows(), true);

describe("C2 : cases de la sélection groupée", () => {
  it("rien n'est coché à l'ouverture ; la recommandée est présélectionnée", () => {
    expect(rows().map((row) => row.checked)).toEqual([false, false, false]);
    expect(rows().map((row) => row.pick)).toEqual([undefined, "FCM", "Brevo"]);
    expect(hasBulkInput(rows(), EMPTY_BULK)).toBe(false);
  });

  it.each<[string, string[], CheckState]>([
    ["aucun", [], false],
    ["une partie", ["ST-sms"], "indeterminate"],
    ["tous", ["ST-sms", "ST-paiement", "ST-push"], true],
  ])("case à trois états : %s", (_name, ids, expected) => {
    const state = setChecked(
      EMPTY_BULK,
      rows().filter((row) => ids.includes(row.choice.specId)),
      true,
    );
    expect(checkStateOf(rows(state))).toBe(expected);
  });

  it("sans ligne, la case est décochée", () => {
    expect(checkStateOf([])).toBe(false);
  });

  it("clic : tout cocher, sauf si tout l'est (alors décocher)", () => {
    const partial = setChecked(EMPTY_BULK, rows().slice(0, 1), true);
    const all = toggleRows(partial, rows(partial));
    expect(checkStateOf(rows(all))).toBe(true);
    expect(checkStateOf(rows(toggleRows(all, rows(all))))).toBe(false);
  });

  it("une section par couche, dans l'ordre des couches, sans couche vide", () => {
    expect(
      bulkGroupsOf(rows()).map((group) => [group.layer, group.rows.map((r) => r.choice.specId)]),
    ).toEqual([
      ["services", ["ST-paiement", "ST-push"]],
      ["external", ["ST-sms"]],
    ]);
  });

  it("choisir une option ne coche pas, mais compte comme une saisie", () => {
    const state = pickOption(EMPTY_BULK, "ST-sms", "Twilio");
    expect(rows(state)[2]).toMatchObject({ checked: false, pick: "Twilio" });
    expect(hasBulkInput(rows(state), state)).toBe(true);
  });

  it("coché puis décoché : plus aucune saisie", () => {
    const all = checkedAll();
    const none = setChecked(all, rows(all), false);
    expect(hasBulkInput(rows(none), none)).toBe(false);
    expect(hasBulkInput(rows(all), all)).toBe(true);
  });

  it("cocher fige l'option montrée : une nouvelle recommandée ne la remplace pas", () => {
    const state = checkedAll();
    const moved = [PAY, PUSH, { ...SMS, recommended: "Twilio" }];
    expect(rows(state, moved)[2]?.pick).toBe("Brevo");
  });
});

describe("C3 : option absente ou disparue", () => {
  it("sans recommandée : coché sans option, non compté et non envoyé", () => {
    const state = checkedAll();
    expect(rows(state)[0]).toMatchObject({ checked: true, pick: undefined });
    expect(bulkOperationsOf(rows(state)).map((op) => op.specId)).toEqual(["ST-push", "ST-sms"]);
  });

  it("avec une option : envoyé, dans l'ordre de la liste", () => {
    const state = pickOption(checkedAll(), "ST-paiement", "Stripe");
    expect(bulkOperationsOf(rows(state))).toEqual([
      { kind: "stack.update", specId: "ST-paiement", status: "chosen", choice: "Stripe" },
      { kind: "stack.update", specId: "ST-push", status: "chosen", choice: "FCM" },
      { kind: "stack.update", specId: "ST-sms", status: "chosen", choice: "Brevo" },
    ]);
  });

  it("une option hors liste n'est jamais envoyée, recommandée comprise", () => {
    const state = pickOption(checkedAll(), "ST-paiement", "Inconnu");
    const odd = [PAY, { ...PUSH, recommended: "Autre" }];
    expect(bulkOperationsOf(rows(state, [PAY]))).toEqual([]);
    expect(rows(EMPTY_BULK, odd)[1]?.pick).toBeUndefined();
  });

  it("option choisie puis retirée : aucune option, sans repli sur la recommandée", () => {
    const state = checkedAll();
    const moved = [{ ...SMS, options: ["Twilio", "OVHcloud"], recommended: "Twilio" }];
    expect(rows(state, moved)[0]).toMatchObject({ checked: true, pick: undefined });
    expect(bulkOperationsOf(rows(state, moved))).toEqual([]);
  });

  it("seuls les choix à trancher sont proposés", () => {
    const settled = { ...PUSH, status: "chosen" as const, choice: "FCM" };
    expect(openChoicesOf([PAY, settled, SMS]).map((c) => c.specId)).toEqual([
      "ST-paiement",
      "ST-sms",
    ]);
  });

  it("choix cochés disparus : comptés, et la sélection n'est jamais effacée", () => {
    const state = checkedAll();
    expect(goneCountOf(state, CHOICES)).toBe(0);
    expect(goneCountOf(state, [SMS])).toBe(2);
    expect(goneCountOf(state, [])).toBe(3);
    expect(bulkOperationsOf(rows(state, []))).toEqual([]);
    expect(bulkOperationsOf(rows(state))).toHaveLength(2);
    expect(goneChoicesText(1)).toBe(
      "1 choix coché n'est plus à trancher : il ne sera pas enregistré.",
    );
    expect(goneChoicesText(2)).toBe(
      "2 choix cochés ne sont plus à trancher : ils ne seront pas enregistrés.",
    );
  });
});

describe("C5 : raison du bouton désactivé", () => {
  it.each([
    [0, "Cochez au moins un choix avec son option."],
    [1, null],
    [200, null],
    [201, "200 choix au plus par enregistrement : décochez-en 1."],
    [203, "200 choix au plus par enregistrement : décochez-en 3."],
  ])("%i choix à enregistrer", (count, reason) => {
    expect(bulkBlockOf(count)).toBe(reason);
  });
});

const META: WriteMeta = {
  owner: 4301,
  kind: "update",
  title: "2 choix",
  status: "",
  priority: "",
  target: "stack-lot",
  direct: true,
  count: 2,
};

describe("textes à nombre", () => {
  it("accord au pluriel dès 2", () => {
    expect(stackSavedText(1)).toBe("1 choix enregistré");
    expect(stackSavedText(2)).toBe("2 choix enregistrés");
  });

  it("avis de la page : « N choix enregistrés. »", () => {
    expect(confirmationText(META)).toBe("2 choix enregistrés.");
    expect(confirmationText({ ...META, count: 1 })).toBe("1 choix enregistré.");
  });
});

describe("C10 : marqueur de suivi d'un lot de choix", () => {
  const SCOPE = { userId: "u1", organizationId: "o1" };
  const pending = (count?: unknown) =>
    ({
      batchId: "lot-1",
      kind: "update",
      title: "2 choix",
      savedAt: new Date().toISOString(),
      ...(count === undefined ? {} : { count }),
    }) as unknown as Parameters<typeof savePending>[2];

  beforeEach(() => clearAllFeatureStorage());

  it("garde `count` à la relecture", () => {
    savePending(SCOPE, PROJECT_ID, pending(2));
    expect(readPending(SCOPE, PROJECT_ID)).toMatchObject({ batchId: "lot-1", count: 2 });
  });

  it("reste lisible sans `count`", () => {
    savePending(SCOPE, PROJECT_ID, pending());
    expect(readPending(SCOPE, PROJECT_ID)).toMatchObject({ batchId: "lot-1" });
  });

  it.each([0, -1, 1.5, "2", null])("`count` = %j : marqueur refusé et supprimé", (count) => {
    savePending(SCOPE, PROJECT_ID, pending(count));
    expect(readPending(SCOPE, PROJECT_ID)).toBeNull();
    expect(localStorage.getItem(pendingKey(PROJECT_ID))).toBeNull();
  });
});
