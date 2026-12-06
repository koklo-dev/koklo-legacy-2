import { type GitAuth, GitNotFoundError, type GitProvider } from "@koklo/domain";
import { GitReadCache } from "@koklo/github";
import { describe, expect, it, vi } from "vitest";
import {
  type CommittedSource,
  committedReads,
  readCommittedFile,
} from "../src/spec-data/committed-file.ts";

/**
 * TK-143 lot A : `committedReads` lit d'abord l'arbre indexé en base (`spec_snapshots.files`) et les blobs
 * (`spec_blobs`), sans appeler le fournisseur ; git ne sert qu'à défaut (arbre absent, contenu non stocké).
 */
const SHA = "1".repeat(40);
const AUTH = { kind: "installation", token: "t", expiresAt: "2099-01-01T00:00:00Z" } as GitAuth;
const BLOB_A = "a".repeat(40);
const BLOB_B = "b".repeat(40);

/** Fournisseur qui refuse tout appel (critère 8). */
const refusing = (): GitProvider =>
  new Proxy({} as GitProvider, {
    get: (_target, name) => () => {
      throw new Error(`appel fournisseur interdit : ${String(name)}`);
    },
  });

const source = (
  files: Record<string, string> | null,
  over: Partial<CommittedSource> = {},
): CommittedSource => ({
  installation: { id: "i1", externalId: "42", active: true },
  owner: { kind: "organization", login: "acme" },
  repoName: "spec",
  specPath: null,
  commitSha: SHA,
  index: { organizationId: "org-1", repoId: "repo-1", files },
  ...over,
});

const access = (blobs: Record<string, string> = {}) => ({
  installationAuth: vi.fn(async () => AUTH),
  committedBlob: vi.fn(async (_org: string, _repo: string, sha: string) => blobs[sha]),
});

const TREE = { "architecture/overview/01-contexte.md": BLOB_A, "data/tables/T-user.yaml": BLOB_B };
const CONTENT = { [BLOB_A]: "# Contexte", [BLOB_B]: "id: T-user" };

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: suite de cas d'une même fonction, un test par comportement
describe("committedReads avec un arbre indexé", () => {
  it("listFiles rend l'arbre de la base, sans appel fournisseur ni jeton", async () => {
    const acc = access(CONTENT);
    const { reads, at } = await committedReads(
      refusing(),
      acc as never,
      new GitReadCache(),
      source(TREE),
    );

    const listing = await reads.listFiles(at);

    expect(listing.ref).toBe(SHA);
    expect(listing.files).toEqual([
      { path: "architecture/overview/01-contexte.md", sha: BLOB_A },
      { path: "data/tables/T-user.yaml", sha: BLOB_B },
    ]);
    expect(acc.installationAuth).not.toHaveBeenCalled();
  });

  it("readFile rend le contenu du blob stocké, chemins préfixés par le dossier de spec d'un monorepo", async () => {
    const acc = access(CONTENT);
    const mono = source({ "data/tables/T-user.yaml": BLOB_B }, { specPath: "spec" });
    const { reads, at } = await committedReads(refusing(), acc as never, new GitReadCache(), mono);

    const file = await reads.readFile({ ...at, path: "spec/data/tables/T-user.yaml" });

    expect(file).toMatchObject({
      content: "id: T-user",
      sha: BLOB_B,
      path: "spec/data/tables/T-user.yaml",
    });
    expect((await reads.listFiles(at)).files[0]?.path).toBe("spec/data/tables/T-user.yaml");
    expect(acc.committedBlob).toHaveBeenCalledWith("org-1", "repo-1", BLOB_B);
  });

  it("un chemin absent de l'arbre est introuvable, sans appel fournisseur", async () => {
    const { reads, at } = await committedReads(
      refusing(),
      access(CONTENT) as never,
      new GitReadCache(),
      source(TREE),
    );
    await expect(
      reads.readFile({ ...at, path: "data/tables/T-ghost.yaml" }),
    ).rejects.toBeInstanceOf(GitNotFoundError);
  });

  it("readCommittedFile : fichier absent -> undefined ; présent -> contenu ; aucun appel fournisseur, même sans fournisseur", async () => {
    const acc = access(CONTENT);
    const cache = new GitReadCache();
    expect(
      await readCommittedFile(
        refusing(),
        acc as never,
        cache,
        source(TREE),
        "data/tables/T-user.yaml",
      ),
    ).toBe("id: T-user");
    expect(
      await readCommittedFile(null, acc as never, cache, source(TREE), "data/tables/T-user.yaml"),
    ).toBe("id: T-user");
    expect(
      await readCommittedFile(
        refusing(),
        acc as never,
        cache,
        source(TREE),
        "data/tables/T-ghost.yaml",
      ),
    ).toBeUndefined();
  });

  it("un fichier de l'arbre dont le contenu n'est pas stocké est lu chez le fournisseur, au même SHA", async () => {
    const provider = {
      authenticate: vi.fn(async () => AUTH),
      readFile: vi.fn(async (request: { path: string }) => ({
        path: request.path,
        ref: SHA,
        content: "depuis git",
        sha: BLOB_A,
      })),
      listFiles: vi.fn(),
    } as unknown as GitProvider;
    const acc = access({});
    const { reads, at } = await committedReads(
      provider,
      acc as never,
      new GitReadCache(),
      source(TREE),
    );

    const file = await reads.readFile({ ...at, path: "architecture/overview/01-contexte.md" });

    expect(file.content).toBe("depuis git");
    expect(acc.installationAuth).toHaveBeenCalledTimes(1);
  });
});

describe("committedReads sans arbre indexé", () => {
  it("lit chez le fournisseur comme avant (jeton d'installation d'abord)", async () => {
    const provider = {
      authenticate: vi.fn(),
      listFiles: vi.fn(async () => ({ ref: SHA, files: [{ path: "a.md", sha: BLOB_A }] })),
    } as unknown as GitProvider;
    const acc = access();
    const { reads, at } = await committedReads(
      provider,
      acc as never,
      new GitReadCache(),
      source(null),
    );

    expect(at.auth).toBe(AUTH);
    expect((await reads.listFiles(at)).files).toHaveLength(1);
    expect(acc.committedBlob).not.toHaveBeenCalled();
  });
});
