import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-send.tsx";

test("NextChatPage keeps all prior and new messages visible across first send, streaming reply, and follow-up sends", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Empty state initially
  expect(app.shows("id:next-chat-stream")).toBe(true);
  expect(app.shows("No messages yet")).toBe(true);

  // 2. Send first message
  await app.type("id:next-composer-input", "First message in empty chat");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:First message in empty chat");

  expect(app.shows("No messages yet")).toBe(false);
  expect(app.texts()).toContain("First message in empty chat");

  // 3. Agent starts streaming with partial/undefined fields, then streams text
  await app.press("id:sim-stream-start");
  await app.waitFor("text:Neon");
  expect(app.texts()).toContain("First message in empty chat");

  await app.press("id:sim-stream-chunk");
  await app.waitFor("text:Streaming reply chunk. ");
  expect(app.texts()).toContain("First message in empty chat");

  // 4. Send follow-up message while agent reply is present
  await app.type("id:next-composer-input", "Follow-up message while replying");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Follow-up message while replying");

  // 5. All prior and new messages remain visible and stream is non-empty
  const texts = app.texts();
  expect(texts).toContain("First message in empty chat");
  expect(texts).toContain("Streaming reply chunk. ");
  expect(texts).toContain("Follow-up message while replying");
  expect(app.shows("id:next-chat-stream")).toBe(true);
});
