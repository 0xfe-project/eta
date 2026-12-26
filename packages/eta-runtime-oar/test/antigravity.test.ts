import type { ListModelsResult, Runtime, SessionOptions } from "@botiverse/oar";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { antigravityRuntime, createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { HOST_MCP_URL_ENV } from "@eta/runtime-kit";
import { MemorySessionStore, SessionManager } from "@eta/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOarRuntimes } from "../src/index";

const fileEnv = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" };
const signedOut = {
  kind: "unauthenticated",
  detail: "Authentication required",
} as const;
const available = {
  kind: "ok",
  models: [{ id: "gemini", default: true }],
} as const;

function probe(...answers: (ListModelsResult | Error)[]) {
  const listings: SessionOptions["env"][] = [];
  const accounts: SessionOptions["env"][] = [];
  const sessions: SessionOptions["env"][] = [];
  const runtime: Runtime = {
    ...scriptedRuntime({
      id: "antigravity",
      turn(turn) {
        sessions.push(turn.options.env);
        turn.say("ok");
      },
    }),
    refusedSessionOptions: antigravityRuntime.refusedSessionOptions,
    async listModels(_, options) {
      listings.push(options?.env);
      const answer = answers.shift();
      if (!answer) throw new Error("unexpected listing");
      if (answer instanceof Error) throw answer;
      return answer;
    },
    async authStatus(_, options) {
      accounts.push(options?.env);
      return { kind: "logged_in", source: "agy models" };
    },
    async accountUsage(_, options) {
      accounts.push(options?.env);
      return { kind: "available", rateLimited: false, windows: [] };
    },
  };
  const runtimes = createOarRuntimes({
    registry: createRuntimeRegistry([runtime]),
  });
  const { catalog } = runtimes;
  const scan = async (fresh = false) =>
    (await catalog.list(fresh)).find((row) => row.id === "antigravity");
  return { listings, accounts, sessions, runtimes, catalog, scan };
}

describe("the Antigravity credential store", () => {
  let home: string;
  let token: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "eta-agy-"));
    await mkdir(join(home, "antigravity-cli"));
    token = join(home, "antigravity-cli", "antigravity-oauth-token-unified");
    vi.stubEnv("GEMINI_HOME", home);
    for (const key of [
      "SSH_CONNECTION",
      "SSH_CLIENT",
      "SSH_TTY",
      "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
    ]) {
      vi.stubEnv(key, undefined);
    }
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  });

  it("keeps native authentication even when a file exists", async () => {
    await writeFile(token, "fixture");
    const { scan, listings, catalog } = probe(available);
    expect(await scan()).toMatchObject({ status: "available" });
    expect((await catalog.launch("antigravity")).env).toBeUndefined();
    expect(listings).toEqual([undefined]);
  });

  it("uses the successful listing for the picker, account reads, ACP open and resume alongside MCP", async () => {
    await writeFile(token, "fixture");
    const { scan, listings, accounts, sessions, runtimes, catalog } = probe(
      signedOut,
      available,
      available,
    );
    const [row] = await Promise.all([scan(), scan()]);
    expect(row).toMatchObject({
      status: "available",
      models: [{ id: "gemini" }],
    });
    expect(row).not.toHaveProperty("env");
    await catalog.account("antigravity");
    await catalog.usage("antigravity");
    expect(accounts).toEqual([fileEnv, fileEnv, fileEnv]);
    const manager = new SessionManager({
      store: new MemorySessionStore(),
      modelsFor: () => {
        throw new Error("unexpected eta model");
      },
      runtimes,
      sessionTools: () => [
        {
          name: "echo",
          description: "echo",
          parameters: { type: "object", properties: {} },
          execute: async () => ({
            content: [{ type: "text", text: "ok" }],
            details: {},
          }),
        },
      ],
    });
    try {
      const created = await manager.create({
        cwd: home,
        runtime: "antigravity",
      });
      for (let i = 0; i < 2; i++) {
        const managed = (await manager.session(created.meta.id))!;
        managed.session.kernel.nextRun("hello");
        expect((await managed.session.runner.run()).status).toBe("completed");
        await manager.close(created.meta.id);
      }
    } finally {
      await manager.closeAll();
    }
    expect(sessions).toHaveLength(2);
    for (const env of sessions) {
      expect(env).toMatchObject({
        ...fileEnv,
        [HOST_MCP_URL_ENV]: expect.any(String),
      });
      expect(env).not.toHaveProperty("SSH_CONNECTION");
    }
    expect(listings).toEqual([undefined, fileEnv]);
    expect(process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
    await scan(true);
    expect(listings).toEqual([undefined, fileEnv, undefined]);
    expect((await catalog.launch("antigravity")).env).toBeUndefined();
  });

  it("keeps a double refusal signed out and never remembers the failed overlay", async () => {
    await writeFile(
      join(home, "antigravity-cli", "antigravity-oauth-token"),
      "fixture",
    );
    const { scan, listings, catalog } = probe(signedOut, signedOut);
    expect(await scan()).toMatchObject({
      status: "unauthenticated",
      models: [],
    });
    expect((await catalog.launch("antigravity")).env).toBeUndefined();
    expect(listings).toEqual([undefined, fileEnv]);
  });

  it("skips absent and empty files, and notices creation and removal before expiry", async () => {
    const { scan, listings } = probe(
      signedOut,
      signedOut,
      signedOut,
      available,
      signedOut,
    );
    expect((await scan())?.status).toBe("unauthenticated");
    expect(listings).toEqual([undefined]);
    await writeFile(token, "");
    await writeFile(`${token}-session`, "marker");
    expect((await scan(true))?.status).toBe("unauthenticated");
    expect(listings).toEqual([undefined, undefined]);
    await writeFile(token, "fixture");
    expect((await scan())?.status).toBe("available");
    await rm(token);
    expect((await scan())?.status).toBe("unauthenticated");
    expect(listings).toEqual([
      undefined,
      undefined,
      undefined,
      fileEnv,
      undefined,
    ]);
  });

  it("rechecks a replaced file and drops the old models and selection", async () => {
    await writeFile(token, "fixture");
    const { scan, catalog, listings } = probe(
      signedOut,
      available,
      signedOut,
      signedOut,
    );
    expect((await scan())?.status).toBe("available");
    await writeFile(token, "replacement");
    expect((await catalog.launch("antigravity")).env).toBeUndefined();
    expect(catalog.peek("antigravity")).toMatchObject({
      status: "unauthenticated",
      models: [],
    });
    expect(listings).toEqual([undefined, fileEnv, undefined, fileEnv]);
  });

  it.each(["SSH_CONNECTION", "AGY_CLI_FORCE_FILE_TOKEN_STORAGE"])(
    "preserves inherited %s",
    async (key) => {
      vi.stubEnv(key, "true");
      await writeFile(token, "fixture");
      const { scan, listings } = probe(signedOut);
      expect((await scan())?.status).toBe("unauthenticated");
      expect(listings).toEqual([undefined]);
    },
  );

  it.each([
    "network unreachable",
    "timed out",
    "authentication service timed out",
  ])("reports %s without a retry or a sign-in warning", async (detail) => {
    await writeFile(token, "fixture");
    const { scan, listings } = probe(
      detail.startsWith("auth") ? { ...signedOut, detail } : new Error(detail),
    );
    expect(await scan()).toMatchObject({ status: "error", detail });
    expect(listings).toEqual([undefined]);
  });

  it("surfaces a network error on the file attempt", async () => {
    await writeFile(token, "fixture");
    const { scan, listings } = probe(
      signedOut,
      new Error("network unreachable"),
    );
    expect(await scan()).toMatchObject({
      status: "error",
      detail: "network unreachable",
    });
    expect(listings).toEqual([undefined, fileEnv]);
  });
});
