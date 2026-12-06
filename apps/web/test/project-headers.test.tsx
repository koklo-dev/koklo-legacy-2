import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArchitectureHeader } from "../src/components/architecture-header.tsx";
import { DataHeader } from "../src/components/data-header.tsx";
import { FeaturesHeader } from "../src/components/features-header.tsx";
import { SecurityHeader } from "../src/components/security-header.tsx";
import { TechnicalHeader } from "../src/components/technical-header.tsx";
import { readFeaturesTab } from "../src/lib/features-tab.ts";
import { procedures, resetWebMocks } from "./support/web-mocks.ts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("../src/lib/auth-client.ts", async () => ({
  authClient: (await import("./support/web-mocks.ts")).authClient,
}));
vi.mock("../src/lib/orpc.ts", async () => ({
  orpc: (await import("./support/web-mocks.ts")).orpc,
}));

/** TK-88 (C5, C10) : ProjectHeader sur Cahier fonctionnel ; plus de fil d'Ariane v1. */
const ID = "7d1f6c1e-0b0a-4c55-9d63-1d2f7d6a1b01";
const HEAD = {
  commitSha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  indexedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
  counts: { features: 12 },
};

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("FeaturesHeader (Spec · Fonctionnel)", () => {
  const renderHeader = (over: Partial<Parameters<typeof FeaturesHeader>[0]> = {}) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <FeaturesHeader
          projectId={ID}
          name="Portail"
          titleRef={createRef()}
          summary="12 fonctionnalités"
          tabCount={{ value: 12 }}
          tab="features"
          head={HEAD}
          team
          {...over}
        />
      </QueryClientProvider>,
    );

  it("ligne 1 : Portail / Spec / Fonctionnel, le nom du projet est un lien", () => {
    renderHeader();
    const location = screen.getByRole("navigation", { name: "Emplacement" });
    expect(within(location).getByRole("link", { name: "Portail" })).toHaveAttribute(
      "href",
      `/projects/${ID}`,
    );
    expect(location).toHaveTextContent("Spec");
    expect(within(location).getByText("Fonctionnel")).toHaveAttribute("aria-current", "page");
  });

  it("h1 « Cahier fonctionnel » et résumé « 12 fonctionnalités » pour l'équipe", () => {
    renderHeader();
    expect(
      screen.getByRole("heading", { level: 1, name: "Cahier fonctionnel" }),
    ).toBeInTheDocument();
    expect(screen.getByText("12 fonctionnalités")).toBeInTheDocument();
  });

  it("équipe : SHA de 7 caractères et âge de la spec", () => {
    renderHeader();
    expect(screen.getByText("a1b2c3d")).toHaveClass("font-mono");
    expect(screen.getByText(/spec à jour il y a 3 minutes/)).toBeInTheDocument();
  });

  it("client : ni SHA ni résumé", () => {
    renderHeader({ team: false, summary: undefined });
    expect(screen.queryByText("a1b2c3d")).toBeNull();
    expect(screen.queryByText(/fonctionnalités$/)).toBeNull();
    expect(screen.queryByText(/spec à jour/)).toBeNull();
  });

  it("sans lecture de la spec : ni SHA ni résumé, sans trou", () => {
    renderHeader({ head: undefined, summary: undefined, tabCount: undefined });
    expect(screen.queryByText(/spec à jour/)).toBeNull();
    expect(screen.queryByText(/fonctionnalités$/)).toBeNull();
  });

  it("onglets en liens : Fonctionnalités (avec compteur), Règles métier, Rôles et permissions, Parcours", () => {
    renderHeader();
    const tabs = screen.getByRole("navigation", { name: "Sections du cahier fonctionnel" });
    const links = within(tabs).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Fonctionnalités12",
      "Règles métier",
      "Rôles et permissions",
      "Parcours",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      `/projects/${ID}/spec/functional?tab=features`,
      `/projects/${ID}/spec/functional?tab=rules`,
      `/projects/${ID}/spec/functional?tab=roles`,
      `/projects/${ID}/spec/functional?tab=flows`,
    ]);
    expect(links[0]).toHaveAttribute("aria-current", "page");
  });

  it("l'onglet actif suit la prop tab", () => {
    renderHeader({ tab: "roles" });
    const tabs = screen.getByRole("navigation", { name: "Sections du cahier fonctionnel" });
    expect(within(tabs).getByRole("link", { name: /^Rôles et permissions/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(tabs).getByRole("link", { name: /Fonctionnalités/ })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("actions de l'équipe : l'agent dans la zone visuellement première, « Nouvelle fonctionnalité » primaire ; plus de lien de cadrage", () => {
    renderHeader({
      secondaryActions: <button type="button">Proposer avec l'agent</button>,
      primaryAction: <button type="button">Nouvelle fonctionnalité</button>,
    });
    // L'agent est dans la zone visuellement première (order-1), « Nouvelle fonctionnalité » dans la seconde.
    const first = screen.getByRole("button", { name: "Proposer avec l'agent" }).parentElement;
    expect(first).toHaveClass("order-1");
    expect(screen.getByRole("button", { name: /Nouvelle fonctionnalité/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Cadrer avec l'IA/ })).toBeNull();
  });

  it("sans droit d'écriture : aucune action", () => {
    renderHeader();
    expect(screen.queryByRole("button", { name: /Nouvelle fonctionnalité/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Cadrer/ })).toBeNull();
  });

  it.each([
    ["ready", "Prêt"],
    ["generating", "Génération"],
    ["in_progress", "En cours"],
    ["pending", "À valider"],
  ] as const)("statut %s : pastille « %s » à côté du titre", (status, label) => {
    renderHeader({ status });
    expect(screen.getByText(label).closest("[data-slot='deliverable-status']")).toHaveAttribute(
      "data-status",
      status,
    );
  });

  it("onglet Fonctionnalités : « 3 à relire » en pastille pleine pendant la relecture, « … » en génération", () => {
    renderHeader({ tabCount: { value: "3 à relire", tone: "primary" } });
    expect(screen.getByText("3 à relire").className).toContain("bg-primary");
  });

  it("sans statut : aucune pastille de livrable", () => {
    renderHeader();
    expect(document.querySelector("[data-slot='deliverable-status']")).toBeNull();
  });

  it("le titre reçoit la référence de focus", () => {
    const ref = createRef<HTMLHeadingElement>();
    renderHeader({ titleRef: ref });
    expect(ref.current).toBe(screen.getByRole("heading", { level: 1 }));
  });

  it("aucun fil d'Ariane v1", () => {
    renderHeader();
    expect(screen.queryByRole("navigation", { name: /fil d'ariane|breadcrumb/i })).toBeNull();
    expect(screen.queryByText("Koklo")).toBeNull();
  });
});

describe("readFeaturesTab", () => {
  it.each([
    ["", "features"],
    ["?tab=features", "features"],
    ["?tab=rules", "rules"],
    ["?tab=roles&q=x", "roles"],
    ["?tab=flows", "flows"],
    ["?tab=inconnu", "features"],
    ["?tab=", "features"],
    ["?tab=Rules", "features"],
  ])("%s → %s", (search, expected) => {
    expect(readFeaturesTab(search)).toBe(expected);
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

describe("retraits v1 (C10)", () => {
  const SRC = resolve(import.meta.dirname, "../src");

  it("aucun fil d'Ariane v1 dans apps/web/src", () => {
    const offenders = sources(SRC).filter((file) =>
      /Breadcrumb(?:List|Item|Link|Page|Separator)?\b/.test(readFileSync(file, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it.each([
    "components/app-frame.tsx",
    "components/nav-main.tsx",
    "components/nav-projects.tsx",
    "components/projects-frame.tsx",
    "components/team-switcher.tsx",
  ])("%s n'existe plus", (file) => {
    expect(() => statSync(join(SRC, file))).toThrow();
  });

  it("aucune entrée de navigation Kanban, Membres, GitHub ou IA dans la barre", () => {
    const sidebar = sources(join(SRC, "components"))
      .filter((file) => /sidebar/.test(file))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    expect(sidebar).not.toMatch(/url: "\/(kanban|members|github)"|"\/settings\/ai"/);
    expect(sidebar).not.toMatch(/useSidebar|SidebarProvider/);
  });

  it("plus aucun lien interne vers les anciens chemins /github, /members, /projects/<id>/features", () => {
    const offenders = sources(SRC)
      .filter((file) => !/proxy\.ts$|legacy-routes\.ts$|auth-guard\.ts$/.test(file))
      .filter((file) =>
        /href="\/github"|href="\/members"|`\/projects\/\$\{[^}]+\}\/features/.test(
          readFileSync(file, "utf8"),
        ),
      );
    expect(offenders).toEqual([]);
  });
});

/** TK-144 (B901, B906) : l'indicateur de synchronisation et la version affichée des cinq en-têtes de spec. */
describe("indicateur de synchronisation et version des en-têtes de spec", () => {
  const COMMITTED = "c0ffee0123456789abcdef0123456789abcdef01";
  const PENDING_HEAD = { ...HEAD, pending: true, committedSha: COMMITTED };
  const common = { projectId: ID, name: "Portail", titleRef: createRef<HTMLHeadingElement>() };
  const headers = (head: typeof PENDING_HEAD | typeof HEAD | undefined, team = true) => ({
    Fonctionnel: <FeaturesHeader {...common} tab="features" head={head} team={team} />,
    Données: <DataHeader {...common} reviewing={false} tab="tables" head={head} team={team} />,
    Architecture: (
      <ArchitectureHeader {...common} reviewing={false} tab="schema" head={head} team={team} />
    ),
    Technique: <TechnicalHeader {...common} reviewing={false} tab="stack" head={head} />,
    Sécurité: <SecurityHeader {...common} tabs={[]} head={head} />,
  });
  const mount = (node: ReactNode) =>
    render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

  beforeEach(() => {
    resetWebMocks();
    procedures.specHead.mockResolvedValue({ ...HEAD, status: "ready", pending: false });
  });

  for (const name of ["Fonctionnel", "Données", "Architecture", "Technique", "Sécurité"] as const) {
    it(`${name} : l'indicateur « À jour » est dans l'en-tête de l'équipe`, async () => {
      mount(headers(HEAD)[name]);
      expect(await screen.findByText("À jour")).toBeInTheDocument();
    });

    it(`${name} : tant que des lots attendent leur commit, la version est committedSha`, async () => {
      mount(headers(PENDING_HEAD)[name]);
      expect(await screen.findByText(COMMITTED.slice(0, 7))).toBeInTheDocument();
      expect(screen.queryByText(HEAD.commitSha.slice(0, 7))).toBeNull();
    });
  }

  it("pending et committedSha nul : aucune version, ni la révision provisoire", () => {
    mount(headers({ ...HEAD, pending: true, committedSha: null } as never).Fonctionnel);
    expect(screen.queryByText(HEAD.commitSha.slice(0, 7))).toBeNull();
  });

  it("jamais de lien sur une version (révision provisoire non liée)", () => {
    mount(headers(PENDING_HEAD).Fonctionnel);
    expect(screen.queryByRole("link", { name: new RegExp(COMMITTED.slice(0, 7)) })).toBeNull();
  });

  it("client (team faux) : ni version ni indicateur", () => {
    mount(headers(HEAD, false).Fonctionnel);
    expect(screen.queryByText("À jour")).toBeNull();
    expect(screen.queryByText(HEAD.commitSha.slice(0, 7))).toBeNull();
  });
});
