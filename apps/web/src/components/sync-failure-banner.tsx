"use client";

import { InlineAlert, type InlineAlertAction } from "@koklo/ui";
import { canReadRepos } from "../lib/roles.ts";
import { useActiveOrganization } from "../lib/use-active-organization.ts";
import { RESTART_TEXT, useProjectSync } from "../lib/use-project-sync.ts";

const TOUCH = "max-md:h-11";

/** « 1 modification n'a pas pu être enregistrée » / « N modifications n'ont pas pu être enregistrées ». */
export const failureTitle = (count: number): string =>
  count === 1
    ? "1 modification n'a pas pu être enregistrée"
    : `${count} modifications n'ont pas pu être enregistrées`;

/**
 * Bandeau d'échec d'un lot déjà appliqué (TK-144, B904) : la valeur a été retirée de la spec. « Réessayer » renvoie
 * l'entrée gardée ; sans entrée (absente ou trop grosse), il faut recommencer la saisie. « Annuler » écarte le lot.
 */
function Banner({ projectId }: { projectId: string }) {
  const { failed, retrying, retry, cancel } = useProjectSync(projectId);
  if (failed.length === 0) return null;
  const canRetry = failed.some((lot) => lot.canRetry);
  const cancelAction: InlineAlertAction = { label: "Annuler", onClick: cancel, className: TOUCH };
  const retryAction: InlineAlertAction = {
    label: retrying ? "Réessai…" : "Réessayer",
    onClick: () => void retry(),
    primary: true,
    disabled: retrying,
    className: TOUCH,
  };
  const actions: [InlineAlertAction] | [InlineAlertAction, InlineAlertAction] = canRetry
    ? [retryAction, cancelAction]
    : [cancelAction];
  return (
    <InlineAlert variant="error" icon="sync_problem" className="mb-4" actions={actions}>
      <p className="font-semibold">{failureTitle(failed.length)}</p>
      <ul className="mt-1 list-disc pl-5 break-words">
        {failed.map((lot) => (
          <li
            key={lot.batchId}
          >{`${lot.specId ? `${lot.specId} ` : ""}« ${lot.title} » : ${lot.reason}`}</li>
        ))}
      </ul>
      <p className="mt-1">Les valeurs ont été retirées de la spec.</p>
      {canRetry ? null : <p>{RESTART_TEXT}</p>}
    </InlineAlert>
  );
}

/** Pour l'équipe seulement : le client et le métier ne voient jamais les échecs d'écriture. */
export function SyncFailureBanner({ projectId }: { projectId: string }) {
  const { role } = useActiveOrganization();
  return canReadRepos(role) ? <Banner projectId={projectId} /> : null;
}
