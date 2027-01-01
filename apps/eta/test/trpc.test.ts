import type { EtaAppRouter } from "@eta/client-contracts/trpc";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AUTH_SESSION_PATH,
  TRPC_CAPABILITY_HEADER,
  TRPC_PATH,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  TRPCClientError,
} from "@trpc/client";
import { describe, expect, it } from "vitest";
import { connect } from "./support/client";
import { fakeWeb, tempDir, testHost } from "./support/host";

const TOKEN = "trpc-host-token-secret";

async function tokenFile(contents = TOKEN): Promise<string> {
  const path = join(await tempDir("eta-trpc-token-"), "token");
  await writeFile(path, `${contents}\n`, { mode: 0o600 });
  return path;
}

describe("host /trpc endpoint, real Cordis plugins, and access control", () => {
  it("serves real Cordis plugin ops identically over /trpc and /ws, including ErrorProblem and unknown op", async () => {
    const host = await testHost();
    const origin = `http://127.0.0.1:${host.port}`;

    const wsClient = await connect(`ws://127.0.0.1:${host.port}/ws`);
    try {
      const hello = await wsClient.hello();
      expect(hello.trpc).toBe(true);
      expect(hello.heartbeat).toBe(true);

      const trpc = createTRPCClient<EtaAppRouter>({
        links: [httpLink({ url: `${origin}${TRPC_PATH}` })],
      });

      // Read queries via tRPC HTTP vs WS
      const httpSources = await trpc.diagnostics.sources.query({});
      const wsSources = await wsClient.call("diagnostics", "sources", {});
      expect(httpSources).toEqual(wsSources);

      const httpMcp = await trpc.mcp.servers.query({
        scope: { kind: "global" },
      });
      const wsMcp = await wsClient.call("mcp", "servers", {
        scope: { kind: "global" },
      });
      expect(httpMcp).toEqual(wsMcp);

      const httpUsage = await trpc.usage.query.query({
        window: "7d",
        provider: null,
      });
      const wsUsage = (await wsClient.call("usage", "query", {
        window: "7d",
        provider: null,
      })) as typeof httpUsage;
      expect(typeof httpUsage.asOf).toBe("number");
      expect({ ...httpUsage, asOf: 0 }).toEqual({ ...wsUsage, asOf: 0 });

      // Mutation via tRPC HTTP
      const memSettings = await trpc.memory.setSettings.mutate({
        trashDays: 21,
        agentHotCap: 6000,
      });
      expect(memSettings).toEqual({
        settings: { autoConsolidate: true, trashDays: 21, agentHotCap: 6000 },
      });

      // Real plugin ErrorProblem parity (places.list on nonexistent directory)
      const missingDir = join(
        await tempDir("eta-trpc-missing-"),
        "definitely-missing-eta-trpc-dir",
      );
      let wsError: { message: string; problem?: unknown } | undefined;
      try {
        await wsClient.call("places", "list", { path: missingDir });
      } catch (error) {
        wsError = error as { message: string; problem?: unknown };
      }

      let httpError: TRPCClientError<EtaAppRouter> | undefined;
      try {
        await trpc.places.list.query({ path: missingDir });
      } catch (error) {
        httpError = error as TRPCClientError<EtaAppRouter>;
      }
      expect(wsError?.problem).toEqual({ code: "not_found" });
      expect(httpError).toBeInstanceOf(TRPCClientError);
      expect(httpError?.message).toBe(wsError?.message);
      expect(httpError?.data?.etaProblem).toEqual(wsError?.problem);

      // Unknown op via _raw.dispatch
      let unknownHttpErr: TRPCClientError<EtaAppRouter> | undefined;
      try {
        await trpc._raw.dispatch.mutate({
          target: "nonexistent",
          action: "ping",
        });
      } catch (error) {
        unknownHttpErr = error as TRPCClientError<EtaAppRouter>;
      }
      expect(unknownHttpErr?.message).toBe("unknown op: nonexistent.ping");
      expect(unknownHttpErr?.data?.etaUnknownOp).toBe(true);

      // Cold-start capability header on /.well-known/eta/host (JSON body stays strictly { hostId })
      const wellKnownHead = await fetch(`${origin}${WELL_KNOWN_HOST_PATH}`, {
        method: "HEAD",
      });
      expect(wellKnownHead.status).toBe(200);
      expect(wellKnownHead.headers.get(TRPC_CAPABILITY_HEADER)).toBe("1");

      const wellKnownGet = await fetch(`${origin}${WELL_KNOWN_HOST_PATH}`);
      expect(wellKnownGet.status).toBe(200);
      expect(wellKnownGet.headers.get(TRPC_CAPABILITY_HEADER)).toBe("1");
      const wellKnownBody = (await wellKnownGet.json()) as Record<
        string,
        unknown
      >;
      expect(Object.keys(wellKnownBody)).toEqual(["hostId"]);

      // Batched queries via httpBatchLink against real Cordis plugins
      let batchCalls = 0;
      const batchClient = createTRPCClient<EtaAppRouter>({
        links: [
          httpBatchLink({
            url: `${origin}${TRPC_PATH}`,
            fetch: (async (
              input: string | URL | Request,
              init?: RequestInit,
            ) => {
              batchCalls += 1;
              return await fetch(input, init);
            }) as never,
          }),
        ],
      });
      const [batchSources, batchMcp] = await Promise.all([
        batchClient.diagnostics.sources.query({}),
        batchClient.mcp.servers.query({ scope: { kind: "global" } }),
      ]);
      expect(batchCalls).toBe(1);
      expect(batchSources).toEqual(
        await wsClient.call("diagnostics", "sources", {}),
      );
      expect(batchMcp).toEqual(wsMcp);
    } finally {
      wsClient.close();
    }
  });

  it("enforces Origin CSRF check on /trpc even when ungated and allows configured origins", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      allowOrigins: ["http://127.0.0.1:3000"],
    });
    const origin = `http://127.0.0.1:${host.port}`;
    const url = `${origin}${TRPC_PATH}/diagnostics.sources?input=%7B%7D`;

    // No Origin (native / non-browser client) -> allowed
    expect((await fetch(url)).status).toBe(200);
    // Same-origin -> allowed
    expect((await fetch(url, { headers: { origin } })).status).toBe(200);
    // Explicitly allowed origin -> allowed
    expect(
      (
        await fetch(url, {
          headers: { origin: "http://127.0.0.1:3000" },
        })
      ).status,
    ).toBe(200);

    // Cross-origin CSRF attempts -> 403
    for (const badOrigin of [
      "https://evil.example",
      `http://127.0.0.1:${host.port + 1}`,
      "null",
    ]) {
      const refused = await fetch(url, { headers: { origin: badOrigin } });
      expect(refused.status).toBe(403);
    }

    // DNS rebound Host/Origin spoof -> 403
    const rebound = await fetch(url, {
      headers: {
        host: `evil.example:${host.port}`,
        origin: `http://evil.example:${host.port}`,
      },
    });
    expect(rebound.status).toBe(403);
  });

  it("enforces token gate (401/Bearer/X-Eta-Token/cookie) and Origin CSRF on gated /trpc without 303 redirect", async () => {
    const host = await testHost({
      webDir: await fakeWeb(),
      tokenFile: await tokenFile(),
    });
    const origin = `http://127.0.0.1:${host.port}`;
    const sourcesUrl = `${origin}${TRPC_PATH}/diagnostics.sources?input=%7B%7D`;

    // Unauthenticated cold-start probe still succeeds on gated host
    const gatedHead = await fetch(`${origin}${WELL_KNOWN_HOST_PATH}`, {
      method: "HEAD",
    });
    expect(gatedHead.status).toBe(200);
    expect(gatedHead.headers.get(TRPC_CAPABILITY_HEADER)).toBe("1");

    // Unauthenticated -> 401
    expect((await fetch(sourcesUrl)).status).toBe(401);

    // ?token=... must NOT issue 303 redirect on /trpc
    const queryToken = await fetch(`${sourcesUrl}&token=${TOKEN}`, {
      redirect: "manual",
    });
    expect(queryToken.status).toBe(401);

    // Disallowed Origin even with valid Bearer token -> 403
    const badOrigin = await fetch(sourcesUrl, {
      headers: {
        origin: "https://evil.example",
        authorization: `Bearer ${TOKEN}`,
      },
    });
    expect(badOrigin.status).toBe(403);

    // Bearer token -> works end-to-end with @trpc/client
    const bearerClient = createTRPCClient<EtaAppRouter>({
      links: [
        httpLink({
          url: `${origin}${TRPC_PATH}`,
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      ],
    });
    expect(
      Array.isArray(await bearerClient.diagnostics.sources.query({})),
    ).toBe(true);

    // X-Eta-Token -> works
    expect(
      (
        await fetch(sourcesUrl, {
          headers: { "x-eta-token": TOKEN },
        })
      ).status,
    ).toBe(200);

    // Session cookie from POST /auth/session with matching Origin -> works
    const exchange = await fetch(`${origin}${AUTH_SESSION_PATH}`, {
      method: "POST",
      headers: {
        origin,
        authorization: `Bearer ${TOKEN}`,
      },
    });
    expect(exchange.status).toBe(204);
    const cookie =
      (exchange.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const cookieRes = await fetch(sourcesUrl, {
      headers: {
        origin,
        cookie,
      },
    });
    expect(cookieRes.status).toBe(200);
  });
});
