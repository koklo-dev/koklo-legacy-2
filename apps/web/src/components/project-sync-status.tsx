"use client";

import { SyncStatus } from "@koklo/ui";
import { type HeaderHead, shaProps } from "../lib/spec-age.ts";
import { useProjectSync } from "../lib/use-project-sync.ts";

/**
 * Indicateur de synchronisation du projet dans l'en-tête des écrans de spec (TK-144, B901/B902). Rien tant que
 * `spec.head` est illisible : ni squelette, ni état d'erreur. L'équipe seule le voit : les en-têtes ne le montent pas
 * pour le client et le métier.
 */
export function ProjectSyncStatus({ projectId }: { projectId: string }) {
  const { state, head } = useProjectSync(projectId);
  if (!head) return null;
  return <SyncStatus state={state} />;
}

/** Ce que les en-têtes de spec ajoutent pour l'équipe : version affichée (B906) et indicateur de synchronisation. */
export function syncHeaderProps(projectId: string, head: HeaderHead | undefined, team: boolean) {
  if (!team) return {};
  return head ? { ...shaProps(head), sync: <ProjectSyncStatus projectId={projectId} /> } : {};
}
