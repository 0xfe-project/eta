import { expect, open, test } from "nsh/test";
import { nearbyHostOf } from "../src/services/nearby-hosts";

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

test("dials a found host at its first address, with brackets around IPv6, and keeps its id", () => {
  expect(
    nearbyHostOf({
      name: "Studio",
      host: "studio.local.",
      port: 8787,
      addresses: ["192.168.1.3", "2001:db8::1"],
      txt: { hostId: "h1" },
    }),
  ).toEqual({
    name: "Studio",
    origin: "http://192.168.1.3:8787",
    hostId: "h1",
  });
  expect(
    nearbyHostOf({
      name: "V6",
      host: "v6.local.",
      port: 8787,
      addresses: ["2001:db8::1"],
      txt: {},
    }),
  ).toEqual({ name: "V6", origin: "http://[2001:db8::1]:8787" });
  expect(
    nearbyHostOf({
      name: "None",
      host: "n.local.",
      port: 1,
      addresses: [],
      txt: {},
    }),
  ).toBeUndefined();
});
