"use client";

import {
  CountBar,
  IdTag,
  ListFooter,
  ListRow,
  Pill,
  PriorityIndicator,
  ValidationStatus,
  VirtualList,
} from "@koklo/ui";
import { type MouseEvent, type RefObject, useEffect, useRef, useState } from "react";
import {
  criteriaLabel,
  priorityLabel,
  priorityLevel,
  validationStatus,
} from "../lib/feature-labels.ts";
import type { FeatureRowItem } from "../lib/features-pending-row.ts";
import { PAGE_SIZE } from "../lib/use-features.ts";
import type { useListFooter } from "../lib/use-features-list.ts";

type Footer = ReturnType<typeof useListFooter>;

const NOUN = { one: "fonctionnalité", other: "fonctionnalités" };

const PENDING_KEY = "enregistrement-en-cours";

interface RowProps {
  feature: FeatureRowItem;
  href: string;
  onOpen: (specId: string) => void;
}

/** Clic simple : la fiche s'ouvre sans quitter la page ; clic modifié (nouvel onglet) : lien normal. */
function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
}

/** Priorité avec son libellé (112 px) puis validation du client (maquette 10 l.193-194) : jamais une couleur seule. */
function RowStatus({ feature }: { feature: FeatureRowItem }) {
  return (
    <>
      <PriorityIndicator
        level={priorityLevel(feature.priority)}
        label={priorityLabel(feature.priority)}
        className="md:w-28"
      />
      <ValidationStatus status={validationStatus(feature.validation)} />
    </>
  );
}

/**
 * Contenu d'une ligne de 52 px (`ListRow as="div"` : l'`li` est celui de `VirtualList`) : `IdTag`, titre en lien,
 * sous-titre « N critères », puis priorité libellée et validation. Sous 768 px, priorité et validation passent sous le
 * titre. Le lien sort de la tabulation (une seule entrée dans la liste, flèches entre les lignes) ; Entrée ou Espace
 * sur la ligne ouvre la fiche comme lui.
 */
function FeatureRow({ feature, href, onOpen }: RowProps) {
  // Création pas encore écrite : ni identifiant ni lien, la fiche n'existe pas encore.
  const provisional = feature.specId === "";
  return (
    <ListRow
      as="div"
      {...(provisional ? {} : { leading: <IdTag className="shrink-0">{feature.specId}</IdTag> })}
      title={
        provisional ? (
          <span className="block truncate">{feature.title}</span>
        ) : (
          <a
            href={href}
            tabIndex={-1}
            title={feature.title}
            data-feature-link={feature.specId}
            className="block truncate underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:outline-none"
            onClick={(event) => {
              event.stopPropagation();
              if (!plainClick(event)) return;
              event.preventDefault();
              onOpen(feature.specId);
            }}
          >
            {feature.title}
          </a>
        )
      }
      subtitle={
        <>
          {feature.pending ? (
            <Pill size="xs" tone="muted">
              Enregistrement…
            </Pill>
          ) : (
            <span>{criteriaLabel(feature.criteriaCount)}</span>
          )}
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 md:hidden">
            <RowStatus feature={feature} />
          </span>
        </>
      }
      trailing={
        <div className="hidden shrink-0 items-center gap-1.5 md:flex">
          <RowStatus feature={feature} />
        </div>
      }
    />
  );
}

/**
 * Vrai tant que le focus est dans le pied de liste. Au clavier, « Charger la suite » ne doit pas se remplacer sous
 * les doigts : le chargement à 80 % attend que le focus en soit sorti.
 */
function useFooterFocus(frame: RefObject<HTMLElement | null>): boolean {
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    const root = frame.current;
    if (!root) return;
    const track = (event: Event) =>
      setFocused(
        event.type === "focusin" &&
          Boolean((event.target as HTMLElement).closest("[data-slot='list-footer']")),
      );
    root.addEventListener("focusin", track);
    root.addEventListener("focusout", track);
    return () => {
      root.removeEventListener("focusin", track);
      root.removeEventListener("focusout", track);
    };
  }, [frame]);
  return focused;
}

interface ListProps {
  items: readonly FeatureRowItem[];
  total: number;
  offset: number;
  stale: boolean;
  selected: string | undefined;
  /** Ligne amenée au centre à l'ouverture (lien direct), une seule fois. */
  centerOn: string | undefined;
  hrefFor: (specId: string) => string;
  onOpen: (specId: string) => void;
  footer: Footer;
  /** Annonce de l'écran portée par la barre de compte (recherche, écriture) ; vide : arrivée de page. */
  announcement: string;
  /** Faux sous un formulaire ouvert : sa région d'état est la seule du document. */
  showCount: boolean;
}

/**
 * Liste des fonctionnalités (schéma 1.1) : barre de compte, lignes virtualisées dont le rang vient du serveur
 * (`aria-setsize` = total, `aria-posinset` = `offset` + rang), pied de liste à quatre états.
 */
export function FeaturesList({
  items,
  total,
  offset,
  stale,
  selected,
  centerOn,
  hrefFor,
  onOpen,
  footer,
  announcement,
  showCount,
}: ListProps) {
  const frame = useRef<HTMLDivElement>(null);
  const footerFocused = useFooterFocus(frame);
  const backToTop = () =>
    frame.current?.querySelector("[data-slot='virtual-list']")?.scrollTo({ top: 0 });
  return (
    <div ref={frame} className="flex flex-col gap-2">
      {showCount ? (
        <CountBar
          total={total}
          loaded={items.length}
          noun={NOUN}
          sort="identifiant"
          busy={stale}
          {...(announcement ? { announcement } : {})}
        />
      ) : null}
      <VirtualList
        label="Fonctionnalités"
        items={items}
        total={total}
        startIndex={offset}
        getItemKey={(feature) => feature.specId || PENDING_KEY}
        renderItem={(feature) => (
          <FeatureRow feature={feature} href={hrefFor(feature.specId)} onOpen={onOpen} />
        )}
        onActivate={(feature) => (feature.specId ? onOpen(feature.specId) : undefined)}
        {...(selected ? { selectedKey: selected } : {})}
        {...(centerOn ? { centerOnKey: centerOn } : {})}
        className="h-auto max-h-[600px]"
        framed
        loadingRows={footer.state === "loading" ? 4 : 0}
        busy={stale}
        hasMore={footer.hasNext}
        isLoadingMore={footer.loading || footerFocused}
        onLoadMore={footer.onLoadMore}
        hasPrevious={footer.hasPrevious}
        onLoadPrevious={footer.onLoadPrevious}
        footer={
          <ListFooter
            className="max-md:[&_button]:h-11 max-md:[&_button]:w-full"
            state={footer.state}
            pageSize={PAGE_SIZE}
            loadedCount={items.length}
            total={total}
            noun={NOUN}
            longList={footer.longList}
            onLoadMore={footer.onLoadMore}
            onRetry={footer.onRetry}
            onBackToTop={backToTop}
          />
        }
      />
    </div>
  );
}
