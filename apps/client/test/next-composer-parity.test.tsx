import { expect, open, test } from "nsh/test";
import { MarkdownSelectionTestHook } from "../src/next/ui";

const fixture = "./fixtures/next-composer-parity.tsx";

test("NextTaskCommentBox shares EtaEditor for inline image upload progress/retry/lightbox, long-text folding, @mentions, and shared drafts across Pane & Docked modes", async () => {
  expect(typeof MarkdownSelectionTestHook).toBe("function");
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-task-detail-comment-input");
  expect(app.shows("id:next-task-comment-attachments")).toBe(false);

  // 1. Pasting an image inserts inline chip with progressbar and blocks Send while uploading.
  await app.press("id:test-defer-upload");
  await app.paste("id:next-task-detail-comment-input", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("id:next-chip-progress");
  expect(app.shows("id:next-task-comment-attachments")).toBe(false);
  expect(app.enabled("id:next-task-detail-send-btn")).toBe(false);

  // Fail upload -> shows retry chip, keeps Send disabled -> retry succeeds and opens lightbox.
  await app.press("id:test-fail-upload");
  await app.press("id:test-finish-upload");
  await app.waitFor("label:Retry uploading pixel.png");
  expect(app.enabled("id:next-task-detail-send-btn")).toBe(false);

  await app.press("label:Retry uploading pixel.png");
  const picChip = "label:View picture pixel.png · 0.1 KB";
  await app.waitFor(picChip);
  expect(app.shows("id:next-chip-progress")).toBe(false);
  expect(app.enabled("id:next-task-detail-send-btn")).toBe(true);

  await app.press(picChip);
  await app.waitFor("id:picture-stage");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:picture-stage"));

  // Submit attachment comment and verify tasks.comment payload.
  await app.press("id:next-task-detail-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) => t.startsWith("LAST_TASK_COMMENT:") && t.includes("attachments"),
      ),
  );

  // 2. Long multi-line paste folds inline, unfolds on click, and sends full text.
  await app.paste("id:next-task-detail-comment-input", {
    text: "line1\nline2\nline3\nline4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");
  expect(app.texts().join("\n")).not.toContain("line2");
  await app.press("label:Unfold pasted text (4 lines)");
  await app.waitFor("text:/line2/");
  expect(app.shows("label:Unfold pasted text (4 lines)")).toBe(false);
  await app.press("id:next-task-detail-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) =>
          t.startsWith("LAST_TASK_COMMENT:") &&
          t.includes("line1\\nline2\\nline3\\nline4"),
      ),
  );

  // 3. @mention uses shared EtaEditor listbox, persists under shared commentDraftKey, and recovers on failure.
  await app.type("id:next-task-detail-comment-input", "Ask @B");
  await app.waitFor("role:listbox");
  await app.press("label:Mention Bo");
  await app.waitFor("text:Wakes Bo (@)");

  await app.waitUntil(() =>
    Object.keys(app.storage()).some((k) =>
      k.startsWith("eta.task-comment.v1."),
    ),
  );
  expect(
    Object.keys(app.storage()).some((k) =>
      k.startsWith("eta.next-task-comment.v1."),
    ),
  ).toBe(false);

  // Switch task and back -> draft survives.
  await app.press("id:test-select-task-2");
  await app.waitFor("text:Draft switch target.");
  await app.press("id:test-select-task-1");
  await app.waitFor("text:Wakes Bo (@)");

  // Failed send restores draft.
  await app.press("id:test-fail-comment");
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor("text:Wakes Bo (@)");

  // 4. DockedTaskDetail uses the exact same EtaEditor flow (inserts paste + image before restored @Bo mention).
  await app.press("id:test-mode-docked");
  await app.waitFor("id:next-docked-reply-input");
  await app.paste("id:next-docked-reply-input", {
    text: "dock1\ndock2\ndock3\ndock4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");

  await app.press("id:test-defer-upload");
  await app.paste("id:next-docked-reply-input", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("id:next-chip-progress");
  expect(app.enabled("id:next-docked-reply-send")).toBe(false);
  await app.press("id:test-finish-upload");
  await app.waitFor("label:View picture pixel.png · 0.1 KB");
  expect(app.enabled("id:next-docked-reply-send")).toBe(true);

  await app.press("id:next-docked-reply-send");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) =>
          t.startsWith("LAST_TASK_COMMENT:") &&
          t.includes("dock1\\ndock2\\ndock3\\ndock4") &&
          t.includes("attachments"),
      ),
  );
});

test("NextChatPage wires EtaEditor image progress/BMP->PNG, folded paste chips in NextMarkdown, and Quote selection overlay", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:test-mode-chat");
  await app.waitFor("id:next-composer-input");

  // 1. Pasting PNG shows inline progressbar and gates Send; completing shows chip + hover preview + lightbox.
  await app.press("id:test-defer-upload");
  await app.paste("id:next-composer-input", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("id:next-chip-progress");
  expect(app.enabled("id:next-composer-send-btn")).toBe(false);

  await app.press("id:test-finish-upload");
  const picChip = "label:View picture pixel.png · 0.1 KB";
  await app.waitFor(picChip);
  expect(app.shows("id:next-chip-progress")).toBe(false);
  expect(app.enabled("id:next-composer-send-btn")).toBe(true);

  await app.hover(picChip);
  await app.waitFor("label:pixel.png · 0.1 KB");
  await app.press(picChip);
  await app.waitFor("id:picture-stage");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:picture-stage"));

  // BMP -> PNG conversion works inside NextComposer.
  await app.paste("id:next-composer-input", {
    files: ["test/paste-pixel.bmp"],
  });
  await app.waitFor("label:/View picture paste-pixel\\.png/");
  expect(app.shows("label:Image paste-pixel.bmp")).toBe(false);

  // 2. Long-text paste folds in NextComposer, sends blocks, and renders folded chip in NextMarkdown.
  await app.paste("id:next-composer-input", {
    text: "alpha\nbeta\ngamma\ndelta",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) =>
          t.startsWith("LAST_CHAT_SEND:") && t.includes('"blocks":[[0,22]]'),
      ),
  );

  // Sent message renders folded paste chip in NextMessageStream (NOT raw exploded text).
  const visibleTexts = () =>
    app
      .texts()
      .filter(
        (t) =>
          !t.startsWith("LAST_CHAT_SEND:") &&
          !t.startsWith("LAST_TASK_COMMENT:"),
      )
      .join("\n");
  await app.waitFor("id:next-paste-chip");
  expect(app.shows("label:Unfold pasted text (4 lines)")).toBe(true);
  expect(visibleTexts()).not.toContain("beta");

  // Hovering the folded chip previews the pasted text lines.
  await app.hover("id:next-paste-chip");
  await app.waitUntil(() => visibleTexts().includes("beta"));

  // Clicking the folded chip unfolds lines in place.
  await app.press("id:next-paste-chip");
  await app.waitUntil(() => visibleTexts().includes("beta"));
  expect(app.count("id:next-paste-chip")).toBe(0);

  // 3. Selecting text in assistant reply shows floating Quote overlay; scroll dismisses; click quotes into NextComposer.
  await app.press("id:test-select-reply");
  await app.waitFor("id:next-quote-selection-btn");
  await app.scroll("id:next-chat-stream", -120);
  await app.waitUntil(() => !app.shows("id:next-quote-selection-btn"));

  await app.press("id:test-select-reply");
  await app.waitFor("id:next-quote-selection-btn");
  await app.press("id:next-quote-selection-btn");
  await app.waitUntil(() => !app.shows("id:next-quote-selection-btn"));
  await app.waitFor("text:/this with @Fable now\\./");

  await app.type("id:next-composer-input", "Reply below");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app
      .texts()
      .some(
        (t) =>
          t.startsWith("LAST_CHAT_SEND:") &&
          t.includes("> this with @Fable now.") &&
          t.includes("Reply below"),
      ),
  );
});
