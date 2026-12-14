import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-width.tsx";

test("NextChatPage updates NextMessageStream and NextComposer column maxWidth reactively when chatWidth changes", async () => {
  const app = await open(fixture, {
    width: 1800,
    height: 900,
    locale: "en-US",
  });

  await app.waitFor("id:next-chat-stream-col");
  await app.waitFor("id:next-composer-col");

  // Default "standard" -> 1040px
  expect(app.layout("id:next-chat-stream-col >> nth=0")?.width).toBe(1040);
  expect(app.layout("id:next-composer-col")?.width).toBe(1040);

  // Switch to "extra-narrow" -> 600px
  await app.press("id:set-width-extra-narrow");
  await app.waitUntil(() => app.layout("id:next-composer-col")?.width === 600);
  expect(app.layout("id:next-chat-stream-col >> nth=0")?.width).toBe(600);
  expect(app.layout("id:next-composer-col")?.width).toBe(600);

  // Switch to "compact" -> 640px
  await app.press("id:set-width-compact");
  await app.waitUntil(() => app.layout("id:next-composer-col")?.width === 640);
  expect(app.layout("id:next-chat-stream-col >> nth=0")?.width).toBe(640);
  expect(app.layout("id:next-composer-col")?.width).toBe(640);

  // Switch to "wide" (full) -> spans full available column (> 1040px)
  await app.press("id:set-width-wide");
  await app.waitUntil(
    () => (app.layout("id:next-composer-col")?.width ?? 0) > 1040,
  );
  expect(app.layout("id:next-chat-stream-col >> nth=0")?.width).toBe(
    app.layout("id:next-composer-col")?.width,
  );

  // Switch back to "standard" -> 1040px
  await app.press("id:set-width-standard");
  await app.waitUntil(() => app.layout("id:next-composer-col")?.width === 1040);
  expect(app.layout("id:next-chat-stream-col >> nth=0")?.width).toBe(1040);
  expect(app.layout("id:next-composer-col")?.width).toBe(1040);
});
