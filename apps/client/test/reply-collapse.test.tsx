import { expect, open, test } from "nsh/test";
import {
  autoCollapseLongReplies,
  canvasFadeGradient,
  COLLAPSED_REPLY_DESKTOP_MAX_HEIGHT,
  COLLAPSED_REPLY_PHONE_MAX_HEIGHT,
  collapsedReplyMaxHeight,
  estimateReplyVisualLines,
  isCollapsibleAgentReply,
  replyExpanded,
  resetReplyCollapses,
  setAutoCollapseLongReplies,
  setReplyExpanded,
  toggleReplyExpanded,
} from "../src/shared/reply-collapse";

const fixture = "./fixtures/reply-collapse.tsx";
const key = "eta.messages.autoCollapseLongReplies";

test("reply-collapse threshold, CJK width, streaming guard, and state helpers work deterministically", () => {
  resetReplyCollapses();

  expect(collapsedReplyMaxHeight(false)).toBe(
    COLLAPSED_REPLY_DESKTOP_MAX_HEIGHT,
  );
  expect(collapsedReplyMaxHeight(true)).toBe(COLLAPSED_REPLY_PHONE_MAX_HEIGHT);
  expect(canvasFadeGradient("#ffffff")).toBe(
    "linear-gradient(to bottom, #ffffff00, #ffffff 92%)",
  );
  expect(canvasFadeGradient("white")).toBe(
    "linear-gradient(to bottom, transparent, white 92%)",
  );

  // Short replies never collapse; long Markdown URLs do not inflate short replies.
  expect(estimateReplyVisualLines("", false)).toBe(0);
  expect(
    isCollapsibleAgentReply({
      text: `Short answer.\n\n[Docs](https://example.com/${"a-very-long-segment/".repeat(40)})`,
      status: "done",
      phone: false,
    }),
  ).toBe(false);

  // CJK characters count as 2 display columns and wrap sooner.
  const cjkLong = Array.from({ length: 8 }, () => "你好世界".repeat(12)).join(
    "\n",
  );
  expect(estimateReplyVisualLines(cjkLong, false)).toBeGreaterThan(15);
  expect(
    isCollapsibleAgentReply({ text: cjkLong, status: "done", phone: true }),
  ).toBe(true);

  const longLines = Array.from({ length: 22 }, (_, i) => `Line ${i + 1}`).join(
    "\n",
  );
  expect(
    isCollapsibleAgentReply({ text: longLines, status: "done", phone: false }),
  ).toBe(true);
  expect(
    isCollapsibleAgentReply({
      text: longLines,
      status: "stopped",
      phone: false,
    }),
  ).toBe(true);

  // Actively streaming/working and failed replies never collapse.
  for (const status of [
    "queued",
    "working",
    "stopping",
    "waiting_for_input",
    "failed",
  ]) {
    expect(
      isCollapsibleAgentReply({ text: longLines, status, phone: false }),
    ).toBe(false);
  }

  // Default is off: replies are always expanded.
  expect(autoCollapseLongReplies()).toBe(false);
  expect(replyExpanded("m-1")).toBe(true);

  // When enabled, untouched replies start collapsed and per-reply toggles are isolated.
  setAutoCollapseLongReplies(true);
  expect(replyExpanded("m-1")).toBe(false);
  expect(replyExpanded("m-2")).toBe(false);
  setReplyExpanded("m-1", true);
  expect(replyExpanded("m-1")).toBe(true);
  expect(replyExpanded("m-2")).toBe(false);
  expect(toggleReplyExpanded("m-1")).toBe(false);

  // Disabling restores expanded state and clears stale manual choices.
  setAutoCollapseLongReplies(false);
  expect(replyExpanded("m-1")).toBe(true);
  setAutoCollapseLongReplies(true);
  expect(replyExpanded("m-1")).toBe(false);

  setAutoCollapseLongReplies(false);
  resetReplyCollapses();
});

test("Appearance saves the opt-in locally and shares it between both skins", async () => {
  const size = { width: 1280, height: 1500, locale: "en-US" };
  const toggle = "label:Collapse long replies";
  const next = await open("./fixtures/next-settings.tsx", size);
  await next.waitFor(toggle);
  expect(next.accessibility(toggle)?.checked).toBe("false");
  await next.press(toggle);
  await next.waitUntil(() => next.storage()[key] === "true");
  const saved = next.storage();
  next.dispose();

  const legacy = await open("./fixtures/desktop-settings-page.tsx", {
    ...size,
    storage: saved,
  });
  await legacy.press("label:Settings");
  await legacy.press("label:Appearance");
  await legacy.waitFor(toggle);
  expect(legacy.accessibility(toggle)?.checked).toBe("true");
  await legacy.press(toggle);
  await legacy.waitUntil(() => legacy.storage()[key] === "false");
});

for (const skin of ["legacy", "next"] as const) {
  const toggleId =
    skin === "next"
      ? "id:next-reply-collapse-toggle"
      : "id:reply-collapse-toggle";
  const fadeId =
    skin === "next" ? "id:next-reply-collapse-fade" : "id:reply-collapse-fade";
  const bodyId = skin === "next" ? "id:next-reply-body" : "id:reply-body";

  test(`${skin} disables reply collapsing by default and restores direct rendering when toggled off`, async () => {
    const app = await open(fixture, {
      width: 1280,
      height: 800,
      locale: "en-US",
      urlScheme: `eta://reply-collapse/${skin}`,
    });

    // Default OFF: full reply renders directly with no Expand/Collapse button, fade, or wrapper.
    await app.waitFor("text:FINAL_SECTION_MARKER");
    expect(app.shows("label:Expand")).toBe(false);
    expect(app.shows("label:Collapse")).toBe(false);
    expect(app.shows(toggleId)).toBe(false);
    expect(app.shows(fadeId)).toBe(false);
    expect(app.shows(bodyId)).toBe(false);

    // Finishing a streaming long reply while OFF also renders directly with no toggle.
    await app.press("id:test-mode-streaming");
    await app.press("id:test-finish-stream");
    await app.waitFor("text:STREAM_END_MARKER");
    expect(app.shows("label:Expand")).toBe(false);
    expect(app.shows("label:Collapse")).toBe(false);
    expect(app.shows(toggleId)).toBe(false);
    expect(app.storage()[key]).toBeUndefined();

    // Switch back to completed mode and toggle setting ON: long reply collapses with Expand button.
    await app.press("id:test-mode-completed");
    await app.waitFor("text:FINAL_SECTION_MARKER");
    await app.press("id:test-toggle-collapse-setting");
    await app.waitFor("label:Expand");
    expect(app.shows(toggleId)).toBe(true);
    expect(app.shows(fadeId)).toBe(true);
    expect(app.shows(bodyId)).toBe(true);

    // Expand manually, then toggle setting OFF -> restores direct full rendering with no toggle.
    await app.press("label:Expand");
    await app.waitFor("label:Collapse");
    await app.press("id:test-toggle-collapse-setting");
    await app.waitUntil(() => !app.shows(toggleId));
    expect(app.shows("label:Expand")).toBe(false);
    expect(app.shows("label:Collapse")).toBe(false);
    expect(app.shows(fadeId)).toBe(false);
    expect(app.shows(bodyId)).toBe(false);
    expect(app.shows("text:FINAL_SECTION_MARKER")).toBe(true);

    // Toggle setting ON again (collapsed), then OFF while collapsed -> restores direct full rendering.
    await app.press("id:test-toggle-collapse-setting");
    await app.waitFor("label:Expand");
    expect(app.shows(fadeId)).toBe(true);
    await app.press("id:test-toggle-collapse-setting");
    await app.waitUntil(() => !app.shows(toggleId));
    expect(app.shows("label:Expand")).toBe(false);
    expect(app.shows("label:Collapse")).toBe(false);
    expect(app.shows(fadeId)).toBe(false);
    expect(app.shows(bodyId)).toBe(false);
    expect(app.shows("text:FINAL_SECTION_MARKER")).toBe(true);
  });
}

for (const [locale, expandLabel, collapseLabel, saveNotesLabel] of [
  ["en-US", "Expand", "Collapse", "Save notes.txt · 1.0 KB"],
  ["zh-CN", "展开全文", "收起回复", "保存 notes.txt · 1.0 KB"],
] as const) {
  for (const [width, height, cap] of [
    [1280, 800, COLLAPSED_REPLY_DESKTOP_MAX_HEIGHT],
    [390, 844, COLLAPSED_REPLY_PHONE_MAX_HEIGHT],
  ] as const) {
    test(`Colorful UI collapses long replies, preserves non-prose blocks, and toggles cleanly (${locale}, ${width}px)`, async () => {
      const app = await open(fixture, {
        platform: "macos",
        width,
        height,
        locale,
        urlScheme: "eta://reply-collapse/next",
        storage: { [key]: "true" },
        reducedMotion: true,
      });

      // Short reply stays uncollapsed with zero toggle chrome.
      await app.waitFor("text:Short reply renders in full with no toggle.");
      expect(app.count("id:next-reply-collapse-toggle")).toBe(1);
      expect(app.shows("id:next-reply-collapse-fade")).toBe(true);
      expect(app.accessibility("id:next-reply-collapse-toggle")?.expanded).toBe(
        false,
      );
      expect(app.shows(`label:${expandLabel}`)).toBe(true);

      const collapsedBox = app.layout("id:next-reply-body")!;
      expect(collapsedBox.height).toBeLessThanOrEqual(cap + 1);

      // Process strip, widget card, artifact tile, task draft tile, and attached file remain visible.
      expect(app.shows("id:next-process-strip")).toBe(true);
      expect(app.shows("label:Status Widget")).toBe(true);
      expect(app.shows("text:Parity Spec")).toBe(true);
      expect(app.shows("text:Follow-up polish task")).toBe(true);
      expect(app.shows("text:notes.txt")).toBe(true);

      // Expand -> full height, fade removed, button flips to Collapse.
      await app.press(`label:${expandLabel}`);
      await app.waitFor(`label:${collapseLabel}`);
      expect(app.shows("id:next-reply-collapse-fade")).toBe(false);
      expect(app.accessibility("id:next-reply-collapse-toggle")?.expanded).toBe(
        true,
      );
      const expandedBox = app.layout("id:next-reply-body")!;
      expect(expandedBox.height).toBeGreaterThan(400);
      expect(app.shows("text:FINAL_SECTION_MARKER")).toBe(true);

      // Collapse -> back to cap, fade restored, button flips to Expand.
      await app.press(`label:${collapseLabel}`);
      await app.waitFor(`label:${expandLabel}`);
      expect(app.shows("id:next-reply-collapse-fade")).toBe(true);
      expect(app.accessibility("id:next-reply-collapse-toggle")?.expanded).toBe(
        false,
      );
      expect(app.layout("id:next-reply-body")!.height).toBeLessThanOrEqual(
        cap + 1,
      );

      // Streaming long reply never shows collapse toggle; finishing respects the preference.
      await app.press("id:test-mode-streaming");
      await app.waitFor("id:next-process-window");
      expect(app.shows("id:next-reply-collapse-toggle")).toBe(false);
      await app.press("id:test-finish-stream");
      await app.waitFor("id:next-reply-collapse-toggle");
      expect(app.shows(`label:${expandLabel}`)).toBe(true);
      expect(app.layout("id:next-reply-body")!.height).toBeLessThanOrEqual(
        cap + 1,
      );
    });

    test(`Minimalist UI collapses long replies, preserves non-prose blocks, and toggles cleanly (${locale}, ${width}px)`, async () => {
      const app = await open(fixture, {
        platform: "macos",
        width,
        height,
        locale,
        urlScheme: "eta://reply-collapse/legacy",
        storage: { [key]: "true" },
        reducedMotion: true,
      });

      await app.waitFor("text:Short reply renders in full with no toggle.");
      expect(app.count("id:reply-collapse-toggle")).toBe(1);
      expect(app.shows("id:reply-collapse-fade")).toBe(true);
      expect(app.accessibility("id:reply-collapse-toggle")?.expanded).toBe(
        false,
      );
      expect(app.shows(`label:${expandLabel}`)).toBe(true);

      const collapsedBox = app.layout("id:reply-body")!;
      expect(collapsedBox.height).toBeLessThanOrEqual(cap + 1);

      // Process row, widget, artifact row, task draft, and attached file chip remain visible.
      expect(app.shows("label:Status Widget")).toBe(true);
      expect(app.shows("text:Parity Spec")).toBe(true);
      expect(app.shows("text:Follow-up polish task")).toBe(true);
      expect(app.shows(`label:${saveNotesLabel}`)).toBe(true);

      // Expand -> full height, fade removed, button flips to Collapse.
      await app.press(`label:${expandLabel}`);
      await app.waitFor(`label:${collapseLabel}`);
      expect(app.shows("id:reply-collapse-fade")).toBe(false);
      expect(app.accessibility("id:reply-collapse-toggle")?.expanded).toBe(
        true,
      );
      const expandedBox = app.layout("id:reply-body")!;
      expect(expandedBox.height).toBeGreaterThan(400);
      expect(app.shows("text:FINAL_SECTION_MARKER")).toBe(true);

      // Collapse -> back to cap, fade restored, button flips to Expand.
      await app.press(`label:${collapseLabel}`);
      await app.waitFor(`label:${expandLabel}`);
      expect(app.shows("id:reply-collapse-fade")).toBe(true);
      expect(app.accessibility("id:reply-collapse-toggle")?.expanded).toBe(
        false,
      );
      expect(app.layout("id:reply-body")!.height).toBeLessThanOrEqual(cap + 1);

      // Streaming long reply never shows collapse toggle; finishing respects the preference.
      await app.press("id:test-mode-streaming");
      await app.waitFor("id:process-window");
      expect(app.shows("id:reply-collapse-toggle")).toBe(false);
      await app.press("id:test-finish-stream");
      await app.waitFor("id:reply-collapse-toggle");
      expect(app.shows(`label:${expandLabel}`)).toBe(true);
      expect(app.layout("id:reply-body")!.height).toBeLessThanOrEqual(cap + 1);
    });
  }
}
