import type { EtaAppRouter } from "@eta/client-contracts/trpc";
import type { ServerFrame, StateSnapshot } from "@eta/client-wire-proto";
import {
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
import { Context } from "cordis";
import { afterEach, describe, expect, it } from "vitest";
import { serveWire } from "../src/transport";
import { WireService } from "../src/wire-service";

const SESSIONS_STATE: StateSnapshot = {
  sections: { list: [{ id: "s1" }] },
  revisions: { list: "0" },
};

function createTestWire(events?: {
  failed?: Array<{ target: string; action: string; error: string }>;
}) {
  const wire = new WireService(new Context());
  wire.stateOf("sessions", { project: () => SESSIONS_STATE, eager: true });

  wire.handle("usage", "query", (call) => ({
    result: {
      window: (call.args as { window?: string })?.window ?? "7d",
      ok: true,
    },
  }));

  wire.handle("memory", "setSettings", (call) => ({
    result: { settings: call.args },
  }));

  wire.handle("sessions", "abort", () => ({}));

  wire.handle("places", "resolve", () => {
    const error = Object.assign(new Error("path missing"), {
      problem: { code: "not_found", params: { kind: "dir" } },
    });
    throw error;
  });

  wire.handle("billing", "startSourceSummaries", (call, ctx) => {
    const visitId = (call.args as { visitId?: string })?.visitId ?? "v1";
    ctx.reply({
      type: "event",
      target: "billing",
      name: "sourceSummariesDone",
      data: { visitId },
    });
    return {};
  });

  wire.handle("thirdParty", "echo", (call) => ({
    result: { echoed: call.args ?? null },
  }));

  return {
    wire,
    observe: (event: {
      kind: string;
      target?: string;
      action?: string;
      error?: string;
    }) => {
      if (event.kind === "failed" && events?.failed) {
        events.failed.push({
          target: event.target ?? "",
          action: event.action ?? "",
          error: event.error ?? "",
        });
      }
    },
  };
}

describe("serveWire tRPC transport", () => {
  const servers: Array<{ stop: () => void }> = [];
  const sockets: WebSocket[] = [];

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.close();
    for (const server of servers.splice(0)) server.stop();
  });

  it("advertises trpc: true in hello and serves queries, mutations, _raw.dispatch, ErrorProblem, and UnknownOpError over /trpc", async () => {
    const failed: Array<{ target: string; action: string; error: string }> = [];
    const { wire, observe } = createTestWire({ failed });
    const server = serveWire(
      {
        wire,
        mounted: () => [],
        observe,
      },
      { port: 0 },
    );
    servers.push(server);

    const origin = `http://127.0.0.1:${server.port}`;

    // Verify hello over /ws includes trpc: true and unmodified raw /ws still works identically.
    const wsFrames: ServerFrame[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    sockets.push(ws);
    ws.addEventListener("message", (event) => {
      wsFrames.push(JSON.parse(String(event.data)) as ServerFrame);
    });
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("ws open failed")));
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    const hello = wsFrames.find((frame) => frame.type === "hello");
    expect(hello).toMatchObject({
      type: "hello",
      heartbeat: true,
      trpc: true,
    });

    ws.send(JSON.stringify({ op: "ping" }));
    ws.send(JSON.stringify({ op: "subscribe", target: "sessions" }));
    ws.send(JSON.stringify({ op: "subscribe", target: "billing" }));
    ws.send(
      JSON.stringify({
        op: "call",
        target: "usage",
        action: "query",
        args: { window: "30d", provider: null },
        requestId: "ws-1",
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 40));

    expect(wsFrames).toContainEqual({ type: "pong" });
    expect(wsFrames.some((frame) => frame.type === "state")).toBe(true);
    expect(wsFrames).toContainEqual({
      type: "reply",
      requestId: "ws-1",
      ok: true,
      result: { window: "30d", ok: true },
    });

    // Real @trpc/client httpLink against /trpc
    const responseHeaders: Array<{
      status: number;
      cacheControl: string | null;
    }> = [];
    const client = createTRPCClient<EtaAppRouter>({
      links: [
        httpLink({
          url: `${origin}${TRPC_PATH}`,
          fetch: (async (input: string | URL | Request, init?: RequestInit) => {
            const response = await fetch(input, init);
            responseHeaders.push({
              status: response.status,
              cacheControl: response.headers.get("cache-control"),
            });
            return response;
          }) as never,
        }),
      ],
    });

    const queryResult = await client.usage.query.query({
      window: "7d",
      provider: null,
    });
    expect(queryResult).toEqual({ window: "7d", ok: true });

    const mutateResult = await client.memory.setSettings.mutate({
      autoConsolidate: false,
      trashDays: 14,
    });
    expect(mutateResult).toEqual({
      settings: { autoConsolidate: false, trashDays: 14 },
    });

    // Empty/void result handling
    await expect(
      client.sessions.abort.mutate({ session: "s1" }),
    ).resolves.toBeUndefined();

    // Dynamic third-party plugin dispatch via _raw.dispatch (with and without args)
    expect(
      await client._raw.dispatch.mutate({
        target: "thirdParty",
        action: "echo",
        args: { hello: "world" },
      }),
    ).toEqual({ echoed: { hello: "world" } });
    expect(
      await client._raw.dispatch.mutate({
        target: "thirdParty",
        action: "echo",
      }),
    ).toEqual({ echoed: null });

    // Out-of-band event forwarding via opContext.reply -> wire.broadcast
    await client.billing.startSourceSummaries.mutate({ visitId: "http-v1" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(wsFrames).toContainEqual({
      type: "event",
      target: "billing",
      name: "sourceSummariesDone",
      data: { visitId: "http-v1" },
    });

    // ErrorProblem propagation
    let problemErr: unknown;
    try {
      await client.places.resolve.query({ path: "/missing" });
    } catch (error) {
      problemErr = error;
    }
    expect(problemErr).toBeInstanceOf(TRPCClientError);
    expect((problemErr as TRPCClientError<EtaAppRouter>).message).toBe(
      "path missing",
    );
    expect(
      (problemErr as TRPCClientError<EtaAppRouter>).data?.etaProblem,
    ).toEqual({
      code: "not_found",
      params: { kind: "dir" },
    });

    // UnknownOpError propagation
    let unknownErr: unknown;
    try {
      await client._raw.dispatch.mutate({
        target: "missing",
        action: "nope",
      });
    } catch (error) {
      unknownErr = error;
    }
    expect(unknownErr).toBeInstanceOf(TRPCClientError);
    expect((unknownErr as TRPCClientError<EtaAppRouter>).message).toBe(
      "unknown op: missing.nope",
    );
    expect(
      (unknownErr as TRPCClientError<EtaAppRouter>).data?.etaUnknownOp,
    ).toBe(true);
    expect((unknownErr as TRPCClientError<EtaAppRouter>).data?.httpStatus).toBe(
      404,
    );

    expect(failed).toEqual([
      { target: "places", action: "resolve", error: "path missing" },
      {
        target: "missing",
        action: "nope",
        error: "unknown op: missing.nope",
      },
    ]);
    for (const seen of responseHeaders) {
      expect(seen.cacheControl).toBe("no-store");
    }

    // Real @trpc/client httpBatchLink batches concurrent same-tick queries and isolates per-item ErrorProblem
    let batchRequestCount = 0;
    const batchUrls: string[] = [];
    const batchClient = createTRPCClient<EtaAppRouter>({
      links: [
        httpBatchLink({
          url: `${origin}${TRPC_PATH}`,
          fetch: (async (input: string | URL | Request, init?: RequestInit) => {
            batchRequestCount += 1;
            batchUrls.push(String(input));
            return await fetch(input, init);
          }) as never,
        }),
      ],
    });
    const [okBatchRes, errBatchSettled] = await Promise.allSettled([
      batchClient.usage.query.query({ window: "7d", provider: null }),
      batchClient.places.resolve.query({ path: "/missing" }),
    ]);
    expect(batchRequestCount).toBe(1);
    expect(batchUrls[0]).toContain("batch=1");
    expect(okBatchRes).toEqual({
      status: "fulfilled",
      value: { window: "7d", ok: true },
    });
    expect(errBatchSettled.status).toBe("rejected");
    const batchErr = (errBatchSettled as PromiseRejectedResult).reason;
    expect(batchErr).toBeInstanceOf(TRPCClientError);
    expect(
      (batchErr as TRPCClientError<EtaAppRouter>).data?.etaProblem,
    ).toEqual({
      code: "not_found",
      params: { kind: "dir" },
    });
  });

  it("sets x-eta-trpc capability header on /.well-known/eta/host when trpc is enabled and omits it when disabled", async () => {
    const { wire } = createTestWire();
    const fetchWellKnown = async (request: Request) => {
      const { pathname } = new URL(request.url);
      if (pathname === WELL_KNOWN_HOST_PATH) {
        return new Response(
          request.method === "HEAD" ? null : JSON.stringify({ hostId: "m1" }),
          {
            status: 200,
            headers: { "content-type": "application/json; charset=utf-8" },
          },
        );
      }
      return undefined;
    };

    const enabled = serveWire(
      { wire, mounted: () => [] },
      { port: 0, fetch: fetchWellKnown },
    );
    servers.push(enabled);

    const headEnabled = await fetch(
      `http://127.0.0.1:${enabled.port}${WELL_KNOWN_HOST_PATH}`,
      { method: "HEAD" },
    );
    expect(headEnabled.status).toBe(200);
    expect(headEnabled.headers.get(TRPC_CAPABILITY_HEADER)).toBe("1");

    const getEnabled = await fetch(
      `http://127.0.0.1:${enabled.port}${WELL_KNOWN_HOST_PATH}`,
    );
    expect(getEnabled.status).toBe(200);
    expect(getEnabled.headers.get(TRPC_CAPABILITY_HEADER)).toBe("1");
    expect(await getEnabled.json()).toEqual({ hostId: "m1" });

    const disabled = serveWire(
      { wire, mounted: () => [] },
      { port: 0, trpc: false, fetch: fetchWellKnown },
    );
    servers.push(disabled);

    const headDisabled = await fetch(
      `http://127.0.0.1:${disabled.port}${WELL_KNOWN_HOST_PATH}`,
      { method: "HEAD" },
    );
    expect(headDisabled.status).toBe(200);
    expect(headDisabled.headers.get(TRPC_CAPABILITY_HEADER)).toBeNull();
  });

  it("enforces authorize before /trpc and supports disabling trpc via options.trpc: false", async () => {
    const { wire } = createTestWire();
    let handlerHits = 0;
    wire.handle("usage", "ping", () => {
      handlerHits += 1;
      return { result: { ok: true } };
    });

    const gated = serveWire(
      { wire, mounted: () => [] },
      {
        port: 0,
        authorize: (request) =>
          request.headers.get("authorization") === "Bearer ok"
            ? undefined
            : new Response("unauthorized", { status: 401 }),
      },
    );
    servers.push(gated);

    const unauthorized = await fetch(
      `http://127.0.0.1:${gated.port}${TRPC_PATH}/usage.query`,
    );
    expect(unauthorized.status).toBe(401);
    expect(handlerHits).toBe(0);

    const legacy = serveWire(
      { wire, mounted: () => [] },
      { port: 0, trpc: false },
    );
    servers.push(legacy);

    const wsFrames: ServerFrame[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${legacy.port}/ws`);
    sockets.push(ws);
    ws.addEventListener("message", (event) => {
      wsFrames.push(JSON.parse(String(event.data)) as ServerFrame);
    });
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("ws open failed")));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const hello = wsFrames.find((frame) => frame.type === "hello");
    expect(hello).toBeDefined();
    expect(hello).not.toHaveProperty("trpc");
    expect(
      (await fetch(`http://127.0.0.1:${legacy.port}${TRPC_PATH}/usage.query`))
        .status,
    ).toBe(404);
  });
});
