import { Inject, Injectable } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import type { AppConfig } from "../config.ts";
import { APP_CONFIG } from "../database/database.module.ts";
import type { ProjectScope } from "../tracker/scope.ts";
import { SPEC_BATCH_REPOSITORY, type SpecBatchRepository } from "./spec-batch.repository.ts";
import { pollUntil } from "./wait.ts";

/** Attente maximale des lots appliqués avant Valider, une version ou une revue client (B892). */
export const SETTLED_WAIT_DEFAULT_MS = 60_000;

/** Refus quand des lots ne sont toujours pas commités : rien n'a été écrit, le client réessaie. */
export const writeInProgress = () =>
  new ORPCError("CONFLICT", {
    message: "Enregistrement en cours, réessayez",
    data: { reason: "write_in_progress" },
  });

/**
 * Valider, une version `idea-vN` et une revue client portent sur la tête COMMITÉE (B889) : tant que des lots du projet sont
 * `queued`, `applied` ou `committing`, cette tête est en retard. On attend (sondage de la base, aucune transaction ouverte)
 * qu'ils soient commités ; passé le délai, refus 409 `write_in_progress` AVANT toute écriture ni audit.
 */
@Injectable()
export class SettledWait {
  constructor(
    @Inject(SPEC_BATCH_REPOSITORY) private readonly repository: SpecBatchRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async ensure(scope: ProjectScope): Promise<void> {
    const open = await this.repository.countOpen(scope);
    const left = await pollUntil(
      open,
      () => this.repository.countOpen(scope),
      (count) => count === 0,
      this.config.specSettledWaitMs ?? SETTLED_WAIT_DEFAULT_MS,
    );
    if (left > 0) throw writeInProgress();
  }
}
