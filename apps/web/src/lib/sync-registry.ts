import type { ProjectStore } from "./sync-store.ts";

/** Un suivi par projet, tenu au niveau du module : il survit aux écrans qui l'ont démarré (TK-144). */
export const stores = new Map<string, ProjectStore>();

/** Remet tous les suivis à zéro : minuteries arrêtées, lots oubliés (tests, changement de compte). */
export function resetSyncStores(): void {
  for (const store of stores.values()) clearTimeout(store.timer);
  stores.clear();
}
