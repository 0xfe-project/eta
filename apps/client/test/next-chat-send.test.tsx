import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-send.tsx";

test("NextChatPage keeps all prior and new messages visible across first send, streaming reply, and follow-up sends", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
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
  expect(app.shows("label:Move to task")).toBe(false);
  expect(app.texts()).not.toContain("Handoff ended without creating a task.");
  expect(app.texts()).toContain("First message in empty chat");

  await app.press("id:sim-stream-chunk");
  await app.waitFor("text:Streaming reply chunk.");
  expect(app.texts()).toContain("First message in empty chat");

  // 4. Send follow-up message while agent reply is present
  await app.type("id:next-composer-input", "Follow-up message while replying");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Follow-up message while replying");

  // 5. All prior and new messages remain visible and stream is non-empty
  const texts = app.texts();
  expect(texts).toContain("First message in empty chat");
  expect(texts).toContain("Streaming reply chunk.");
  expect(texts).toContain("Follow-up message while replying");
  expect(app.shows("id:next-chat-stream")).toBe(true);
});

test("NextChatPage handles 10+ consecutive sends, active streaming process toggle, and conversation switches", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // Start an active streaming reply and toggle its process box
  await app.press("id:sim-working-start");
  await app.waitFor("id:next-process-window");
  await app.press("label:Thinking process");
  await app.press("label:Thinking process");

  // Send 10 consecutive messages (short, multiline, fenced code block)
  for (let i = 1; i <= 10; i++) {
    if (i === 5) {
      await app.type("id:next-composer-input", "Multiline #5");
      await app.keyboard.press("shift+enter");
      await app.type("id:next-composer-input", "Line 2");
      await app.keyboard.press("shift+enter");
      await app.type("id:next-composer-input", "Line 3");
      await app.press("id:next-composer-send-btn");
      await app.waitUntil(() =>
        app
          .texts()
          .some((t) => t.includes("Multiline #5") && t.includes("Line 3")),
      );
    } else if (i === 8) {
      await app.type("id:next-composer-input", "```ts");
      await app.keyboard.press("enter");
      await app.type("id:next-composer-input", "const ok = true;");
      await app.press("id:next-composer-send-btn");
      await app.waitFor("text:const ok = true;");
    } else {
      await app.type("id:next-composer-input", `Consecutive message #${i}`);
      await app.press("id:next-composer-send-btn");
      await app.waitFor(`text:Consecutive message #${i}`);
    }
  }
  expect(app.texts()).toContain("Consecutive message #10");

  // Switch to long (50-message) conversation and immediately send
  await app.press("id:sim-switch-long");
  await app.waitFor("text:Long history message #50");
  await app.type("id:next-composer-input", "Sent in long conv");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Sent in long conv");
  expect(app.texts()).toContain("Sent in long conv");

  // Switch to short conversation and immediately send
  await app.press("id:sim-switch-short");
  await app.waitFor("text:Short conversation hello");
  await app.type("id:next-composer-input", "Sent in short conv");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Sent in short conv");
  expect(app.texts()).toContain("Sent in short conv");
});

test("NextComposer supports Markdown list continuation, attach button, and draft persistence via shared eta-editor", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  expect(app.shows("id:next-composer-attach-btn")).toBe(true);

  // Type a markdown list item and press Enter: richText continues the list instead of submitting
  await app.type("id:next-composer-input", "- first item");
  await app.keyboard.press("enter");
  await app.type("id:next-composer-input", "second item");

  // Draft is persisted to Storage under eta.composer.v2.*
  await app.waitUntil(() =>
    Object.keys(app.storage()).some((k) => k.startsWith("eta.composer.v2.")),
  );
  const draftKey = Object.keys(app.storage()).find((k) =>
    k.startsWith("eta.composer.v2."),
  )!;
  expect(app.storage()[draftKey]).toContain("first item");
  expect(app.storage()[draftKey]).toContain("second item");

  // Send the list message and verify both list items land in the stream
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(
    () =>
      app.texts().some((t) => t.includes("first item")) &&
      app.texts().some((t) => t.includes("second item")),
  );
});
