import { TRPC_CAPABILITY_HEADER } from "@eta/client-contracts";
import { lifecycle } from "nsh";
import { expect, test } from "nsh/test";
import {
  environmentManager,
  focusManager,
  installQueryRuntime,
  onlineManager,
} from "tanstack-query-nsh";
import {
  bindHostToQueryRuntime,
  createEtaQueryClient,
  createScopedQueryClient,
  getQueryClientsForOrigin,
  registerOriginClientLifecycle,
} from "../src/api/eta-query";
import { createTransport } from "../src/api/transport";
import { probeTrpcCapabilityForHost } from "../src/api/trpc";
import { createHost } from "../src/services/host";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("installQueryRuntime forces non-server mode even without window and enables timers", async () => {
  expect(typeof (globalThis as { window?: unknown }).window).toBe("undefined");
  installQueryRuntime();
  expect(environmentManager.isServer()).toBe(false);

  const host = createHost();
  host.state.update((prev) => ({ ...prev, status: "open" }));
  const client = createEtaQueryClient(host);

  try {
    let calls = 0;
    const key = ["runtime", "timers"] as const;
    const value = await client.fetchQuery({
      queryKey: key,
      queryFn: async () => {
        calls += 1;
        return `tick-${calls}`;
      },
      staleTime: 20,
      gcTime: 45,
    });
    expect(value).toBe("tick-1");
    expect(
      client.getQueryCache().find({ queryKey: key })?.isStaleByTime(20),
    ).toBe(false);

    await sleep(30);
    const staleQuery = client.getQueryCache().find({ queryKey: key });
    expect(staleQuery).toBeDefined();
    expect(staleQuery?.isStaleByTime(20)).toBe(true);

    // Waiting past gcTime (45ms from settle) must garbage-collect unmounted entries.
    await sleep(50);
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined();
  } finally {
    client.clear();
  }
});

test("bindHostToQueryRuntime bridges WS online status, cold-start HTTP capability, pause flag, and nsh lifecycle", async () => {
  const host = createHost();
  host.address.set({ origin: "http://cold-start.invalid" });
  const dispose = bindHostToQueryRuntime(host);
  try {
    expect(focusManager.isFocused()).toBe(lifecycle() === "active");
    expect(onlineManager.isOnline()).toBe(false);

    // Cold-start probe enables onlineManager while WS is still connecting!
    expect(
      await probeTrpcCapabilityForHost(
        host,
        (async () =>
          new Response(null, {
            status: 200,
            headers: { [TRPC_CAPABILITY_HEADER]: "1" },
          })) as typeof fetch,
      ),
    ).toBe(true);
    expect(onlineManager.isOnline()).toBe(true);

    host.paused.set(true);
    expect(onlineManager.isOnline()).toBe(false);
    host.paused.set(false);
    expect(onlineManager.isOnline()).toBe(true);

    // Simulated WS hello without trpc: true overrides cold-start probe on legacy hosts.
    host.hasConnected.set(true);
    host.state.update((prev) => ({ ...prev, status: "open" }));
    expect(onlineManager.isOnline()).toBe(true);

    host.paused.set(true);
    expect(onlineManager.isOnline()).toBe(false);

    host.paused.set(false);
    expect(onlineManager.isOnline()).toBe(true);

    host.state.update((prev) => ({ ...prev, status: "reconnecting" }));
    expect(onlineManager.isOnline()).toBe(false);

    // New hosts supporting tRPC HTTP stay online while WS reconnects unless paused or latched off.
    host.state.update((prev) => ({
      ...prev,
      status: "reconnecting",
      supportsTrpc: true,
    }));
    expect(onlineManager.isOnline()).toBe(true);

    host.paused.set(true);
    expect(onlineManager.isOnline()).toBe(false);

    host.paused.set(false);
    expect(onlineManager.isOnline()).toBe(true);
  } finally {
    dispose();
  }
  expect(onlineManager.isOnline()).toBe(false);
});

test("createScopedQueryClient retains cache across same-origin reconnects and clears on origin switch", () => {
  const originAlpha = "http://alpha.invalid";
  const originBeta = "http://beta.invalid";
  const host = createHost();
  host.address.set({ origin: originAlpha });
  host.state.update((prev) => ({ ...prev, status: "open" }));

  const events: string[] = [];
  const unsubLifecycle = registerOriginClientLifecycle({
    onBind(origin) {
      events.push(`bind:${origin}`);
    },
    onClear(origin) {
      events.push(`clear:${origin}`);
    },
  });

  const scoped = createScopedQueryClient(host);
  try {
    const clientAlpha = scoped();
    expect(events).toContain(`bind:${originAlpha}`);
    expect(getQueryClientsForOrigin(originAlpha)).toEqual([clientAlpha]);

    clientAlpha.setQueryData(["alpha", "item"], "preserved-value");

    // Transient WS drop & same-origin reconnect keeps exact QueryClient and cached data.
    host.state.update((prev) => ({ ...prev, status: "reconnecting" }));
    host.state.update((prev) => ({ ...prev, status: "open" }));
    expect(scoped()).toBe(clientAlpha);
    expect(scoped().getQueryData(["alpha", "item"])).toBe("preserved-value");

    // Switching hosts clears alpha's QueryClient and binds a new empty one for beta.
    host.address.set({ origin: originBeta });
    const clientBeta = scoped();
    expect(clientBeta).not.toBe(clientAlpha);
    expect(events).toContain(`clear:${originAlpha}`);
    expect(events).toContain(`bind:${originBeta}`);
    expect(getQueryClientsForOrigin(originAlpha)).toEqual([]);
    expect(getQueryClientsForOrigin(originBeta)).toEqual([clientBeta]);
    expect(clientAlpha.getQueryData(["alpha", "item"])).toBeUndefined();
    expect(clientBeta.getQueryData(["alpha", "item"])).toBeUndefined();
  } finally {
    scoped.dispose();
    unsubLifecycle();
  }
  expect(events).toContain(`clear:${originBeta}`);
  expect(getQueryClientsForOrigin(originBeta)).toEqual([]);
});

test("createTransport sends silent typed trpc calls and guards disconnected http calls", async () => {
  const host = createHost();
  const seenCalls: Array<{
    target: string;
    action: string;
    args: unknown;
    options: unknown;
  }> = [];
  host.call = async <T>(
    target: string,
    action: string,
    args?: unknown,
    options?: unknown,
  ) => {
    seenCalls.push({ target, action, args, options });
    return { subscriptions: [], observedAt: null } as T;
  };

  const transport = createTransport(host);
  await expect(transport.http("/attachments/att-1")).rejects.toThrow(
    "Connect to an Eta host first.",
  );

  host.address.set({ origin: "http://alpha.invalid", token: "secret-tok" });
  const res = await transport.trpc.usage.subscriptions.query(
    { fresh: true },
    { context: { timeoutMs: 2500 } },
  );
  expect(res).toEqual({ subscriptions: [], observedAt: null });
  expect(seenCalls).toEqual([
    {
      target: "usage",
      action: "subscriptions",
      args: { fresh: true },
      options: { timeoutMs: 2500, silent: true },
    },
  ]);
});
