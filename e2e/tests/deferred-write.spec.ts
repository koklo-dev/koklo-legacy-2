import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { withClient } from "../support/db.ts";
import {
  apiAs,
  createProjectWithSpecRepo,
  createR2Workspace,
  ORPC,
} from "../support/r2-workspace.ts";
import { postSignedPush, waitForDeliveryProcessed, waitForSpecHead } from "../support/webhook.ts";

/**
 * TK-144 / TK-143, écriture différée de bout en bout (vraie pile API + worker + Postgres, faux fournisseur Git) :
 * dix créations en rafale sont appliquées tout de suite, puis écrites dans un seul commit groupé. Modèle : T4 de
 * `r2-journeys.spec.ts`. Non lancé en local (machine légère) : la CI le joue.
 */
let baseURL: string;
const CREATIONS = 10;

test.beforeEach(({ baseURL: url }) => {
  baseURL = url as string;
});

async function json<T>(response: Awaited<ReturnType<APIRequestContext["post"]>>): Promise<T> {
  const body = await response.text();
  expect(response.ok(), `${response.status()} ${body}`).toBe(true);
  return JSON.parse(body) as T;
}

test("dix créations en rafale : regroupées en quelques commits, jamais un par lot", async () => {
  test.setTimeout(120_000);
  const workspace = await createR2Workspace();
  const owner = await apiAs(baseURL, workspace.owner);
  const { projectId, repoExternalId } = await createProjectWithSpecRepo(
    owner,
    workspace,
    `Rafale-${randomUUID().slice(0, 8)}`,
  );
  const initial = await postSignedPush(owner, {
    installationId: workspace.installation.externalId,
    repositoryId: repoExternalId,
  });
  await waitForDeliveryProcessed(initial.deliveryId);
  await waitForSpecHead(owner, projectId);

  const submitted = await Promise.all(
    Array.from({ length: CREATIONS }, (_, index) =>
      owner.post(`${ORPC}/projects/${projectId}/spec/batches`, {
        data: {
          idempotencyKey: `e2e-${randomUUID()}`,
          operations: [{ kind: "feature.create", title: `Rafale ${index + 1}`, priority: "must" }],
        },
      }),
    ),
  );
  for (const response of submitted) await json<{ status: string }>(response);

  await expect
    .poll(
      async () => {
        const { rows } = await withClient((client) =>
          client.query<{ status: string }>(
            "SELECT status FROM spec_write_batches WHERE project_id = $1",
            [projectId],
          ),
        );
        return rows.length === CREATIONS && rows.every((row) => row.status === "committed");
      },
      { timeout: 60_000, intervals: [250, 500, 1000] },
    )
    .toBe(true);

  const { rows } = await withClient((client) =>
    client.query<{ commit_sha: string }>(
      "SELECT DISTINCT commit_sha FROM spec_write_batches WHERE project_id = $1",
      [projectId],
    ),
  );
  // Le regroupement dépend de l'instant où le job de commit démarre (2 s de délai) : un, parfois deux ou trois commits.
  expect(rows.length).toBeGreaterThanOrEqual(1);
  expect(rows.length).toBeLessThanOrEqual(3);
  for (const row of rows) expect(row.commit_sha).toMatch(/^[0-9a-f]{40}$/);
  await owner.dispose();
});
