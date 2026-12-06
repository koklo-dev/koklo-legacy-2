import { beforeEach, describe, expect, it } from "vitest";
import {
  deriveSyncState,
  keepInput,
  MAX_INPUT_BYTES,
  readSyncLots,
  SYNC_LOTS_TTL_MS,
  type SyncLot,
  type TrackedLot,
  writeSyncLots,
} from "../src/lib/sync-lots.ts";

const SCOPE = { userId: "u1", organizationId: "o1" };
const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const lot = (over: Partial<SyncLot> = {}): SyncLot => ({
  batchId: "b1",
  title: "Connexion",
  savedAt: new Date(NOW).toISOString(),
  ...over,
});
const tracked = (over: Partial<TrackedLot> = {}): TrackedLot => ({
  batchId: "b1",
  status: "applied",
  appliedAt: NOW,
  dismissed: false,
  ...over,
});
const head = (pending: boolean) => ({ pending });

beforeEach(() => localStorage.clear());

describe("deriveSyncState", () => {
  it("rien de suivi et tête à jour : synced", () => {
    expect(deriveSyncState({ lots: [], head: head(false), now: NOW })).toBe("synced");
  });

  it("lot vu appliqué depuis moins de 2 s : saved", () => {
    expect(deriveSyncState({ lots: [tracked()], head: head(true), now: NOW + 1999 })).toBe("saved");
  });

  it("au-delà de 2 s : syncing tant que le lot est appliqué", () => {
    expect(deriveSyncState({ lots: [tracked()], head: head(false), now: NOW + 2000 })).toBe(
      "syncing",
    );
  });

  it("tête en attente de commit (autre auteur) : syncing sans lot suivi", () => {
    expect(deriveSyncState({ lots: [], head: head(true), now: NOW })).toBe("syncing");
  });

  it("lot commité et tête à jour : synced", () => {
    const lots = [tracked({ status: "committed" })];
    expect(deriveSyncState({ lots, head: head(false), now: NOW + 5000 })).toBe("synced");
  });

  it("un échec non écarté l'emporte sur tout", () => {
    const lots = [tracked(), tracked({ batchId: "b2", status: "failed" })];
    expect(deriveSyncState({ lots, head: head(true), now: NOW })).toBe("failed");
    const conflict = [tracked({ status: "conflict" })];
    expect(deriveSyncState({ lots: conflict, head: head(false), now: NOW })).toBe("failed");
  });

  it("un échec écarté ne compte plus", () => {
    const lots = [tracked({ status: "failed", dismissed: true, appliedAt: null })];
    expect(deriveSyncState({ lots, head: head(false), now: NOW })).toBe("synced");
  });

  it("tête inconnue : les lots seuls décident", () => {
    expect(deriveSyncState({ lots: [tracked()], head: null, now: NOW + 3000 })).toBe("syncing");
  });
});

describe("stockage des lots", () => {
  it("relit ce qui est écrit, pour le même compte", () => {
    writeSyncLots(SCOPE, "p1", [lot()], NOW);
    expect(readSyncLots(SCOPE, "p1", NOW + 1000)).toEqual([lot()]);
  });

  it("cloisonné par projet et par compte", () => {
    writeSyncLots(SCOPE, "p1", [lot()], NOW);
    expect(readSyncLots(SCOPE, "p2", NOW)).toEqual([]);
    expect(readSyncLots({ userId: "u2", organizationId: "o1" }, "p1", NOW)).toEqual([]);
    expect(readSyncLots({ userId: "u1", organizationId: "o2" }, "p1", NOW)).toEqual([]);
    expect(readSyncLots(null, "p1", NOW)).toEqual([]);
  });

  it("clé koklo:sync-lots:<projet>", () => {
    writeSyncLots(SCOPE, "p1", [lot()], NOW);
    expect(localStorage.getItem("koklo:sync-lots:p1")).not.toBeNull();
  });

  it("expire au bout de 24 h", () => {
    writeSyncLots(SCOPE, "p1", [lot()], NOW);
    expect(readSyncLots(SCOPE, "p1", NOW + SYNC_LOTS_TTL_MS + 1)).toEqual([]);
    expect(localStorage.getItem("koklo:sync-lots:p1")).toBeNull();
  });

  it("un contenu mal formé est ignoré", () => {
    localStorage.setItem("koklo:sync-lots:p1", "{pas du json");
    expect(readSyncLots(SCOPE, "p1", NOW)).toEqual([]);
    writeSyncLots(SCOPE, "p1", [{ batchId: 3 } as unknown as SyncLot], NOW);
    expect(readSyncLots(SCOPE, "p1", NOW)).toEqual([]);
  });

  it("liste vide : la clé est retirée", () => {
    writeSyncLots(SCOPE, "p1", [lot()], NOW);
    writeSyncLots(SCOPE, "p1", [], NOW);
    expect(localStorage.getItem("koklo:sync-lots:p1")).toBeNull();
  });
});

describe("keepInput", () => {
  const input = { projectId: "p1", operations: [] } as never;

  it("garde l'entrée sous 100 ko", () => {
    expect(keepInput(input)).toEqual(input);
  });

  it("ne garde pas l'entrée au-delà de 100 ko", () => {
    const big = { projectId: "p1", note: "x".repeat(MAX_INPUT_BYTES + 1) } as never;
    expect(keepInput(big)).toBeUndefined();
  });
});
