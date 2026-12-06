import { describe, expect, it } from "vitest";
import * as tracking from "../src/lib/feature-tracking.ts";
import {
  FIRST_POLL_MS,
  POLL_FACTOR,
  POLL_MAX_MS,
  pollDelay,
  SAVED_DWELL_MS,
  SYNC_LIMIT_MS,
  SYNC_POLL_MS,
  TRACKING_LIMIT_MS,
} from "../src/lib/feature-tracking.ts";

/** TK-144 : rythme et bornes du suivi d'un lot encore en file ; l'index n'est plus attendu. */
describe("feature-tracking", () => {
  it("constantes : 300 ms, x1,5, plafond 2 s, borne 60 s", () => {
    expect([FIRST_POLL_MS, POLL_FACTOR, POLL_MAX_MS, TRACKING_LIMIT_MS]).toEqual([
      300, 1.5, 2000, 60_000,
    ]);
  });

  it("indicateur : relecture 2 s, borne 5 min, « Enregistré » 2 s", () => {
    expect([SYNC_POLL_MS, SYNC_LIMIT_MS, SAVED_DWELL_MS]).toEqual([2000, 300_000, 2000]);
  });

  it("plus aucune constante d'attente de l'index", () => {
    const names = Object.keys(tracking);
    for (const gone of ["INDEX_POLL_MS", "INDEX_LIMIT_MS", "LATE_POLL_MS", "LATE_LIMIT_MS"]) {
      expect(names).not.toContain(gone);
    }
  });

  it("pollDelay : 300, 450, 675, 1012,5 puis plafonné à 2000", () => {
    expect([0, 1, 2, 3, 4, 10, 100].map(pollDelay)).toEqual([
      300, 450, 675, 1012.5, 1518.75, 2000, 2000,
    ]);
  });
});
