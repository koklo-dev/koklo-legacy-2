import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  AXE_TAGS,
  CAPTURES_DIR,
  releaseHeld,
  setScenario,
  settle,
  specWritesSeen,
  type Theme,
} from "./support/helpers.ts";
import type { WriteMode } from "./support/stub-feature-write.ts";
import { FEATURE_PROJECT_ID } from "./support/stub-features.ts";

/**
 * TK-144, écriture différée : indicateur de synchronisation, ligne « Enregistrement… », bandeau d'échec
 * (DESIGN.md §5.32, design/screens/S-features.md). Pile locale : faux API (support/stub-feature-write.ts), navigateur
 * réel. Captures dans design/screens/captures/S-features/sync-<état>-<thème>[-mobile].png.
 */
const PATH = `/projects/${FEATURE_PROJECT_ID}/spec/functional`;
const dialogOf = (page: Page) => page.getByRole("dialog");
const ALERT = "1 modification n'a pas pu être enregistrée";

async function scenario(write: WriteMode): Promise<void> {
  await setScenario({ session: true, projects: "data", write });
}

async function create(page: Page, title: string): Promise<void> {
  const dialog = dialogOf(page);
  await dialog.getByRole("textbox", { name: /^Titre\s*obligatoire$/ }).fill(title);
  await dialog
    .getByRole("radiogroup", { name: /^Priorité\s*obligatoire$/ })
    .getByRole("radio", { name: "Importante", exact: true })
    .click();
  await dialog.getByRole("button", { name: /^Enregistrer/ }).click();
}
const submitsSeen = async () => (await specWritesSeen()).filter((entry) => entry.kind === "submit");
const indicator = (page: Page, text: string): Locator =>
  page.locator("[aria-live='polite']").filter({ hasText: new RegExp(`^${text}$`) });

async function arrive(page: Page, theme: Theme, mobile: boolean): Promise<void> {
  await page.addInitScript((dark) => {
    if (sessionStorage.getItem("e2e-storage-cleared")) return;
    sessionStorage.setItem("e2e-storage-cleared", "1");
    localStorage.clear();
    if (dark) localStorage.setItem("koklo-theme", "dark");
  }, theme === "dark");
  if (mobile) await page.setViewportSize({ width: 375, height: 800 });
}
async function capture(page: Page, name: string, theme: Theme, mobile: boolean): Promise<void> {
  await settle(page);
  await page.screenshot({
    path: `${CAPTURES_DIR}/S-features/sync-${name}-${theme}${mobile ? "-mobile" : ""}.png`,
    fullPage: true,
  });
}
async function noAxeViolation(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations, JSON.stringify(results.violations.map((v) => v.id))).toEqual([]);
}

test("écriture sans attente : la modification est visible en moins de 1,5 s, sans rechargement", async ({
  page,
}) => {
  await scenario("applied");
  await page.goto(`${PATH}?edit=F-001`);
  const title = dialogOf(page).getByRole("textbox", { name: /^Titre\s*obligatoire$/ });
  await expect(title).toHaveValue("Connexion par e-mail");
  await title.fill("Connexion sans mot de passe");
  await dialogOf(page)
    .getByRole("button", { name: /^Enregistrer/ })
    .click();
  await expect(page.getByRole("link", { name: "Connexion sans mot de passe" })).toBeVisible({
    timeout: 1_500,
  });
  await expect(dialogOf(page)).toBeHidden();
});

test("dix créations enchaînées sans attendre : dix envois reçus", async ({ page }) => {
  test.setTimeout(90_000);
  await scenario("applied");
  await page.goto(`${PATH}?new=1`);
  for (let index = 1; index <= 10; index += 1) {
    if (index > 1) await page.getByRole("button", { name: "Nouvelle fonctionnalité" }).click();
    await dialogOf(page).waitFor();
    await create(page, `Fonction enchaînée ${index}`);
    await expect(dialogOf(page)).toBeHidden();
  }
  await expect.poll(async () => (await submitsSeen()).length).toBe(10);
});

test("trois états de l'indicateur : Enregistré, Synchronisation avec GitHub…, À jour", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await scenario("applied");
  await page.goto(`${PATH}?new=1`);
  await expect(indicator(page, "À jour")).toBeVisible();
  await create(page, "Notifications par e-mail");
  await expect(indicator(page, "Enregistré")).toBeVisible();
  await expect(indicator(page, "Synchronisation avec GitHub…")).toBeVisible({ timeout: 10_000 });
  await expect(indicator(page, "À jour")).toBeVisible({ timeout: 20_000 });
  expect(await page.locator("[role='status'][aria-live='polite']").count()).toBeLessThanOrEqual(1);
});

async function failOnce(page: Page, write: WriteMode = "failedAfterApplied"): Promise<void> {
  await scenario(write);
  await page.goto(`${PATH}?new=1`);
  await dialogOf(page).waitFor();
  await create(page, "Notifications par e-mail");
}

test("échec : bandeau, valeur retirée, Réessayer renvoie l'entrée, le focus revient au titre", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await failOnce(page);
  const alert = page.getByRole("alert").filter({ hasText: ALERT });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await expect(alert).toContainText("Les valeurs ont été retirées de la spec.");
  await expect(indicator(page, "Non enregistré")).toBeVisible();
  await expect(page.getByRole("link", { name: "Notifications par e-mail" })).toHaveCount(0);
  await alert.getByRole("button", { name: "Réessayer" }).click();
  await expect(alert).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => (await submitsSeen()).length).toBe(2);
  await expect(page.getByRole("heading", { level: 1, name: "Cahier fonctionnel" })).toBeFocused();
});

test("échec : Annuler écarte le lot sans renvoyer", async ({ page }) => {
  test.setTimeout(60_000);
  await failOnce(page);
  const alert = page.getByRole("alert").filter({ hasText: ALERT });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await alert.getByRole("button", { name: "Annuler" }).click();
  await expect(alert).toBeHidden();
  expect(await submitsSeen()).toHaveLength(1);
  await expect(page.getByRole("heading", { level: 1, name: "Cahier fonctionnel" })).toBeFocused();
});

test("échec : au clavier, Tab atteint Réessayer puis Annuler", async ({ page }) => {
  test.setTimeout(60_000);
  await failOnce(page);
  const alert = page.getByRole("alert").filter({ hasText: ALERT });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  const reached: string[] = [];
  for (let press = 0; press < 40 && reached.length < 2; press += 1) {
    await page.keyboard.press("Tab");
    const name = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
    if (name === "Réessayer" || name === "Annuler") reached.push(name);
  }
  expect(reached).toEqual(["Réessayer", "Annuler"]);
});

const STATES: Array<{
  name: string;
  write: WriteMode;
  act: (page: Page) => Promise<void>;
  visible: (page: Page) => Locator;
}> = [
  {
    name: "synced",
    write: "ok",
    act: async (page) => {
      await page.goto(PATH);
    },
    visible: (page) => indicator(page, "À jour"),
  },
  {
    name: "saved",
    write: "applied",
    act: async (page) => {
      await page.goto(`${PATH}?new=1`);
      await dialogOf(page).waitFor();
      await create(page, "Notifications par e-mail");
    },
    visible: (page) => indicator(page, "Enregistré"),
  },
  {
    name: "syncing",
    write: "applied",
    act: async (page) => {
      await page.goto(`${PATH}?new=1`);
      await dialogOf(page).waitFor();
      await create(page, "Notifications par e-mail");
    },
    visible: (page) => indicator(page, "Synchronisation avec GitHub…"),
  },
  {
    name: "pending-row",
    write: "hold",
    act: async (page) => {
      await page.goto(`${PATH}?new=1`);
      await dialogOf(page).waitFor();
      await create(page, "Notifications par e-mail");
      await dialogOf(page)
        .waitFor({ state: "hidden", timeout: 2_000 })
        .catch(() => undefined);
    },
    visible: (page) => page.getByText("Enregistrement…").first(),
  },
  {
    name: "failed",
    write: "failedAfterApplied",
    act: async (page) => {
      await page.goto(`${PATH}?new=1`);
      await dialogOf(page).waitFor();
      await create(page, "Notifications par e-mail");
    },
    visible: (page) => page.getByRole("alert").filter({ hasText: ALERT }),
  },
  {
    name: "conflict",
    write: "conflictAfterApplied",
    act: async (page) => {
      await page.goto(`${PATH}?new=1`);
      await dialogOf(page).waitFor();
      await create(page, "Notifications par e-mail");
    },
    visible: (page) => page.getByRole("alert").getByText(/a changé ailleurs dans la spec/),
  },
];

for (const mobile of [false, true]) {
  for (const theme of ["light", "dark"] as Theme[]) {
    for (const state of STATES) {
      const label = `${state.name} (${theme}${mobile ? ", 375 px" : ""})`;
      test(`S-features sync ${label} : état visible, axe sans violation, capture`, async ({
        page,
      }) => {
        test.setTimeout(60_000);
        await scenario(state.write);
        await arrive(page, theme, mobile);
        await state.act(page);
        await expect(state.visible(page)).toBeVisible({ timeout: 15_000 });
        await expect(page.locator("html")).toHaveClass(
          theme === "dark" ? /dark/ : /^((?!dark).)*$/,
        );
        await capture(page, state.name, theme, mobile);
        await noAxeViolation(page);
        if (mobile) {
          const fits = await page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
          );
          expect(fits).toBe(true);
        }
        await releaseHeld();
      });
    }
  }
}
