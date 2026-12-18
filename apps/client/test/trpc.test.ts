import type { EtaAppRouter } from "@eta/client-contracts/trpc";
import type { WireSocket, WireSocketEvents } from "@eta/client-contracts/wire";
import {
  TRPC_CAPABILITY_HEADER,
  TRPC_PATH,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import { wireErrorOf } from "@eta/client-contracts/wire";
import { TRPCClientError } from "@trpc/client";
import { expect, test } from "nsh/test";
import { createTransport } from "../src/api/transport";
import {
  createEtaTrpcClient,
  etaLegacyWsLink,
  isTrpcHttpAvailable,
  isTrpcHttpDisabledForHost,
  isTrpcHttpProbedForHost,
  probeTrpcCapabilityForHost,
  useTrpc,
} from "../src/api/trpc";
import { createHost, Host } from "../src/services/host";
import { problemDetail, problemText } from "../src/services/problem-text";
import { activeToasts, dismissToast } from "../src/shared/toast-store";

interface SocketController {
  host: ReturnType<typeof createHost>;
  sent: string[];
  events: WireSocketEvents[];
  sockets: WireSocket[];
  greet: (options?: { trpc?: true; index?: number }) => void;
  replyOk: (requestId: string, result?: unknown) => void;
  replyError: (
    requestId: string,
    error: string,
    problem?: { code: string; params?: Record<string, string | number> },
  ) => void;
  drop: (index?: number) => void;
}

function createSocketHost(): SocketController {
  const sent: string[] = [];
  const events: WireSocketEvents[] = [];
  const sockets: WireSocket[] = [];
  const host = createHost({
    openSocket: (_address, ev) => {
      events.push(ev);
      const sock: WireSocket = {
        send: (text) => sent.push(text),
        close: () => {},
      };
      sockets.push(sock);
      return sock;
    },
  });
  host.start({ origin: "http://example.invalid", token: "tok-123" });

  const greet = (options: { trpc?: true; index?: number } = {}) => {
    const idx = options.index ?? -1;
    const ev = events.at(idx)!;
    ev.open();
    ev.message(
      JSON.stringify({
        type: "hello",
        ops: [
          { name: "usage.query", target: "usage", action: "query" },
          { name: "tasks.update", target: "tasks", action: "update" },
          { name: "sessions.prompt", target: "sessions", action: "prompt" },
          { name: "sessions.abort", target: "sessions", action: "abort" },
        ],
        mounted: [],
        state: {},
        ...(options.trpc ? { trpc: true } : {}),
      }),
    );
  };

  const replyOk = (requestId: string, result?: unknown) => {
    events.at(-1)!.message(
      JSON.stringify({
        type: "reply",
        requestId,
        ok: true,
        ...(result === undefined ? {} : { result }),
      }),
    );
  };

  const replyError = (
    requestId: string,
    error: string,
    problem?: { code: string; params?: Record<string, string | number> },
  ) => {
    events.at(-1)!.message(
      JSON.stringify({
        type: "reply",
        requestId,
        ok: false,
        error,
        ...(problem === undefined ? {} : { problem }),
      }),
    );
  };

  const drop = (index = -1) => {
    events.at(index)?.close();
  };

  return { host, sent, events, sockets, greet, replyOk, replyError, drop };
}

function trpcJsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ result: { data } }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function trpcBatchJsonResponse(results: unknown[]): Response {
  return new Response(
    JSON.stringify(results.map((data) => ({ result: { data } }))),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    },
  );
}

function trpcErrorResponse(
  status: number,
  codeKey: string,
  codeNumber: number,
  message: string,
  extraData: Record<string, unknown> = {},
): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: codeNumber,
        message,
        data: {
          code: codeKey,
          httpStatus: status,
          ...extraData,
        },
      },
    }),
    {
      status,
      headers: { "content-type": "application/json" },
    },
  );
}

test("etaLegacyWsLink emits byte-identical CallFrame JSON over /ws", async () => {
  const ctrl = createSocketHost();
  ctrl.greet();
  const trpc = createEtaTrpcClient(ctrl.host);

  try {
    const queryPromise = trpc.usage.query.query({
      window: "7d",
      provider: null,
    });
    const rawQueryFrame = ctrl.sent.at(-1)!;
    expect(rawQueryFrame).toBe(
      JSON.stringify({
        op: "call",
        target: "usage",
        action: "query",
        requestId: "c1",
        args: { window: "7d", provider: null },
      }),
    );
    ctrl.replyOk("c1", { window: "7d", totalTokens: 10 });
    expect(await queryPromise).toEqual({ window: "7d", totalTokens: 10 });

    const rawPromise = trpc._raw.dispatch.mutate({
      target: "custom",
      action: "ping",
    });
    const rawDispatchFrame = ctrl.sent.at(-1)!;
    expect(rawDispatchFrame).toBe(
      JSON.stringify({
        op: "call",
        target: "custom",
        action: "ping",
        requestId: "c2",
      }),
    );
    ctrl.replyOk("c2", { pong: true });
    expect(await rawPromise).toEqual({ pong: true });
    expect(typeof etaLegacyWsLink).toBe("function");
  } finally {
    ctrl.host.start(null);
  }
});

test("legacy host (supportsTrpc=false) never sends /trpc HTTP requests even when WS is disconnected", async () => {
  const ctrl = createSocketHost();
  ctrl.greet(); // no trpc: true
  let httpHits = 0;
  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async () => {
      httpHits += 1;
      return trpcJsonResponse({});
    }) as typeof fetch,
  });

  try {
    expect(isTrpcHttpAvailable(ctrl.host)).toBe(false);
    ctrl.drop();
    expect(ctrl.host.state().status).toBe("reconnecting");

    await expect(
      trpc.usage.query.query({ window: "7d", provider: null }),
    ).rejects.toThrow();
    await expect(
      trpc.tasks.update.mutate({ taskId: "t1", status: "done" }),
    ).rejects.toThrow();
    expect(httpHits).toBe(0);
    expect(ctrl.host.disconnected()).toBe(true);
  } finally {
    ctrl.host.start(null);
  }
});

test("new host routes HTTP-first (batching concurrent queries), supports preferWs, falls back HTTP->WS when open, and never retries mutations", async () => {
  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });

  let failNextHttp = false;
  const httpRequests: Array<{
    url: string;
    method: string;
    auth: string | null;
    credentials: RequestInit["credentials"] | undefined;
    redirect: RequestInit["redirect"] | undefined;
    body: string | undefined;
  }> = [];

  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async (input, init) => {
      const headers = new Headers(init?.headers);
      const url = String(input);
      httpRequests.push({
        url,
        method: init?.method ?? "GET",
        auth: headers.get("authorization"),
        credentials: init?.credentials,
        redirect: init?.redirect,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (failNextHttp) {
        failNextHttp = false;
        throw new Error("simulated HTTP failure");
      }
      if (url.includes("batch=1")) {
        return trpcBatchJsonResponse([
          { window: "7d", via: "http-batch" },
          ["src-1"],
        ]);
      }
      if (url.includes("usage.query")) {
        return trpcJsonResponse({ window: "7d", via: "http-single" });
      }
      if (url.includes("tasks.update")) {
        return trpcJsonResponse({ updated: true });
      }
      return trpcJsonResponse({ ok: true });
    }) as typeof fetch,
  });

  try {
    expect(isTrpcHttpAvailable(ctrl.host)).toBe(true);

    // 1. Healthy WS -> HTTP-first batches concurrent queries into ONE /trpc request, 0 WS calls
    const sentBeforeBatch = ctrl.sent.length;
    const [batchUsage, batchSources] = await Promise.all([
      trpc.usage.query.query({ window: "7d", provider: null }),
      trpc.diagnostics.sources.query({}),
    ]);
    expect(ctrl.sent.length).toBe(sentBeforeBatch);
    expect(batchUsage).toEqual({ window: "7d", via: "http-batch" });
    expect(batchSources).toEqual(["src-1"]);
    expect(httpRequests).toHaveLength(1);
    expect(httpRequests[0]).toMatchObject({
      method: "GET",
      auth: "Bearer tok-123",
      credentials: "same-origin",
      redirect: "error",
    });
    expect(httpRequests[0]!.url).toContain(
      `http://example.invalid${TRPC_PATH}/usage.query,diagnostics.sources`,
    );
    expect(httpRequests[0]!.url).toContain("batch=1");

    // 2. preferWs -> routes over /ws instead of HTTP
    const wsQuery = trpc.usage.query.query(
      { window: "7d", provider: null },
      { context: { preferWs: true } },
    );
    expect(httpRequests).toHaveLength(1);
    ctrl.replyOk("c1", { window: "7d", via: "ws" });
    expect(await wsQuery).toEqual({ window: "7d", via: "ws" });

    // 3. HTTP query failure while WS is open -> falls back automatically to /ws and succeeds
    failNextHttp = true;
    const fallbackPromise = trpc.usage.query.query({
      window: "7d",
      provider: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(httpRequests).toHaveLength(2);
    ctrl.replyOk("c2", { window: "7d", via: "ws-fallback" });
    expect(await fallbackPromise).toEqual({ window: "7d", via: "ws-fallback" });

    // 4. Custom timeoutMs uses single httpLink (not batch=1)
    const timed = await trpc.usage.query.query(
      { window: "7d", provider: null },
      { context: { timeoutMs: 2500 } },
    );
    expect(timed).toEqual({ window: "7d", via: "http-single" });
    expect(httpRequests[2]!.url).not.toContain("batch=1");

    // 5. Dropped WS -> queries & mutations continue via HTTP without blocking
    ctrl.drop();
    const offlineMutation = await trpc.tasks.update.mutate({
      taskId: "t1",
      status: "done",
    });
    expect(offlineMutation).toEqual({ updated: true });
    expect(httpRequests).toHaveLength(4);
    expect(httpRequests[3]).toMatchObject({
      method: "POST",
      auth: "Bearer tok-123",
    });
    expect(ctrl.host.disconnected()).toBe(false);

    // 6. Mid-flight WS drop on preferWs mutation -> NEVER retries over HTTP
    ctrl.host.reconnect();
    ctrl.greet({ trpc: true });
    const midFlightMutation = trpc.tasks.update.mutate(
      { taskId: "t1", status: "in_progress" },
      { context: { preferWs: true } },
    );
    ctrl.drop();
    let mutationErr: unknown;
    try {
      await midFlightMutation;
    } catch (error) {
      mutationErr = error;
    }
    expect(httpRequests).toHaveLength(4);
    expect(wireErrorOf(mutationErr)?.code).toBe("disconnected");
    expect(ctrl.host.disconnected()).toBe(true);
  } finally {
    ctrl.host.start(null);
  }
});

test("cold-start capability probe enables HTTP-first tRPC before WS connects and guards legacy hosts", async () => {
  // Case A: Capable host advertises x-eta-trpc: 1 on HEAD /.well-known/eta/host while WS is still connecting
  const ctrlNew = createSocketHost();
  const requestsNew: Array<{ method: string; url: string }> = [];
  const trpcNew = createEtaTrpcClient(ctrlNew.host, {
    fetch: (async (input, init) => {
      const method = init?.method ?? "GET";
      const url = String(input);
      requestsNew.push({ method, url });
      if (url.endsWith(WELL_KNOWN_HOST_PATH) && method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { [TRPC_CAPABILITY_HEADER]: "1" },
        });
      }
      if (url.includes("batch=1")) {
        return trpcBatchJsonResponse([{ window: "7d", via: "cold-http" }, []]);
      }
      if (url.includes("tasks.update")) {
        return trpcJsonResponse({ updated: true });
      }
      return trpcJsonResponse({});
    }) as typeof fetch,
  });

  try {
    expect(ctrlNew.host.state().status).toBe("connecting");
    expect(ctrlNew.host.hasConnected()).toBe(false);
    expect(isTrpcHttpAvailable(ctrlNew.host)).toBe(false);

    const [usageRes, sourcesRes] = await Promise.all([
      trpcNew.usage.query.query({ window: "7d", provider: null }),
      trpcNew.diagnostics.sources.query({}),
    ]);
    expect(usageRes).toEqual({ window: "7d", via: "cold-http" });
    expect(sourcesRes).toEqual([]);
    expect(isTrpcHttpProbedForHost(ctrlNew.host)).toBe(true);
    expect(isTrpcHttpAvailable(ctrlNew.host)).toBe(true);

    expect(
      await trpcNew.tasks.update.mutate({ taskId: "t1", status: "done" }),
    ).toEqual({
      updated: true,
    });
    expect(requestsNew.filter((r) => r.method === "HEAD")).toHaveLength(1);
    expect(ctrlNew.sent).toHaveLength(0);
  } finally {
    ctrlNew.host.start(null);
  }

  // Case B: Legacy host omits x-eta-trpc on /.well-known/eta/host -> 0 /trpc requests
  const ctrlOld = createSocketHost();
  const requestsOld: Array<{ method: string; url: string }> = [];
  const trpcOld = createEtaTrpcClient(ctrlOld.host, {
    fetch: (async (input, init) => {
      const method = init?.method ?? "GET";
      const url = String(input);
      requestsOld.push({ method, url });
      if (url.endsWith(WELL_KNOWN_HOST_PATH) && method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return trpcJsonResponse({});
    }) as typeof fetch,
  });

  try {
    await expect(
      trpcOld.usage.query.query({ window: "7d", provider: null }),
    ).rejects.toThrow();
    expect(isTrpcHttpProbedForHost(ctrlOld.host)).toBe(false);
    expect(isTrpcHttpAvailable(ctrlOld.host)).toBe(false);
    // Repeated probe stays cached for this connection without extra HEAD requests.
    expect(
      await probeTrpcCapabilityForHost(ctrlOld.host, async () => {
        requestsOld.push({ method: "HEAD", url: WELL_KNOWN_HOST_PATH });
        return new Response(null, { status: 200 });
      }),
    ).toBe(false);
    expect(requestsOld.every((r) => r.url.endsWith(WELL_KNOWN_HOST_PATH))).toBe(
      true,
    );
    expect(requestsOld).toHaveLength(1);
  } finally {
    ctrlOld.host.start(null);
  }

  // Case C: If WS hello later arrives WITHOUT trpc: true, hello overrides earlier probe.
  const ctrlOverride = createSocketHost();
  try {
    expect(
      await probeTrpcCapabilityForHost(
        ctrlOverride.host,
        (async () =>
          new Response(null, {
            status: 200,
            headers: { [TRPC_CAPABILITY_HEADER]: "1" },
          })) as typeof fetch,
      ),
    ).toBe(true);
    expect(isTrpcHttpAvailable(ctrlOverride.host)).toBe(true);
    ctrlOverride.greet(); // hello without trpc: true
    expect(isTrpcHttpProbedForHost(ctrlOverride.host)).toBe(false);
    expect(isTrpcHttpAvailable(ctrlOverride.host)).toBe(false);
  } finally {
    ctrlOverride.host.start(null);
  }
});

test("serializes HTTP mutations per target while running cross-target mutations concurrently", async () => {
  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });
  ctrl.drop(); // force HTTP fallback

  const order: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async (input) => {
      const url = String(input);
      if (url.includes("sessions.prompt")) {
        order.push("start:sessions.prompt");
        await firstGate;
        order.push("end:sessions.prompt");
        return trpcJsonResponse({ queued: true });
      }
      if (url.includes("sessions.abort")) {
        order.push("start:sessions.abort");
        order.push("end:sessions.abort");
        return trpcJsonResponse({});
      }
      if (url.includes("tasks.update")) {
        order.push("start:tasks.update");
        order.push("end:tasks.update");
        return trpcJsonResponse({});
      }
      return trpcJsonResponse({});
    }) as typeof fetch,
  });

  try {
    const prompt = trpc.sessions.prompt.mutate({
      session: "s1",
      text: "hello",
    });
    const abort = trpc.sessions.abort.mutate({ session: "s1" });
    const otherTarget = trpc.tasks.update.mutate({
      taskId: "t1",
      status: "done",
    });

    // Wait a tick: tasks.update (different target) completes while sessions.abort waits behind prompt.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual([
      "start:sessions.prompt",
      "start:tasks.update",
      "end:tasks.update",
    ]);

    releaseFirst();
    await Promise.all([prompt, abort, otherTarget]);
    expect(order).toEqual([
      "start:sessions.prompt",
      "start:tasks.update",
      "end:tasks.update",
      "end:sessions.prompt",
      "start:sessions.abort",
      "end:sessions.abort",
    ]);
  } finally {
    ctrl.host.start(null);
  }
});

test("preserves ErrorProblem, UnknownOpError, timeout, and silent/noteBlocked parity over HTTP and WS", async () => {
  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });

  let mode: "problem" | "unknown" | "hang" = "problem";
  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async (_input, init) => {
      if (mode === "problem") {
        return trpcErrorResponse(
          400,
          "BAD_REQUEST",
          -32600,
          "the directory is missing",
          {
            etaProblem: { code: "not_found", params: { kind: "dir" } },
          },
        );
      }
      if (mode === "unknown") {
        return trpcErrorResponse(404, "NOT_FOUND", -32004, "unknown op: x.y", {
          etaUnknownOp: true,
        });
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason ?? new Error("aborted"));
        });
      });
    }) as typeof fetch,
  });

  try {
    // Compare WS (preferWs) vs default HTTP-first ErrorProblem
    const wsPromise = trpc.places.list.query(
      { path: "/x" },
      { context: { preferWs: true } },
    );
    ctrl.replyError("c1", "the directory is missing", {
      code: "not_found",
      params: { kind: "dir" },
    });
    let wsErr: unknown;
    try {
      await wsPromise;
    } catch (error) {
      wsErr = error;
    }

    let httpErr: unknown;
    try {
      await trpc.places.list.query({ path: "/x" });
    } catch (error) {
      httpErr = error;
    }

    expect(wsErr instanceof TRPCClientError).toBe(true);
    expect(httpErr instanceof TRPCClientError).toBe(true);
    expect(wireErrorOf(httpErr)?.code).toBe("server");
    expect(wireErrorOf(httpErr)?.problem).toEqual({
      code: "not_found",
      params: { kind: "dir" },
    });
    expect((httpErr as TRPCClientError<EtaAppRouter>).data?.etaProblem).toEqual(
      wireErrorOf(wsErr)?.problem,
    );
    expect(problemText(httpErr)).toBe(problemText(wsErr));
    expect(problemDetail(httpErr)).toBe(problemDetail(wsErr));

    // JSON 404 UnknownOpError must NOT latch HTTP disabled
    mode = "unknown";
    await expect(
      trpc._raw.dispatch.mutate(
        { target: "x", action: "y" },
        { context: { preferHttp: true } },
      ),
    ).rejects.toThrow("unknown op: x.y");
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(false);

    // Timeout normalizes to WireError("timeout") and triggers noteBlocked unless silent
    ctrl.drop();
    mode = "hang";
    let silentTimeoutErr: unknown;
    try {
      await trpc.usage.query.query(
        { window: "7d", provider: null },
        { context: { timeoutMs: 25, silent: true } },
      );
    } catch (error) {
      silentTimeoutErr = error;
    }
    expect(wireErrorOf(silentTimeoutErr)?.code).toBe("timeout");
    expect(ctrl.host.disconnected()).toBe(false);

    // transport.trpc uses defaultSilent: true
    const transport = createTransport(ctrl.host);
    await expect(
      transport.trpc.usage.query.query(
        { window: "7d", provider: null },
        { context: { timeoutMs: 25 } },
      ),
    ).rejects.toThrow();
    expect(ctrl.host.disconnected()).toBe(false);

    // Non-silent default client calls host.noteBlocked() while WS is not open
    await expect(
      trpc.usage.query.query(
        { window: "7d", provider: null },
        { context: { timeoutMs: 25 } },
      ),
    ).rejects.toThrow();
    expect(ctrl.host.disconnected()).toBe(true);
  } finally {
    ctrl.host.start(null);
  }
});

test("SPA-fallback guard latches HTTP disabled on 200 text/html and 404 text/plain without leaking HTML, and resets on new connection", async () => {
  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });

  let httpHits = 0;
  let nextResponse = () =>
    new Response("<!doctype html><html><body>SPA</body></html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });

  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async () => {
      httpHits += 1;
      return nextResponse();
    }) as typeof fetch,
  });

  try {
    // 1. 401/403 non-JSON must NOT latch disabled
    nextResponse = () =>
      new Response("unauthorized", {
        status: 401,
        headers: { "content-type": "text/plain" },
      });
    let authErr: unknown;
    try {
      await trpc.usage.query.query(
        { window: "7d", provider: null },
        { context: { preferHttp: true } },
      );
    } catch (error) {
      authErr = error;
    }
    expect(wireErrorOf(authErr)?.code).toBe("server");
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(false);
    expect(isTrpcHttpAvailable(ctrl.host)).toBe(true);

    // 2. 200 text/html SPA fallback -> latches disabled and does not leak HTML parse error
    nextResponse = () =>
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    ctrl.drop();
    let htmlErr: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      htmlErr = error;
    }
    expect(wireErrorOf(htmlErr)?.code).toBe("server");
    expect(problemDetail(htmlErr)).toBe("HTTP 200: tRPC HTTP unavailable");
    expect(problemDetail(htmlErr)).not.toContain("<");
    expect(ctrl.host.disconnected()).toBe(false);
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(true);
    expect(isTrpcHttpAvailable(ctrl.host)).toBe(false);

    // Subsequent calls bypass HTTP completely while latched disabled
    const hitsBefore = httpHits;
    await expect(
      trpc.usage.query.query({ window: "7d", provider: null }),
    ).rejects.toThrow();
    expect(httpHits).toBe(hitsBefore);

    // Starting a new connection resets the latch
    ctrl.host.start({ origin: "http://example.invalid", token: "tok-123" });
    ctrl.greet({ trpc: true });
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(false);
    expect(isTrpcHttpAvailable(ctrl.host)).toBe(true);

    // 404 text/plain also latches disabled and maps to WireError("server") without noteBlocked
    nextResponse = () =>
      new Response("not found", {
        status: 404,
        headers: { "content-type": "text/plain" },
      });
    await expect(
      trpc.usage.query.query(
        { window: "7d", provider: null },
        { context: { preferHttp: true } },
      ),
    ).rejects.toThrow("HTTP 404: not found");
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(true);
  } finally {
    for (const toast of activeToasts()) dismissToast(toast.id);
    ctrl.host.start(null);
  }
});

test("HTTP 404, 500, and 502 non-JSON responses map to WireError(server), log, toast, and do not trigger noteBlocked, while network errors still trigger noteBlocked", async () => {
  const clearToasts = () => {
    for (const toast of activeToasts()) dismissToast(toast.id);
  };
  clearToasts();

  const warnCalls: unknown[][] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnCalls.push(args);
  };

  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });
  // Drop WS so any false noteBlocked() immediately flips host.disconnected() to true.
  ctrl.drop();

  let mode: "404" | "500" | "502" | "json502" | "network" = "500";
  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async () => {
      if (mode === "404") {
        return new Response("Not Found", {
          status: 404,
          statusText: "Not Found",
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      }
      if (mode === "500") {
        return new Response("Internal Server Error: upstream panic", {
          status: 500,
          statusText: "Internal Server Error",
          headers: { "content-type": "text/plain" },
        });
      }
      if (mode === "502") {
        return new Response(
          "<html><body><h1>502 Bad Gateway</h1></body></html>",
          {
            status: 502,
            statusText: "Bad Gateway",
            headers: { "content-type": "text/html" },
          },
        );
      }
      if (mode === "json502") {
        return new Response(JSON.stringify({ error: "bad gateway" }), {
          status: 502,
          statusText: "Bad Gateway",
          headers: { "content-type": "application/json" },
        });
      }
      throw new TypeError("Failed to fetch");
    }) as typeof fetch,
  });

  try {
    // 1. 500 non-JSON
    mode = "500";
    let err500: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      err500 = error;
    }
    expect(wireErrorOf(err500)?.code).toBe("server");
    expect(problemDetail(err500)).toContain("HTTP 500");
    expect(ctrl.host.disconnected()).toBe(false);
    expect(warnCalls.length).toBeGreaterThan(0);
    expect(JSON.stringify(warnCalls.at(-1))).toContain("usage.query");
    expect(JSON.stringify(warnCalls.at(-1))).toContain("500");
    expect(
      activeToasts().some(
        (t) => t.tone === "red" && t.body?.includes("HTTP 500"),
      ),
    ).toBe(true);

    // 2. 502 HTML non-JSON
    clearToasts();
    mode = "502";
    let err502: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      err502 = error;
    }
    expect(wireErrorOf(err502)?.code).toBe("server");
    expect(problemDetail(err502)).toBe("HTTP 502: Bad Gateway");
    expect(problemDetail(err502)).not.toContain("<");
    expect(ctrl.host.disconnected()).toBe(false);
    expect(
      activeToasts().some(
        (t) => t.tone === "red" && t.body?.includes("HTTP 502"),
      ),
    ).toBe(true);

    // 3. JSON 502 without tRPC err.data.code
    clearToasts();
    mode = "json502";
    let errJson502: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      errJson502 = error;
    }
    expect(wireErrorOf(errJson502)?.code).toBe("server");
    expect(problemDetail(errJson502)).toContain("HTTP 502");
    expect(ctrl.host.disconnected()).toBe(false);
    expect(
      activeToasts().some(
        (t) => t.tone === "red" && t.body?.includes("HTTP 502"),
      ),
    ).toBe(true);

    // 4. 404 non-JSON
    clearToasts();
    mode = "404";
    let err404: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      err404 = error;
    }
    expect(wireErrorOf(err404)?.code).toBe("server");
    expect(problemDetail(err404)).toBe("HTTP 404: Not Found");
    expect(ctrl.host.disconnected()).toBe(false);
    expect(
      activeToasts().some(
        (t) => t.tone === "red" && t.body?.includes("HTTP 404"),
      ),
    ).toBe(true);

    // 5. Genuine fetch network error -> WireError("disconnected") + host.noteBlocked()
    clearToasts();
    ctrl.host.start({ origin: "http://example.invalid", token: "tok-123" });
    ctrl.greet({ trpc: true });
    ctrl.drop();
    mode = "network";
    let netErr: unknown;
    try {
      await trpc.usage.query.query({ window: "7d", provider: null });
    } catch (error) {
      netErr = error;
    }
    expect(wireErrorOf(netErr)?.code).toBe("disconnected");
    expect(ctrl.host.disconnected()).toBe(true);
  } finally {
    console.warn = origWarn;
    clearToasts();
    ctrl.host.start(null);
  }
});

test("legacy-host 200 text/html or 404 falls back to WS cleanly when WS is open without false noteBlocked", async () => {
  const ctrl = createSocketHost();
  ctrl.greet({ trpc: true });

  const trpc = createEtaTrpcClient(ctrl.host, {
    fetch: (async () =>
      new Response("<!doctype html><html><body>SPA</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      })) as typeof fetch,
  });

  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const queryPromise = trpc.places.list.query({ path: "/ws-fallback" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    ctrl.replyOk("c1", { entries: [] });
    const result = await queryPromise;
    expect(result).toEqual({ entries: [] });
    expect(ctrl.host.disconnected()).toBe(false);
    expect(isTrpcHttpDisabledForHost(ctrl.host)).toBe(true);
  } finally {
    console.warn = origWarn;
    ctrl.host.start(null);
  }
});

test("useTrpc reads host context inside Host.Provider and returns cached client", () => {
  expect(() => useTrpc()).toThrow("The Eta host context is missing.");
  const ctrl = createSocketHost();
  try {
    let fromHook: ReturnType<typeof createEtaTrpcClient> | undefined;
    Host.Provider({
      value: ctrl.host,
      get children() {
        fromHook = useTrpc();
        return null;
      },
    });
    expect(fromHook).toBe(createEtaTrpcClient(ctrl.host));
  } finally {
    ctrl.host.start(null);
  }
});
