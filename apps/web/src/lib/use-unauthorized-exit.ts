"use client";

import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { authClient } from "./auth-client.ts";
import { endFeatureSession } from "./feature-draft.ts";

/** `UNAUTHORIZED` : session perdue -> /login, session sans organisation -> /organizations, sans texte d'erreur. */
export function useUnauthorizedExit() {
  const router = useRouter();
  return useCallback(async () => {
    const { data } = await authClient.getSession();
    const toOrganizations = data !== null && !data.session.activeOrganizationId;
    // Sortie vers /login : plus aucun brouillon ni marqueur sur l'appareil, et le démontage de la page ne les réécrit pas.
    if (!toOrganizations) endFeatureSession();
    router.replace(toOrganizations ? "/organizations" : "/login");
  }, [router]);
}
