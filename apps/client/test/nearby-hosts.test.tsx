import { expect, open, test } from "nsh/test";
import { reachableHost } from "../src/services/nearby-hosts";

const fixture = "./fixtures/nearby-hosts.tsx";

test("lists the hosts found on this network that are not saved, and picks one when pressed", async () => {
  const app = await open(fixture, { width: 900, height: 600, locale: "en-US" });
  await app.waitFor("text:On this network");
  expect(app.shows("label:Studio")).toBe(true);
  expect(app.shows("label:Saved box")).toBe(false);
  await app.press("label:Studio");
  await app.waitFor("text:Picked: http://192.168.1.3:8787");
});

test("says how to let the app look when the system refused local network access", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 600,
    locale: "en-US",
    storage: { found: "denied" },
  });
  await app.waitFor(
    "text:Allow Local Network for Eta in System Settings to find the hosts on this network.",
  );
});

/** Hosts that answer their id at these origins; every other address is out of reach. */
function answering(ids: Record<string, string>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const { origin } = new URL(String(input));
    const hostId = ids[origin];
    if (hostId === undefined) throw new Error(`no route to ${origin}`);
    return Response.json({ hostId });
  }) as typeof fetch;
}

const windowsBox = {
  name: "Windows box",
  host: "eta-h1.local.",
  port: 8787,
  addresses: ["172.18.208.1", "192.168.31.34", "192.168.40.1", "fd00:6868::1"],
  txt: { hostId: "h1" },
};

test("dials a found host at the address it answers at, not at its virtual adapters", async () => {
  expect(
    await reachableHost(
      windowsBox,
      answering({ "http://192.168.31.34:8787": "h1" }),
    ),
  ).toEqual({
    name: "Windows box",
    origin: "http://192.168.31.34:8787",
    hostId: "h1",
  });
});

test("dials a found host at an IPv6 address in brackets when only that one answers", async () => {
  expect(
    await reachableHost(
      windowsBox,
      answering({ "http://[fd00:6868::1]:8787": "h1" }),
    ),
  ).toEqual({
    name: "Windows box",
    origin: "http://[fd00:6868::1]:8787",
    hostId: "h1",
  });
});

test("leaves out a found host when another host answers at its address, or none does", async () => {
  expect(
    await reachableHost(
      windowsBox,
      answering({ "http://172.18.208.1:8787": "h2" }),
    ),
  ).toBeUndefined();
  expect(await reachableHost(windowsBox, answering({}))).toBeUndefined();
});
