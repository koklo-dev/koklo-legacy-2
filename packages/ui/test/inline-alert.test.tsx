// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { InlineAlert, type InlineAlertVariant } from "../src/index.ts";

/**
 * TK-87 CA2, cas 2.6 (passation 01 §0.3, DESIGN.md v2 §5.1, 02-design §2.3) : 3 variantes et leurs rôles,
 * icône 18 px, une action facultative, « Détails » contrôlé (aria-expanded, aria-controls), 40 px au moins.
 */
const VARIANTS = [
  ["neutral", "note", "lock"],
  ["warning", "status", "schedule"],
  ["error", "alert", "error"],
  ["revise", "status", "edit_note"],
  ["validated", "status", "check_circle"],
] as const;

const SOLID: ReadonlySet<string> = new Set(["revise", "validated"]);

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("InlineAlert", () => {
  it.each(VARIANTS)("%s : role=%s, icône 18 px décorative, texte", (variant, role, icon) => {
    render(
      <InlineAlert variant={variant} icon={icon}>
        Message de test
      </InlineAlert>,
    );
    const alert = screen.getByRole(role);
    expect(alert).toHaveTextContent("Message de test");
    expect(alert).toHaveAttribute("data-slot", "inline-alert");
    expect(alert).toHaveAttribute("data-variant", variant);
    const svg = alert.querySelector("svg");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("width", "18");
  });

  it.each(VARIANTS)("%s : couleurs d'alerte du jeton, jamais la marque", (variant, role, icon) => {
    render(
      <InlineAlert variant={variant} icon={icon}>
        x
      </InlineAlert>,
    );
    const cls = screen.getByRole(role).className;
    expect(cls).toMatch(new RegExp(SOLID.has(variant) ? `status-${variant}` : `alert-${variant}`));
    expect(cls).not.toMatch(/primary|violet|purple/);
  });

  it("hauteur minimale de 40 px", () => {
    render(
      <InlineAlert variant="neutral" icon="lock">
        x
      </InlineAlert>,
    );
    expect(screen.getByRole("note").className).toMatch(/\bmin-h-(?:10|\[40px\])\b/);
  });

  it("sans action : aucun bouton", () => {
    render(
      <InlineAlert variant="neutral" icon="lock">
        x
      </InlineAlert>,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("action : un bouton texte nommé, qui appelle onClick", async () => {
    const onClick = vi.fn();
    render(
      <InlineAlert variant="warning" icon="schedule" action={{ label: "Annuler", onClick }}>
        Trop de demandes. Nouvel essai possible dans 28 s.
      </InlineAlert>,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("« Détails » : replié par défaut, aria-expanded=false, aria-controls vers une zone absente ou masquée", () => {
    render(
      <InlineAlert variant="neutral" icon="lock" details={<p>Le détail complet.</p>}>
        Votre texte est envoyé à l'agent IA avec la clé de l'organisation.
      </InlineAlert>,
    );
    const toggle = screen.getByRole("button", { name: "Détails" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const controls = toggle.getAttribute("aria-controls");
    expect(controls).toBeTruthy();
    expect(screen.queryByText("Le détail complet.")).not.toBeInTheDocument();
  });

  it("« Détails » : le clic déplie la zone contrôlée, le libellé ne change pas, le focus reste", async () => {
    render(
      <InlineAlert variant="neutral" icon="lock" details={<p>Le détail complet.</p>}>
        Ligne
      </InlineAlert>,
    );
    const toggle = screen.getByRole("button", { name: "Détails" });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(region).not.toBeNull();
    expect(region).toHaveTextContent("Le détail complet.");
    expect(region).toBeVisible();
    expect(toggle).toHaveAccessibleName("Détails");
    expect(toggle).toHaveFocus();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Le détail complet.")).not.toBeInTheDocument();
  });

  it("« Détails » au clavier : Entrée puis Espace", async () => {
    render(
      <InlineAlert variant="neutral" icon="lock" details={<p>Détail</p>}>
        Ligne
      </InlineAlert>,
    );
    await userEvent.tab();
    const toggle = screen.getByRole("button", { name: "Détails" });
    expect(toggle).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("detailsLabel et defaultOpen", () => {
    render(
      <InlineAlert
        variant="neutral"
        icon="lock"
        details={<p>Détail</p>}
        detailsLabel="En savoir plus"
        defaultOpen
      >
        Ligne
      </InlineAlert>,
    );
    expect(screen.getByRole("button", { name: "En savoir plus" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Détail")).toBeVisible();
  });

  it("deux alertes à détail ont des zones d'id distincts", () => {
    render(
      <>
        <InlineAlert variant="neutral" icon="lock" details={<p>A</p>}>
          a
        </InlineAlert>
        <InlineAlert variant="neutral" icon="lock" details={<p>B</p>}>
          b
        </InlineAlert>
      </>,
    );
    const ids = screen
      .getAllByRole("button", { name: "Détails" })
      .map((b) => b.getAttribute("aria-controls"));
    expect(new Set(ids).size).toBe(2);
  });

  it("refuse au type une action et un détail ensemble", () => {
    render(
      // @ts-expect-error action ou details, jamais les deux
      <InlineAlert
        variant="neutral"
        icon="lock"
        action={{ label: "A", onClick: () => undefined }}
        details={<p>D</p>}
      >
        x
      </InlineAlert>,
    );
  });
});

/** TK-139 lot A, cas 5 : tons success et agent, rayon 10, écart 10, actions en boutons. */
const TONES = [
  ["neutral", "note"],
  ["success", "status"],
  ["agent", "status"],
  ["warning", "status"],
  ["error", "alert"],
] as const satisfies ReadonlyArray<readonly [InlineAlertVariant, string]>;

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas, un test par comportement
describe("InlineAlert TK-139", () => {
  it.each(TONES)("ton %s : rôle %s, rayon 10, écart 10", (variant, role) => {
    render(
      <InlineAlert variant={variant} icon="check_circle">
        Message
      </InlineAlert>,
    );
    const alert = screen.getByRole(role);
    expect(alert).toHaveClass("rounded-card");
    expect(alert.firstElementChild).toHaveClass("gap-2.5");
  });

  it("success : jetons --alert-success-*", () => {
    render(
      <InlineAlert variant="success" icon="check_circle">
        Enregistré
      </InlineAlert>,
    );
    expect(screen.getByRole("status")).toHaveClass(
      "border-alert-success-border",
      "bg-alert-success",
      "text-alert-success-foreground",
    );
  });

  it("agent : --diff-bg et bordure pointillée --primary", () => {
    render(
      <InlineAlert variant="agent" icon="wand_stars">
        L'agent propose
      </InlineAlert>,
    );
    expect(screen.getByRole("status")).toHaveClass("border-dashed", "border-primary", "bg-diff-bg");
  });

  it("actions : boutons sm, inherit dans un ton coloré, appelant leur rappel", async () => {
    const onRetry = vi.fn();
    const onCancel = vi.fn();
    render(
      <InlineAlert
        variant="error"
        icon="error"
        actions={[
          { label: "Réessayer", onClick: onRetry },
          { label: "Annuler", onClick: onCancel },
        ]}
      >
        Échec
      </InlineAlert>,
    );
    const retry = screen.getByRole("button", { name: "Réessayer" });
    expect(retry).toHaveClass("h-8", "border-current");
    await userEvent.click(retry);
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("actions : `className` d'une action s'ajoute au bouton (cible de 44 px sous md)", () => {
    render(
      <InlineAlert
        variant="error"
        icon="error"
        actions={[{ label: "Réessayer", onClick: () => {}, className: "max-md:h-11" }]}
      >
        Échec
      </InlineAlert>,
    );
    expect(screen.getByRole("button", { name: "Réessayer" })).toHaveClass("h-8", "max-md:h-11");
  });

  it("actions : sous md la rangée passe à la ligne et les actions occupent toute la largeur sous le texte", () => {
    const { container } = render(
      <InlineAlert
        variant="neutral"
        icon="lock"
        actions={[
          { label: "Revoir", onClick: () => undefined },
          { label: "Passer quand même", onClick: () => undefined },
        ]}
      >
        Il reste 2 questions ouvertes.
      </InlineAlert>,
    );
    const row = container.querySelector('[data-slot="inline-alert"] > div');
    expect(row).toHaveClass("max-md:flex-wrap");
    const group = screen.getByRole("button", { name: "Revoir" }).parentElement;
    expect(group).toHaveClass("max-md:basis-full", "md:shrink-0");
    expect(group).not.toHaveClass("shrink-0");
  });

  it("actions dans le ton neutre : bouton contour", () => {
    render(
      <InlineAlert
        variant="neutral"
        icon="lock"
        actions={[{ label: "Voir", onClick: () => undefined }]}
      >
        x
      </InlineAlert>,
    );
    const button = screen.getByRole("button", { name: "Voir" });
    expect(button).toHaveClass("h-8");
    expect(button).not.toHaveClass("border-current");
  });

  it("refuse au type action et actions ensemble, ou plus de deux actions", () => {
    const a = { label: "A", onClick: () => undefined };
    render(
      // @ts-expect-error action ou actions, jamais les deux
      <InlineAlert variant="neutral" icon="lock" action={a} actions={[a]}>
        x
      </InlineAlert>,
    );
    render(
      // @ts-expect-error au plus deux actions
      <InlineAlert variant="neutral" icon="lock" actions={[a, a, a]}>
        x
      </InlineAlert>,
    );
  });
});

describe("InlineAlert : lecture seule (TK-109, maquette 11 l.160-167)", () => {
  it("role=note, fond et bordure du jeton neutre, icône de 20 px en ton muet, marges 12 14", () => {
    render(
      <InlineAlert variant="readonly" icon="visibility">
        <strong>Lecture seule.</strong> Texte
      </InlineAlert>,
    );
    const alert = screen.getByRole("note");
    expect(alert).toHaveAttribute("data-variant", "readonly");
    expect(alert.className).toMatch(/bg-surface/);
    expect(alert.className).toMatch(/border-border/);
    const svg = alert.querySelector("svg");
    expect(svg).toHaveAttribute("width", "20");
    expect(svg?.getAttribute("class")).toMatch(/text-muted-foreground/);
    expect(alert.firstElementChild?.className).toMatch(/\bpy-3\b/);
    expect(alert.firstElementChild?.className).toMatch(/\bpx-3\.5\b/);
    expect(alert.firstElementChild?.className).toMatch(/\bgap-x-3\.5\b/);
    expect(alert.firstElementChild?.className).toMatch(/\bflex-wrap\b/);
  });
});

describe("InlineAlert actions primaires (13 l.128)", () => {
  it("primary : bouton plein, icône de 18 avant le libellé", () => {
    render(
      <InlineAlert
        variant="warning"
        icon="sync_problem"
        actions={[
          { label: "Voir", onClick: () => undefined },
          { label: "Proposer", onClick: () => undefined, primary: true, icon: "wand_stars" },
        ]}
      >
        Texte
      </InlineAlert>,
    );
    const primary = screen.getByRole("button", { name: "Proposer" });
    expect(primary).toHaveClass("bg-primary");
    expect(primary.querySelector("svg, span")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Voir" })).not.toHaveClass("bg-primary");
  });

  it("neutral : bouton contour sur --background dans un ton coloré (maquette 15 l.143)", () => {
    render(
      <InlineAlert
        variant="warning"
        icon="warning"
        actions={[{ label: "Proposer une parade", onClick: () => undefined, neutral: true }]}
      >
        Texte
      </InlineAlert>,
    );
    const button = screen.getByRole("button", { name: "Proposer une parade" });
    expect(button).toHaveClass("h-8", "border-input", "bg-background", "text-foreground");
    expect(button).not.toHaveClass("border-current", "bg-transparent");
  });

  it("disabled : l'action reste dans l'ordre de lecture, désactivée, sans appeler son rappel (TK-114e)", async () => {
    const onClick = vi.fn();
    render(
      <InlineAlert
        variant="error"
        icon="sync_problem"
        actions={[{ label: "Enregistrement…", onClick, primary: true, disabled: true }]}
      >
        Texte
      </InlineAlert>,
    );
    const button = screen.getByRole("button", { name: "Enregistrement…" });
    expect(button).toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});
