import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/composer-captain.tsx";

test("Next UI offers @Captain in fresh group mentions without sticky pill or member card, and sends mentions cleanly while steward is working", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-composer-input");

  // Captain is not a sticky recipient pill or member card before joining.
  expect(app.shows("id:next-recipient-captain")).toBe(false);
  expect(app.shows("id:next-recipient-neon")).toBe(true);
  expect(app.shows("id:next-member-card-captain")).toBe(false);

  // Typing @ shows Mention Captain alongside regular members.
  await app.type("id:next-composer-input", "@");
  await app.waitFor("role:listbox");
  expect(app.count("label:Mention Captain")).toBe(1);
  expect(app.shows("label:Mention Neon")).toBe(true);

  // Deduplicates when Captain is already a participant.
  await app.press("id:toggle-captain-joined");
  await app.waitUntil(() => app.shows("id:next-recipient-captain"));
  expect(app.count("label:Mention Captain")).toBe(1);
  await app.press("id:toggle-captain-joined");
  await app.waitUntil(() => !app.shows("id:next-recipient-captain"));
  expect(app.count("label:Mention Captain")).toBe(1);

  // Picking Mention Captain and sending produces mentions: ["captain"] without holding on busy steward Neon.
  await app.press("label:Mention Captain");
  await app.type("id:next-composer-input", "check this");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .some((t) =>
        t.startsWith('SENT:{"conversationId":"conv-1","text":"@Captain'),
      ),
  );
  expect(app.texts().some((t) => t.includes('"mentions":["captain"]'))).toBe(
    true,
  );
  expect(app.shows("id:next-held-messages")).toBe(false);

  // Typing @Captain directly (without picking from menu) also resolves to Captain.
  await app.type("id:next-composer-input", "@Captain ping");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .includes(
        'SENT:{"conversationId":"conv-1","text":"@Captain ping","mentions":["captain"]}',
      ),
  );
});

test("Legacy UI offers @Captain in fresh group mentions without sticky pill or member row, and sends mentions cleanly", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:switch-ui-mode");
  await app.waitFor("id:eta-editor");

  // Captain does not show in legacy sticky recipient pills or member list before joining.
  expect(app.shows("label:Captain")).toBe(false);
  expect(app.shows("label:Neon")).toBe(true);

  await app.type("id:eta-editor", "@");
  await app.waitFor("role:listbox");
  expect(app.count("label:Mention Captain")).toBe(1);
  expect(app.shows("label:Mention Neon")).toBe(true);

  await app.press("label:Mention Captain");
  await app.type("id:eta-editor", "status?");
  await app.keyboard.press("enter");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) =>
          t.startsWith("SENT:") &&
          t.includes("@Captain status?") &&
          t.includes('"mentions":["captain"]'),
      ),
  );
});
