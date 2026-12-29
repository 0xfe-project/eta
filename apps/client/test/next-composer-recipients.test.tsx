import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-composer-recipients.tsx";

test("NextComposer defaults to steward, never everyone, and supports toggles and @mentions", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  const isSelected = (id: string) =>
    app.accessibility(`id:${id}`)?.selected === true;

  // 1. With steward ("neon"): only Neon is selected, not Gold; the Everyone chip
  //    (our parity addition) is present but never selected by default
  expect(isSelected("next-recipient-everyone")).toBe(false);
  expect(isSelected("next-recipient-neon")).toBe(true);
  expect(isSelected("next-recipient-gold")).toBe(false);

  // Sending without explicit selection omits `mentions` so host routes to steward
  await app.type("id:next-composer-input", "Hello steward");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes("Hello steward")),
  );
  expect(app.texts().find((t) => t.startsWith("SENT:"))).toBe(
    'SENT:{"conversationId":"conv-1","text":"Hello steward"}',
  );

  // 2. Toggling individual members updates selection & mentions
  await app.press("id:next-recipient-gold");
  expect(isSelected("next-recipient-neon")).toBe(true);
  expect(isSelected("next-recipient-gold")).toBe(true);

  await app.press("id:next-recipient-neon");
  expect(isSelected("next-recipient-neon")).toBe(false);
  expect(isSelected("next-recipient-gold")).toBe(true);

  await app.type("id:next-composer-input", "Hello Gold");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("Hello Gold")));
  expect(app.texts().find((t) => t.startsWith("SENT:"))).toBe(
    'SENT:{"conversationId":"conv-1","text":"Hello Gold","mentions":["gold"]}',
  );

  // Deselecting the last explicit member returns to steward (NOT all members)
  await app.press("id:next-recipient-gold");
  expect(isSelected("next-recipient-neon")).toBe(true);
  expect(isSelected("next-recipient-gold")).toBe(false);

  // 3. Without steward: nobody is highlighted (NOT all members)
  await app.press("id:toggle-steward-btn");
  expect(isSelected("next-recipient-neon")).toBe(false);
  expect(isSelected("next-recipient-gold")).toBe(false);

  // 4. Explicit @mention in text resolves target even without steward
  await app.type("id:next-composer-input", "@Gold check this");
  expect(isSelected("next-recipient-neon")).toBe(false);
  expect(isSelected("next-recipient-gold")).toBe(true);
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes("@Gold check this")),
  );
  expect(app.texts().find((t) => t.startsWith("SENT:"))).toBe(
    'SENT:{"conversationId":"conv-1","text":"@Gold check this","mentions":["gold"]}',
  );
});

test("a menu pick after a full-width colon selects and sends only the named member", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });
  await app.type("id:next-composer-input", "请看：@Go");
  await app.press("label:Mention Gold");
  await app.type("id:next-composer-input", "hello");
  expect(app.accessibility("id:next-recipient-gold")?.selected).toBe(true);
  expect(app.accessibility("id:next-recipient-neon")?.selected === true).toBe(
    false,
  );
  await app.press("id:next-composer-send-btn");
  await app.waitFor(
    'text:SENT:{"conversationId":"conv-1","text":"请看：@Gold hello","mentions":["gold"]}',
  );
});
