import type { HostStorage } from "../src/app/saved-hosts";
import type { NearbyHost } from "../src/services/nearby-hosts";
import { createHostRelocateProof } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { findSavedHostAgain } from "../src/app/find-host-again";
import {
  createSavedHosts,
  parseSavedHosts,
  SAVED_HOSTS_KEY,
} from "../src/app/saved-hosts";
import { activeToasts, dismissToast } from "../src/shared/toast-store";

function memoryStorage(initial: Record<string, string>): HostStorage & {
  data: Map<string, string>;
} {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
}

const studio = {
  origin: "http://192.168.1.3:8787",
  token: "tok-studio-secret",
  name: "Studio",
  lastConnectedAt: 100,
  version: "0.6.0",
  hostId: "h1",
};

async function savedWith(hosts: object[]) {
  const storage = memoryStorage({ [SAVED_HOSTS_KEY]: JSON.stringify(hosts) });
  const store = createSavedHosts({ storage, syncLegacy: false });
  await store.load();
  return { store, storage };
}

const found = (hosts: NearbyHost[]) => () => Promise.resolve(hosts);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeProbe(
  handler: (
    url: URL,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  const calls: { url: URL; init: RequestInit | undefined }[] = [];
  const fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url,
    );
    calls.push({ url, init });
    return await handler(url, init);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function clearToasts(): void {
  for (const toast of activeToasts()) dismissToast(toast.id);
}

function validProbe(token: string, hostId: string) {
  return makeProbe((url) =>
    jsonResponse({
      hostId,
      proof: createHostRelocateProof({
        token,
        hostId,
        origin: url.origin,
        nonce: url.searchParams.get("nonce") ?? "",
      }),
    }),
  );
}

test("a saved host with a valid origin-bound proof relocates using zero credentials and redirect error", async () => {
  const { store, storage } = await savedWith([studio]);
  const probe = makeProbe((url) => {
    const nonce = url.searchParams.get("nonce") ?? "";
    return jsonResponse({
      hostId: studio.hostId,
      proof: createHostRelocateProof({
        token: studio.token,
        hostId: studio.hostId,
        origin: url.origin,
        nonce,
      }),
    });
  });

  const next = await findSavedHostAgain(
    store,
    { origin: studio.origin, token: studio.token },
    found([
      { name: "Other", origin: "http://192.168.1.4:8787", hostId: "h2" },
      { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
    ]),
    probe.fetchImpl,
  );

  expect(next).toEqual({
    origin: "http://192.168.1.7:8787",
    token: studio.token,
  });
  expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))).toEqual([
    { ...studio, origin: "http://192.168.1.7:8787" },
  ]);
  expect(probe.calls).toHaveLength(1);
  const call = probe.calls[0]!;
  expect(call.url.origin).toBe("http://192.168.1.7:8787");
  expect(call.url.pathname).toBe("/.well-known/eta/host");
  expect(/^[\da-f]{64}$/.test(call.url.searchParams.get("nonce") ?? "")).toBe(
    true,
  );
  expect(call.init?.method).toBe("GET");
  expect(call.init?.credentials).toBe("omit");
  expect(call.init?.redirect).toBe("error");
  expect(call.init?.headers).toBeUndefined();
});

test("the user is told a moved host's name and the address it answers at now", async () => {
  clearToasts();
  const unnamed = {
    ...studio,
    name: undefined,
    hostId: "h3",
    origin: "http://192.168.1.5:8787",
  };
  const { store } = await savedWith([studio, unnamed]);
  const nearby = found([
    { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
    { name: "Den", origin: "http://192.168.1.9:8787", hostId: "h3" },
  ]);

  await findSavedHostAgain(
    store,
    { origin: studio.origin },
    nearby,
    validProbe(studio.token, "h1").fetchImpl,
  );
  await findSavedHostAgain(
    store,
    { origin: unnamed.origin },
    nearby,
    validProbe(unnamed.token, "h3").fetchImpl,
  );

  expect(activeToasts().map(({ title, body }) => ({ title, body }))).toEqual([
    { title: "Studio changed its address", body: "Now at 192.168.1.7:8787" },
    {
      title: "192.168.1.5:8787 changed its address",
      body: "Now at 192.168.1.9:8787",
    },
  ]);
});

test("wrong proof, missing proof, and wrong hostId are rejected without moving the host", async () => {
  const { store, storage } = await savedWith([studio]);
  clearToasts();
  const responses: Response[] = [
    jsonResponse({ hostId: "h1", proof: "0".repeat(64) }),
    jsonResponse({ hostId: "h1" }),
    jsonResponse({
      hostId: "h2",
      proof: createHostRelocateProof({
        token: studio.token,
        hostId: "h1",
        origin: "http://192.168.1.7:8787",
        nonce: "a".repeat(64),
      }),
    }),
  ];

  for (const response of responses) {
    const probe = makeProbe(() => response.clone());
    const next = await findSavedHostAgain(
      store,
      { origin: studio.origin, token: studio.token },
      found([
        { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
      ]),
      probe.fetchImpl,
    );
    expect(next).toBeUndefined();
    expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))).toEqual([
      studio,
    ]);
  }
  expect(activeToasts()).toEqual([]);
});

test("same-LAN relay proof signed for the real origin is rejected on the attacker origin", async () => {
  const { store, storage } = await savedWith([studio]);
  const realOrigin = "http://192.168.1.7:8787";
  const attackerOrigin = "http://192.168.1.99:8787";
  const probe = makeProbe((url) => {
    const nonce = url.searchParams.get("nonce") ?? "";
    return jsonResponse({
      hostId: studio.hostId,
      proof: createHostRelocateProof({
        token: studio.token,
        hostId: studio.hostId,
        origin: realOrigin,
        nonce,
      }),
    });
  });

  const next = await findSavedHostAgain(
    store,
    { origin: studio.origin, token: studio.token },
    found([{ name: "Studio", origin: attackerOrigin, hostId: "h1" }]),
    probe.fetchImpl,
  );
  expect(next).toBeUndefined();
  expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))).toEqual([studio]);
});

test("spoofed first candidates are skipped with fresh nonces until a real candidate verifies", async () => {
  const { store, storage } = await savedWith([studio]);
  const fakeRedirect = "http://192.168.1.98:8787";
  const fakeRelay = "http://192.168.1.99:8787";
  const realOrigin = "http://192.168.1.7:8787";

  const probe = makeProbe((url) => {
    const nonce = url.searchParams.get("nonce") ?? "";
    if (url.origin === fakeRedirect) {
      throw new Error("redirect refused");
    }
    if (url.origin === fakeRelay) {
      return jsonResponse({
        hostId: studio.hostId,
        proof: createHostRelocateProof({
          token: studio.token,
          hostId: studio.hostId,
          origin: realOrigin,
          nonce,
        }),
      });
    }
    return jsonResponse({
      hostId: studio.hostId,
      proof: createHostRelocateProof({
        token: studio.token,
        hostId: studio.hostId,
        origin: url.origin,
        nonce,
      }),
    });
  });

  const next = await findSavedHostAgain(
    store,
    { origin: studio.origin, token: studio.token },
    found([
      { name: "Studio", origin: fakeRedirect, hostId: "h1" },
      { name: "Studio", origin: fakeRelay, hostId: "h1" },
      { name: "Studio", origin: realOrigin, hostId: "h1" },
    ]),
    probe.fetchImpl,
  );

  expect(next).toEqual({ origin: realOrigin, token: studio.token });
  expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))).toEqual([
    { ...studio, origin: realOrigin },
  ]);
  expect(probe.calls.map((c) => c.url.origin)).toEqual([
    fakeRedirect,
    fakeRelay,
    realOrigin,
  ]);
  const nonces = probe.calls.map((c) => c.url.searchParams.get("nonce"));
  expect(new Set(nonces).size).toBe(3);
});

test("tokenless, blank-token, local, and unknown-id saved hosts refuse relocation without browsing", async () => {
  const { hostId: _h, ...withoutId } = studio;
  const { token: _t, ...withoutToken } = studio;
  const cases = [
    withoutId,
    withoutToken,
    { ...studio, token: "   " },
    { ...studio, local: true },
  ];

  for (const entry of cases) {
    const { store } = await savedWith([entry]);
    let browsed = 0;
    let probed = 0;
    const next = await findSavedHostAgain(
      store,
      { origin: studio.origin },
      async () => {
        browsed += 1;
        return [
          { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
        ];
      },
      (async () => {
        probed += 1;
        return jsonResponse({});
      }) as typeof fetch,
    );
    expect(next).toBeUndefined();
    expect(browsed).toBe(0);
    expect(probed).toBe(0);
  }
});

test("a saved host keeps its id across reconnects and storage", async () => {
  const { store, storage } = await savedWith([
    { origin: "http://192.168.1.3:8787", lastConnectedAt: 100 },
  ]);
  store.noteHostId("http://192.168.1.3:8787", "h1");
  store.remember({ origin: "http://192.168.1.3:8787" });
  expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))[0]?.hostId).toBe(
    "h1",
  );
});
