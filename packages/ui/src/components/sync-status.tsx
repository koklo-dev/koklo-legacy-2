import { Icon, type IconName } from "../icons/icon.tsx";
import { cn } from "../lib/cn.ts";

export type SyncState = "saved" | "syncing" | "synced" | "failed";

const STATES: Record<SyncState, { icon: IconName; label: string }> = {
  saved: { icon: "cloud_done", label: "Enregistré" },
  syncing: { icon: "sync", label: "Synchronisation avec GitHub…" },
  synced: { icon: "cloud_done", label: "À jour" },
  failed: { icon: "sync_problem", label: "Non enregistré" },
};

/**
 * Indicateur d'écriture différée d'un projet (DESIGN.md §5.32) : une ligne `meta`, icône masquée et
 * libellé toujours écrit. Annonce polie sans `role="status"` (l'écran n'en garde qu'un).
 */
export function SyncStatus({ state, className }: { state: SyncState; className?: string }) {
  const { icon, label } = STATES[state];
  return (
    <p
      aria-live="polite"
      className={cn(
        "flex items-center gap-1.5 text-meta",
        state === "failed" ? "text-destructive" : "text-muted-foreground",
        className,
      )}
    >
      <Icon
        name={icon}
        size={16}
        className={state === "syncing" ? "motion-safe:animate-spin" : undefined}
      />
      <span>{label}</span>
    </p>
  );
}
