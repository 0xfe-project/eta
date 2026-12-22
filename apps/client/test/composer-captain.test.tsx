import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/composer-captain.tsx";

test("Next UI never offers @Captain in group mentions, recipient pills, or member list", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");

  expect(app.shows("id:next-recipient-captain")).toBe(false);
  expect(app.shows("id:next-recipient-neon")).toBe(true);
  expect(app.shows("id:next-member-card-captain")).toBe(false);

  // Typing @ only offers regular group members, never Captain.
  await app.type("id:next-composer-input", "@");
  await app.waitFor("role:listbox");
  expect(app.count("label:Mention Captain")).toBe(0);
  expect(app.shows("label:Mention Neon")).toBe(true);
  expect(app.shows("label:Mention Gold")).toBe(true);
});

test("Legacy UI never offers @Captain in group mentions, recipient pills, or member list", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:switch-ui-mode");
  await app.waitFor("id:eta-editor");

  expect(app.shows("label:Captain")).toBe(false);
  expect(app.shows("label:Neon")).toBe(true);

  await app.type("id:eta-editor", "@");
  await app.waitFor("role:listbox");
  expect(app.count("label:Mention Captain")).toBe(0);
  expect(app.shows("label:Mention Neon")).toBe(true);
  expect(app.shows("label:Mention Gold")).toBe(true);

  // Even if legacy fixture data temporarily includes Captain in members, Legacy ConversationMembers hides it.
  await app.press("id:toggle-captain-joined");
  expect(app.shows("label:Captain")).toBe(false);
});
