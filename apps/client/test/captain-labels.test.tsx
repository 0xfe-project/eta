import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/captain-labels.tsx";

test("Next UI renders steward-direct and captain-mediated coordination badges cleanly", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-coord-outbound-badge-msg-out-steward");
  expect(app.texts()).toContain("→ Beta");
  expect(app.shows("id:next-coord-resolution-badge-msg-res-steward")).toBe(
    true,
  );
  expect(app.texts()).toContain("From Beta · Replied");
  expect(app.texts()).toContain("From Beta · Declined");

  expect(app.shows("id:next-coord-outbound-badge-msg-out-cap")).toBe(true);
  expect(app.texts()).toContain("→ Captain");
  expect(app.shows("id:next-captain-badge-msg-res-cap")).toBe(true);
  expect(app.shows("id:next-captain-resolution-badge-msg-res-cap")).toBe(true);
  expect(app.texts()).toContain("Replied to Neon");
  expect(app.texts()).toContain("Declined · Neon");

  // Switch to inbound view: shows clean source label and human prose without raw internal prompt.
  await app.press("id:switch-view");
  await app.waitFor("id:next-group-request-badge-msg-in");
  expect(app.texts()).toContain("From Alpha · Neon");
  expect(
    app.texts().some((t) => t.includes("Need Group B to verify deploy flags.")),
  ).toBe(true);
  expect(app.texts().some((t) => t.includes("RAW INTERNAL PROMPT"))).toBe(
    false,
  );
});

test("Legacy UI renders steward-direct and captain-mediated coordination badges cleanly", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:switch-ui");
  await app.waitFor("id:coord-outbound-badge-msg-out-steward");
  expect(app.texts()).toContain("→ Beta");
  expect(app.shows("id:coord-resolution-badge-msg-res-steward")).toBe(true);
  expect(app.texts()).toContain("From Beta · Replied");
  expect(app.texts()).toContain("From Beta · Declined");

  expect(app.shows("id:coord-outbound-badge-msg-out-cap")).toBe(true);
  expect(app.texts()).toContain("→ Captain");
  expect(app.shows("id:captain-badge-msg-res-cap")).toBe(true);
  expect(app.shows("id:captain-resolution-badge-msg-res-cap")).toBe(true);
  expect(app.texts()).toContain("Replied to Neon");
  expect(app.texts()).toContain("Declined · Neon");

  await app.press("id:switch-view");
  await app.waitFor("id:group-request-badge-msg-in");
  expect(app.texts()).toContain("From Alpha · Neon");
  expect(
    app.texts().some((t) => t.includes("Need Group B to verify deploy flags.")),
  ).toBe(true);
  expect(app.texts().some((t) => t.includes("RAW INTERNAL PROMPT"))).toBe(
    false,
  );
});
