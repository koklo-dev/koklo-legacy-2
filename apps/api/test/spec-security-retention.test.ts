import { FakeLlm } from "@koklo/domain/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installAiBench, setKey } from "./helpers/ai-bench.ts";
import { insertProposal, proposalApi } from "./helpers/proposals.ts";
import { batchApi } from "./helpers/spec-batch.ts";
import { entryEntity, securityScene, tableEntity } from "./helpers/spec-security.ts";
import { send } from "./helpers/tickets.ts";

/**
 * TK-117b (B887, remplace A7 et B821) : l'agent propose une durée de conservation par défaut. Une proposition corrigée
 * peut la changer, un lot de propositions l'écrit, le préremplissage la rend en `retentionSuggestion`.
 */
const bench = installAiBench({ beforeAll, afterAll, beforeEach });

const PROPOSAL = {
  data: "Note",
  fields: ["clientes.note"],
  category: "sensitive",
  access: ["Accueil"],
  retention: "1 an après la fin du compte",
};

async function scene() {
  const b = bench();
  const s = await securityScene(b, [tableEntity("clientes", ["note"]), entryEntity("t.a")]);
  const scope = { organizationId: s.organizationId, projectId: s.projectId };
  const proposal = await insertProposal(b.database, scope, {
    deliverable: "security",
    kind: "sensitive",
    payload: PROPOSAL,
  });
  return { b, s, proposal };
}

describe("B887 : conservation proposée par l'agent", () => {
  it("décider avec une conservation corrigée : acceptée", async () => {
    const { b, s, proposal } = await scene();
    const api = proposalApi(b.app, s.world.actors.dev);
    const edited = await api.decide(s.projectId, proposal.id, "accept", {
      edited: { ...PROPOSAL, retention: "3 ans" },
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
  });

  it("un lot de propositions écrit la conservation proposée", async () => {
    const { b, s, proposal } = await scene();
    await proposalApi(b.app, s.world.actors.dev).decide(s.projectId, proposal.id, "accept");
    const kept = await batchApi(b.app, s.world.actors.dev).submit(s.projectId, {
      idempotencyKey: "b887-1",
      proposalIds: [proposal.id],
      operations: [{ kind: "sensitive.create", ...PROPOSAL }],
    });
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
  });

  it("préremplissage : la durée rendue par le modèle part en retentionSuggestion", async () => {
    const { b, s } = await scene();
    await setKey(b.app, s.world, "FAKE-KEY-NOT-REAL-0117");
    b.use(
      FakeLlm.replying({
        field: "clientes.note",
        category: "sensitive",
        retention: "3 ans",
        conservation: "3 ans",
      }),
    );
    const res = await send(
      b.app,
      s.world.actors.dev.cookie,
      "post",
      `/projects/${s.projectId}/ai/item/prefill`,
      { projectId: s.projectId, type: "sensitive", description: "La note des coiffeuses" },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.values).toEqual({
      field: "clientes.note",
      category: "sensitive",
      retentionSuggestion: "3 ans",
    });
  });
});
