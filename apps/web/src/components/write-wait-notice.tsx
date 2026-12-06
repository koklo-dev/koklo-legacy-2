import { Alert, Button, Icon } from "@koklo/ui";
import { SLOW_TEXT } from "../lib/features-region.ts";
import type { FeatureWrite } from "../lib/use-feature-submit.ts";

interface WaitNoticeProps {
  write: FeatureWrite;
  /** Nom du groupe : le bloc de la page et celui du panneau se distinguent. */
  label: string;
  className?: string;
}

/** Avis neutre d'attente (jamais une erreur) : le suivi dépasse 60 s, l'écriture continue sans la page. */
export function WaitNotice({ write, label, className }: WaitNoticeProps) {
  return (
    <Alert role="group" aria-label={label} className={className}>
      <Icon name="schedule" size={20} />
      <div className="flex flex-col items-start gap-3">
        <p>{SLOW_TEXT}</p>
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={write.restart}>
          Vérifier maintenant
        </Button>
      </div>
    </Alert>
  );
}
