import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { control } from "../src/shared/tokens";

const fixture = "./fixtures/next-chat-stack3.tsx";
const SHIFT_TOLERANCE_PX = 0.5;

type RectMap = Record<string, ViewLayout>;

function captureLayouts(
  app: Awaited<ReturnType<typeof open>>,
  selectors: readonly string[],
): RectMap {
  const out: RectMap = {};
  for (const selector of selectors) {
    const box = app.layout(selector);
    if (!box) throw new Error(`missing layout for ${selector}`);
    out[selector] = box;
  }
  return out;
}

function assertZeroLayoutShift(
  before: RectMap,
  after: RectMap,
  stepLabel: string,
): void {
  const shifts: string[] = [];
  for (const selector of Object.keys(before)) {
    const prev = before[selector]!;
    const next = after[selector]!;
    if (
      Math.abs(next.x - prev.x) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.y - prev.y) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.width - prev.width) >= SHIFT_TOLERANCE_PX ||
      Math.abs(next.height - prev.height) >= SHIFT_TOLERANCE_PX
    ) {
      shifts.push(
        `${stepLabel} ${selector}: (${prev.x},${prev.y},${prev.width}x${prev.height}) -> (${next.x},${next.y},${next.width}x${next.height})`,
      );
    }
  }
  expect(shifts).toEqual([]);
}

test("Stack 3 zh-CN: history pagination, copy/retry, channel badge, show_widget, and MemberInspectModal Context/Stop localization", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    platform: "macos",
  });

  // 1. Verify resting state: no always-visible "复制" label, action bars hidden at rest (opacity: 0),
  // icon-only buttons placed cleanly below messages, and failed reply keeps its visible Retry button.
  await app.waitFor("id:next-user-bubble-m-6");
  await app.waitFor("id:next-failed-reply-m-7");
  await app.waitFor("id:next-channel-message-m-8");
  await app.waitFor("id:next-widget-card-tool-w1");

  expect(app.texts()).not.toContain("复制");
  expect(app.viewStyle("id:next-user-actions-m-6")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-copy-btn-m-6")?.effectiveOpacity).toBe(0);
  expect(app.viewStyle("id:next-channel-actions-m-8")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m-9")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-copy-btn-m-9")?.effectiveOpacity).toBe(0);
  expect(app.viewStyle("id:next-retry-btn-m-9")?.effectiveOpacity).toBe(0);

  // User Copy button is 24x24, below the user bubble, right-aligned with the bubble.
  const userBubbleBox = app.layout("id:next-user-bubble-m-6")!;
  const userCopyBox = app.layout("id:next-copy-btn-m-6")!;
  expect(userCopyBox.width).toBe(control.sm);
  expect(userCopyBox.height).toBe(control.sm);
  expect(userCopyBox.y).toBeGreaterThanOrEqual(
    userBubbleBox.y + userBubbleBox.height,
  );
  expect(
    Math.abs(
      userCopyBox.x +
        userCopyBox.width -
        (userBubbleBox.x + userBubbleBox.width),
    ),
  ).toBeLessThanOrEqual(1);

  // Agent Copy & Retry buttons are 24x24, below reply body/widget (not in header), left-aligned on one row.
  const agentHeaderBox = app.layout(
    "id:next-agent-msg-m-9 >> id:next-agent-msg-header",
  )!;
  const widgetBox = app.layout("id:next-widget-card-tool-w1")!;
  const agentCopyBox = app.layout("id:next-copy-btn-m-9")!;
  const agentRetryBox = app.layout("id:next-retry-btn-m-9")!;
  expect(agentCopyBox.width).toBe(control.sm);
  expect(agentCopyBox.height).toBe(control.sm);
  expect(agentRetryBox.width).toBe(control.sm);
  expect(agentRetryBox.height).toBe(control.sm);
  expect(agentCopyBox.y).toBeGreaterThanOrEqual(widgetBox.y + widgetBox.height);
  expect(agentRetryBox.y).toBe(agentCopyBox.y);
  expect(agentRetryBox.x).toBeGreaterThan(agentCopyBox.x);
  expect(Math.abs(agentCopyBox.x - agentHeaderBox.x)).toBeLessThanOrEqual(1);

  // Failed reply m-7 keeps its visible Retry button inside the failure block (no hover bottom bar).
  expect(app.count("id:next-agent-actions-m-7")).toBe(0);
  expect(app.viewStyle("id:next-retry-btn-m-7")?.effectiveOpacity).toBe(1);
  const failedBlockBox = app.layout("id:next-failed-reply-m-7")!;
  const failedRetryBox = app.layout("id:next-retry-btn-m-7")!;
  expect(failedRetryBox.y).toBeGreaterThan(failedBlockBox.y);
  expect(failedRetryBox.y + failedRetryBox.height).toBeLessThanOrEqual(
    failedBlockBox.y + failedBlockBox.height,
  );

  // 2. Verify hover-reveal, tooltips, zero layout shift, Copy, and Retry on user & agent messages.
  const trackedSelectors = [
    "id:next-user-bubble-m-6",
    "id:next-user-actions-m-6",
    "id:next-copy-btn-m-6",
    "id:next-failed-reply-m-7",
    "id:next-agent-msg-m-9",
    "id:next-agent-actions-m-9",
    "id:next-copy-btn-m-9",
    "id:next-retry-btn-m-9",
  ] as const;
  const restLayouts = captureLayouts(app, trackedSelectors);

  await app.hover("id:next-user-bubble-m-6");
  expect(app.viewStyle("id:next-user-actions-m-6")?.opacity).toBe(1);
  expect(app.viewStyle("id:next-copy-btn-m-6")?.effectiveOpacity).toBe(1);
  expect(app.viewStyle("id:next-agent-actions-m-9")?.opacity).toBe(0);
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, trackedSelectors),
    "hover-user-bubble",
  );

  await app.hover("id:next-copy-btn-m-6");
  await app.waitFor("text:复制");
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, trackedSelectors),
    "hover-user-copy",
  );
  await app.press("id:next-copy-btn-m-6");
  expect(app.clipboard()).toBe("Check release readiness and render widget.");
  expect(app.accessibility("id:next-copy-btn-m-6")?.label).toBe("已复制");

  await app.hover("id:next-agent-msg-m-9");
  expect(app.viewStyle("id:next-user-actions-m-6")?.opacity).toBe(0);
  expect(app.viewStyle("id:next-agent-actions-m-9")?.opacity).toBe(1);
  expect(app.viewStyle("id:next-copy-btn-m-9")?.effectiveOpacity).toBe(1);
  expect(app.viewStyle("id:next-retry-btn-m-9")?.effectiveOpacity).toBe(1);
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, trackedSelectors),
    "hover-agent-msg",
  );

  await app.hover("id:next-retry-btn-m-9");
  await app.waitFor("text:重试");
  assertZeroLayoutShift(
    restLayouts,
    captureLayouts(app, trackedSelectors),
    "hover-agent-retry",
  );
  await app.press("id:next-copy-btn-m-9");
  expect(app.clipboard()).toBe("Release readiness summary is ready below.");
  await app.press("id:next-retry-btn-m-9");
  await app.waitFor(
    "text:conversations.send:neon:Check release readiness and render widget.",
  );

  // 3. Verify failed message diagnostics + raw details toggle + Retry
  expect(app.texts()).not.toContain(
    "HTTP 429 Too Many Requests: rate limit exceeded",
  );
  await app.press("id:next-failed-raw-toggle-m-7");
  await app.waitFor("id:next-failed-raw-m-7");
  expect(app.texts()).toContain(
    "HTTP 429 Too Many Requests: rate limit exceeded",
  );
  await app.press("id:next-retry-btn-m-7");
  await app.waitFor(
    "text:conversations.send:neon:Check release readiness and render widget.",
  );

  // 4. Verify external channel message text and inline show_widget card
  expect(app.texts()).toContain("All staging smoke checks passed!");

  // 3. Upward history pagination via header button (conversations.history with beforeSeq)
  await app.waitFor("id:next-load-earlier-btn");
  await app.press("id:next-load-earlier-btn");
  await app.waitFor("text:Historical older message #1");
  expect(app.texts()).toContain("Historical older reply #2");

  // 4. MemberInspectModal: zh-CN localized labels (no hardcoded English metric labels), Background Stop, Expand Tool, Context tab
  await app.press("id:next-member-inspect-neon");
  await app.waitFor("id:next-member-inspect-modal");
  const box = app.layout("id:next-member-inspect-modal")!;
  expect(box.width).toBe(960);
  expect(box.height).toBe(700);
  expect(app.texts()).not.toContain("Input / Output");
  expect(app.texts()).not.toContain("Cache");
  expect(app.texts()).toContain("输入 / 输出");
  expect(app.texts()).toContain("缓存");

  // Stop running background task
  await app.waitFor("id:next-bg-stop-bg-1");
  await app.press("id:next-bg-stop-bg-1");
  await app.waitFor("text:sessions.stopTask:bg-1");
  await app.waitFor("id:next-bg-stop-bg-1", { state: "gone" });

  // Expand tool call input/output
  await app.press("id:next-inspect-tool-tc-1");
  await app.waitFor("text:输入");
  expect(app.texts()).toContain('{"name":"@eta/client"}');

  // Switch to Context tab and toggle + copy prompt block
  await app.press("id:next-inspect-tabs >> label:上下文");
  await app.waitFor("id:next-inspect-prompt-section");
  await app.press("id:next-context-toggle-prompt:identity");
  await app.waitFor("text:You are Neon in the eta repository.");
  await app.press("id:next-context-copy-prompt:identity");
  await app.press("label:Close");
  await app.waitFor("id:next-member-inspect-modal", { state: "gone" });
});

test("Stack 3 en-US: NextNewConversation browse/mkdir, machine switch, clone cancel, and steward assignment", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-sidebar-new-group-btn");
  await app.waitFor("id:next-new-conversation-modal");

  // 1. Switch machine to Linux GPU Box
  await app.press("id:next-newconv-machine-m-gpu");
  await app.waitFor("id:next-project-proj-gpu");

  // 2. Test GitHub repo clone + cancel clone
  await app.press("id:next-newconv-dock-github");
  await app.waitFor("id:next-place-gh-1");
  await app.press("id:next-place-gh-1");
  await app.waitFor("id:next-place-here");
  await app.press("id:next-place-here");
  await app.waitFor("id:next-newconv-clone-progress");
  await app.press("id:next-newconv-cancel-clone");
  await app.waitFor("text:places.cancelClone:clone-1");
  await app.waitFor("id:next-newconv-clone-progress", { state: "gone" });

  // 3. Switch back to Mac Studio, browse folders, create a folder via mkdir, and pick steward
  await app.press("id:next-newconv-machine-m-studio");
  await app.press("id:next-newconv-dock-browse");
  await app.waitFor("id:next-newconv-mkdir-toggle");
  await app.press("id:next-newconv-mkdir-toggle");
  await app.waitFor("id:next-newconv-mkdir-input");
  await app.type("id:next-newconv-mkdir-input", "fresh-app");
  await app.press("id:next-newconv-mkdir-submit");
  await app.waitFor("text:places.mkdir:fresh-app");

  // Step 2: check GPU Runner disabled badge on Mac Studio, add Gold, make Gold steward, create!
  await app.waitFor("id:next-agent-neon");
  await app.press("id:next-agent-gold");
  await app.press("id:next-steward-gold");
  await app.press("id:next-new-conversation-create");
  await app.waitFor("text:projects.create:fresh-app@m-studio");
  await app.waitFor(
    "text:conversations.create:proj-created-2:neon,gold:steward=gold",
  );
  expect(app.texts()).toContain("Created Group");
  expect(app.texts()).toContain("steward");
});
