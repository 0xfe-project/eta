import type { HostStorage } from "../src/app/saved-hosts";
import type { NearbyHost } from "../src/services/nearby-hosts";
import { expect, test } from "nsh/test";
import { findSavedHostAgain } from "../src/app/find-host-again";
import {
  createSavedHosts,
  parseSavedHosts,
  SAVED_HOSTS_KEY,
} from "../src/app/saved-hosts";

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
  token: "tok",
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

test("a saved host that moved is found by its id and saved at its new address, name and token kept", async () => {
  const { store, storage } = await savedWith([studio]);
  const next = await findSavedHostAgain(
    store,
    { origin: studio.origin, token: "tok" },
    found([
      { name: "Other", origin: "http://192.168.1.4:8787", hostId: "h2" },
      { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
    ]),
  );
  expect(next).toEqual({ origin: "http://192.168.1.7:8787", token: "tok" });
  expect(parseSavedHosts(storage.data.get(SAVED_HOSTS_KEY))).toEqual([
    { ...studio, origin: "http://192.168.1.7:8787" },
  ]);
});

test("no other host takes a saved host's place, and a host without a known id is not looked for", async () => {
  const other = found([
    { name: "Other", origin: "http://192.168.1.4:8787", hostId: "h2" },
  ]);
  const { store } = await savedWith([studio]);
  expect(
    await findSavedHostAgain(store, { origin: studio.origin }, other),
  ).toBeUndefined();

  const { hostId: _, ...withoutId } = studio;
  const unknown = await savedWith([withoutId]);
  expect(
    await findSavedHostAgain(
      unknown.store,
      { origin: studio.origin },
      found([
        { name: "Studio", origin: "http://192.168.1.7:8787", hostId: "h1" },
      ]),
    ),
  ).toBeUndefined();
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
