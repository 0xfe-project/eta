import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { heldActionButtonStyles } from "../src/next/pages/chat/held-messages";
import { nextElevation, palette } from "../src/shared/theme";
import { border, control, opacity, space } from "../src/shared/tokens";

const fixture = "./fixtures/next-composer.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function assertNoHoverJitter(
  before: Record<string, ViewLayout>,
  after: Record<string, ViewLayout>,
) {
  for (const [selector, b] of Object.entries(before)) {
    const a = after[selector];
    expect(a).not.toBeNull();
    expect(Math.abs(a!.x - b.x)).toBeLessThan(0.5);
    expect(Math.abs(a!.y - b.y)).toBeLessThan(0.5);
    expect(Math.abs(a!.width - b.width)).toBeLessThan(0.5);
    expect(Math.abs(a!.height - b.height)).toBeLessThan(0.5);
  }
}

test("NextComposer supports @mention and @file autocomplete popovers with keyboard navigation", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Type @ to open eta-editor mention popover
  await app.type("id:next-composer-input", "Hello @");
  await app.waitFor("role:listbox");
  expect(app.shows("label:Mention Neon")).toBe(true);
  expect(app.shows("label:Mention Fable")).toBe(true);

  // Escape dismisses popover
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("role:listbox"));

  // Type @fa and press Enter to insert Fable
  await app.type("id:next-composer-input", " @fa");
  await app.waitFor("label:Mention Fable");
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("role:listbox"));

  // 2. Type @out to open project file completion via eta-editor
  await app.type("id:next-composer-input", "@out");
  await app.waitFor("label:@apps/client/src/shared/outbox.ts");
  await app.keyboard.press("tab");
  await app.waitUntil(() => !app.shows("role:listbox"));

  // Send message and verify mentions & file path in payload
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes('"mentions":["fable"]')),
  );
  expect(app.texts().join("\n")).toContain("@Fable");
  expect(
    app.texts().some((t) => t.includes("apps/client/src/shared/outbox.ts")),
  ).toBe(true);
});

test("NextComposer preserves drafts per conversation when switching chats", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.type("id:next-composer-input", "Draft in Alpha");
  await app.press("id:switch-conv-2");
  await app.waitFor("text:Beta");

  // Conv 2 starts empty
  expect(app.texts().join("\n")).not.toContain("Draft in Alpha");
  await app.type("id:next-composer-input", "Draft in Beta");

  // Switch back to Conv 1 -> restores "Draft in Alpha"
  await app.press("id:switch-conv-1");
  await app.waitFor("text:Alpha");
  await app.waitUntil(() => app.texts().join("\n").includes("Draft in Alpha"));
});

test("NextComposer folds long pastes into chips and sends blocks", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.paste("id:next-composer-input", {
    text: "line1\nline2\nline3\nline4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");
  await app.type("id:next-composer-input", "Please review");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes('"blocks":[[0,23]]')),
  );
  expect(app.texts().some((t) => t.includes("Please review"))).toBe(true);
});

test("NextHeldMessages supports pull-back to edit and failed send retry", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Held message shows in NextHeldMessages with attachment chip
  await app.waitFor("id:next-held-messages");
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.texts()).toContain("Waiting for Fable");
  expect(app.texts()).toContain("notes.md · 512 B");

  // Pull back to edit -> recalls and moves text into composer input
  await app.press("id:next-held-pull-held-1");
  await app.waitUntil(() => !app.shows("id:next-held-item-held-1"));
  await app.waitUntil(() =>
    app.texts().join("\n").includes("Waiting for Fable"),
  );

  // 2. Fail send -> shows failed outbox item with Retry, Edit, Discard
  await app.press("id:toggle-fail-send");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Not sent: Simulated send failure");

  // Heal send and click Retry
  await app.press("id:toggle-fail-send");
  await app.press("label:Retry");
  await app.waitUntil(
    () => !app.shows("text:Not sent: Simulated send failure"),
  );
  expect(app.texts()).toContain("Waiting for Fable");
});

test("NextComposer shows blocked banner for archived and empty conversations with one-click action", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Archived conversation shows archived banner & Unarchive button
  await app.press("id:switch-conv-archived");
  await app.waitFor("id:next-composer-blocked");
  expect(app.texts()).toContain("This conversation is archived.");
  await app.press("id:next-composer-blocked-action");
  await app.waitUntil(() => !app.shows("id:next-composer-blocked"));

  // 2. Empty conversation shows empty banner & Invite Agents button
  await app.press("id:switch-conv-empty");
  await app.waitFor("id:next-composer-blocked");
  expect(app.texts()).toContain("Add a member to send a message.");
  await app.press("id:next-composer-blocked-action");
  await app.waitFor("id:next-invite-agents-modal");
});

test("NextHeldMessages action buttons render visible surfaces, flush left alignment, and zero hover jitter in Light and Dark modes", async () => {
  const storageKey = 'eta.composer.v2.["http://example.invalid","conv-1"]';
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: {
      [storageKey]: JSON.stringify({
        doc: null,
        uploads: {},
        outgoing: [
          {
            id: "fail-1",
            text: "Failed message body",
            attachments: [],
            failure: "Simulated send failure",
            at: Date.now(),
          },
        ],
      }),
    },
  });

  await app.waitFor("id:next-held-messages");
  await app.waitFor("id:next-held-item-held-1");
  await app.waitFor("id:next-outbox-item-fail-1");

  const actionSelectors = [
    "id:next-held-pull-held-1",
    "id:next-held-drop-held-1",
    "id:next-outbox-retry-fail-1",
    "id:next-outbox-edit-fail-1",
    "id:next-outbox-discard-fail-1",
  ] as const;

  const trackedSelectors = [
    "id:next-held-messages",
    "id:next-held-item-held-1",
    "id:next-outbox-item-fail-1",
    ...actionSelectors,
  ] as const;

  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") {
      // Clear pointer hover from the last Light-mode button before checking Dark resting styles.
      await app.hover("id:toggle-theme");
      await app.press("id:toggle-theme");
    }

    const pal = palette(scheme);
    const el = nextElevation(pal);
    const expectedLeftInset = space[12];
    const outerBorder = el.isDark ? border.hair : 0;

    // Single outer in-flow card surface (`el.card`) wrapping flat full-bleed rows (no pastel fills).
    expect(app.viewStyle("id:next-held-messages")?.backgroundColor).toBe(
      rgbaHex(el.card),
    );
    expect(
      app.viewStyle("id:next-outbox-item-fail-1")?.backgroundColor ??
        "#00000000",
    ).toBe("#00000000");
    expect(
      app.viewStyle("id:next-outbox-item-fail-1")?.backgroundColor,
    ).not.toBe(rgbaHex(pal.redFill));
    expect(app.shows("id:next-outbox-accent-fail-1")).toBe(false);
    expect(app.shows("id:next-outbox-fail-icon-fail-1")).toBe(true);
    expect(
      app.viewStyle("id:next-held-item-held-1")?.backgroundColor ?? "#00000000",
    ).toBe("#00000000");

    // Every action button has a visible resting surface distinct from its card background.
    expect(app.viewStyle("id:next-held-pull-held-1")?.backgroundColor).toBe(
      rgbaHex(el.isDark ? el.cardHover : pal.surface),
    );
    expect(app.viewStyle("id:next-held-pull-held-1")?.backgroundColor).not.toBe(
      rgbaHex(el.card),
    );
    expect(app.viewStyle("id:next-held-drop-held-1")?.backgroundColor).toBe(
      rgbaHex(pal.redFill),
    );
    expect(app.viewStyle("id:next-held-drop-held-1")?.backgroundColor).not.toBe(
      rgbaHex(el.card),
    );

    expect(app.viewStyle("id:next-outbox-retry-fail-1")?.backgroundColor).toBe(
      rgbaHex(pal.button),
    );
    expect(
      app.viewStyle("id:next-outbox-retry-fail-1")?.backgroundColor,
    ).not.toBe(rgbaHex(pal.redFill));
    expect(app.viewStyle("id:next-outbox-edit-fail-1")?.backgroundColor).toBe(
      rgbaHex(el.isDark ? el.cardHover : pal.surface),
    );
    expect(
      app.viewStyle("id:next-outbox-edit-fail-1")?.backgroundColor,
    ).not.toBe(rgbaHex(pal.redFill));
    expect(
      app.viewStyle("id:next-outbox-discard-fail-1")?.backgroundColor,
    ).toBe(rgbaHex(el.isDark ? el.cardHover : pal.surface));
    expect(
      app.viewStyle("id:next-outbox-discard-fail-1")?.backgroundColor,
    ).not.toBe(rgbaHex(pal.redFill));

    // Check text colors and control.sm height.
    expect(
      app.spanStyle("id:next-held-pull-held-1 >> text:Pull back to edit").color,
    ).toBe(rgbaHex(pal.ink));
    expect(app.spanStyle("id:next-held-drop-held-1 >> text:Delete").color).toBe(
      rgbaHex(pal.red),
    );
    expect(
      app.spanStyle("id:next-outbox-retry-fail-1 >> text:Retry").color,
    ).toBe(rgbaHex(pal.buttonInk));
    expect(app.spanStyle("id:next-outbox-edit-fail-1 >> text:Edit").color).toBe(
      rgbaHex(pal.ink),
    );
    expect(
      app.spanStyle("id:next-outbox-discard-fail-1 >> text:Discard").color,
    ).toBe(rgbaHex(pal.red));

    for (const sel of actionSelectors) {
      expect(app.layout(sel)?.height).toBe(control.sm);
    }

    // Single-layer flush geometry: rows fill tray interior width with zero outer tray padding.
    const tray = app.layout("id:next-held-messages")!;
    const heldCard = app.layout("id:next-held-item-held-1")!;
    const heldBody = app.layout(
      "id:next-held-item-held-1 >> text:Waiting for Fable",
    )!;
    const heldPull = app.layout("id:next-held-pull-held-1")!;
    expect(Math.abs(heldCard.x - (tray.x + outerBorder))).toBeLessThan(0.5);
    expect(Math.abs(heldCard.y - (tray.y + outerBorder))).toBeLessThan(0.5);
    expect(
      Math.abs(heldCard.width - (tray.width - outerBorder * 2)),
    ).toBeLessThan(0.5);
    expect(Math.abs(heldPull.x - heldBody.x)).toBeLessThan(0.5);
    expect(Math.abs(heldPull.x - heldCard.x - expectedLeftInset)).toBeLessThan(
      0.5,
    );

    const outboxCard = app.layout("id:next-outbox-item-fail-1")!;
    const outboxBody = app.layout(
      "id:next-outbox-item-fail-1 >> text:Failed message body",
    )!;
    const outboxRetry = app.layout("id:next-outbox-retry-fail-1")!;
    expect(Math.abs(outboxCard.x - (tray.x + outerBorder))).toBeLessThan(0.5);
    expect(
      Math.abs(outboxCard.width - (tray.width - outerBorder * 2)),
    ).toBeLessThan(0.5);
    expect(
      Math.abs(outboxCard.y - (heldCard.y + heldCard.height)),
    ).toBeLessThan(0.5);
    expect(
      Math.abs(
        outboxCard.y + outboxCard.height - (tray.y + tray.height - outerBorder),
      ),
    ).toBeLessThan(0.5);
    expect(Math.abs(outboxRetry.x - outboxBody.x)).toBeLessThan(0.5);
    expect(
      Math.abs(outboxRetry.x - outboxCard.x - expectedLeftInset),
    ).toBeLessThan(0.5);

    // Hover feedback and zero layout jitter across all 5 buttons.
    const restLayouts = Object.fromEntries(
      trackedSelectors.map((s) => [s, app.layout(s)!]),
    );
    for (const sel of actionSelectors) {
      await app.hover(sel);
      const afterLayouts = Object.fromEntries(
        trackedSelectors.map((s) => [s, app.layout(s)!]),
      );
      assertNoHoverJitter(restLayouts, afterLayouts);
    }

    await app.hover("id:next-held-pull-held-1");
    expect(app.viewStyle("id:next-held-pull-held-1")?.backgroundColor).toBe(
      rgbaHex(el.isDark ? el.cardActive : pal.selected),
    );

    await app.hover("id:next-held-drop-held-1");
    expect(
      Math.abs(
        (app.viewStyle("id:next-held-drop-held-1")?.opacity ?? 0) -
          opacity.hover,
      ),
    ).toBeLessThan(0.01);

    await app.hover("id:next-outbox-retry-fail-1");
    expect(
      Math.abs(
        (app.viewStyle("id:next-outbox-retry-fail-1")?.opacity ?? 0) -
          opacity.hover,
      ),
    ).toBeLessThan(0.01);

    await app.hover("id:next-outbox-edit-fail-1");
    expect(app.viewStyle("id:next-outbox-edit-fail-1")?.backgroundColor).toBe(
      rgbaHex(el.isDark ? el.cardActive : pal.selected),
    );

    await app.hover("id:next-outbox-discard-fail-1");
    expect(
      app.viewStyle("id:next-outbox-discard-fail-1")?.backgroundColor,
    ).toBe(rgbaHex(el.isDark ? el.cardActive : pal.selected));

    // Verify constant hairline borderWidth and non-jitter hover styles on all tones.
    for (const tone of [
      "secondary",
      "destructive",
      "destructiveOnTint",
      "primary",
    ] as const) {
      const chrome = heldActionButtonStyles(pal, tone);
      expect(chrome.style.borderWidth).toBe(border.hair);
      expect(chrome.style.borderColor).toBeTruthy();
      expect(chrome.style.borderColor).not.toBe("transparent");
      expect(chrome.hoverStyle?.borderWidth).toBeUndefined();
      expect(chrome.hoverStyle?.paddingHorizontal).toBeUndefined();
      expect(chrome.hoverStyle?.height).toBeUndefined();
    }
  }
});

test("NextHeldMessages sits in-flow inside composer without overlapping chat stream and auto-collapses at 2+ items", async () => {
  const storageKey = 'eta.composer.v2.["http://example.invalid","conv-1"]';
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: {
      [storageKey]: JSON.stringify({
        doc: null,
        uploads: {},
        outgoing: [
          {
            id: "fail-keep",
            text: "Always visible failed delivery",
            attachments: [],
            failure: "Simulated send failure",
            at: Date.now(),
          },
        ],
      }),
    },
  });

  await app.waitFor("id:next-held-messages");
  await app.waitFor("id:next-outbox-item-fail-keep");

  // Clear failed item first so we can measure true 0-item baseline.
  await app.press("id:next-outbox-discard-fail-keep");
  await app.waitUntil(() => !app.shows("id:next-outbox-item-fail-keep"));

  // 0 queued items: NextHeldMessages renders nothing; capture baseline composer & stream heights.
  await app.press("id:set-held-0");
  await app.waitUntil(() => !app.shows("id:next-held-messages"));

  const composer0 = app.layout("id:next-chat-composer")!;
  const stream0 = app.layout("id:next-chat-stream")!;

  const assertInFlowWithoutOverlap = () => {
    const composer = app.layout("id:next-chat-composer")!;
    const stream = app.layout("id:next-chat-stream")!;
    const held = app.layout("id:next-held-messages")!;
    const col = app.layout("id:next-composer-col")!;
    const recip = app.layout("id:next-recipient-bar")!;
    expect(app.shows("id:next-held-float")).toBe(false);
    expect(stream.y + stream.height).toBeLessThanOrEqual(composer.y + 0.5);
    expect(held.y).toBeGreaterThanOrEqual(col.y - 0.5);
    expect(held.y).toBeGreaterThanOrEqual(stream.y + stream.height - 0.5);
    expect(held.y + held.height).toBeLessThanOrEqual(recip.y - space[8] + 0.5);
    expect(composer.height).toBeGreaterThan(composer0.height + 10);
    expect(stream.height).toBeLessThan(stream0.height - 10);
  };

  const assertSingleLayerFlush = (
    state: "single" | "collapsed" | "expanded",
    outerBorder: number,
  ) => {
    const tray = app.layout("id:next-held-messages")!;
    const innerWidth = tray.width - outerBorder * 2;
    const innerLeft = tray.x + outerBorder;
    const innerTop = tray.y + outerBorder;
    const innerBottom = tray.y + tray.height - outerBorder;

    if (state === "single") {
      const held1 = app.layout("id:next-held-item-held-1")!;
      expect(Math.abs(held1.x - innerLeft)).toBeLessThan(0.5);
      expect(Math.abs(held1.y - innerTop)).toBeLessThan(0.5);
      expect(Math.abs(held1.width - innerWidth)).toBeLessThan(0.5);
      expect(
        Math.abs(held1.height - (tray.height - outerBorder * 2)),
      ).toBeLessThan(0.5);
      return;
    }

    const toggle = app.layout("id:next-held-collapse-toggle")!;
    expect(Math.abs(toggle.x - innerLeft)).toBeLessThan(0.5);
    expect(Math.abs(toggle.width - innerWidth)).toBeLessThan(0.5);

    if (state === "collapsed") {
      const held1 = app.layout("id:next-held-item-held-1")!;
      expect(Math.abs(held1.x - innerLeft)).toBeLessThan(0.5);
      expect(Math.abs(held1.y - innerTop)).toBeLessThan(0.5);
      expect(Math.abs(held1.width - innerWidth)).toBeLessThan(0.5);
      expect(Math.abs(toggle.y - (held1.y + held1.height))).toBeLessThan(0.5);
      expect(Math.abs(toggle.y + toggle.height - innerBottom)).toBeLessThan(
        0.5,
      );
      return;
    }

    const scroll = app.layout("id:next-held-scroll")!;
    const held1 = app.layout("id:next-held-item-held-1")!;
    const held2 = app.layout("id:next-held-item-held-2")!;
    const held3 = app.layout("id:next-held-item-held-3")!;
    expect(Math.abs(toggle.y - innerTop)).toBeLessThan(0.5);
    expect(Math.abs(scroll.x - innerLeft)).toBeLessThan(0.5);
    expect(Math.abs(scroll.width - innerWidth)).toBeLessThan(0.5);
    expect(Math.abs(scroll.y - (toggle.y + toggle.height))).toBeLessThan(0.5);
    expect(Math.abs(held1.x - innerLeft)).toBeLessThan(0.5);
    expect(Math.abs(held1.width - innerWidth)).toBeLessThan(0.5);
    expect(Math.abs(held2.x - innerLeft)).toBeLessThan(0.5);
    expect(Math.abs(held2.y - (held1.y + held1.height))).toBeLessThan(0.5);
    expect(Math.abs(held3.x - innerLeft)).toBeLessThan(0.5);
    expect(Math.abs(held3.y - (held2.y + held2.height))).toBeLessThan(0.5);
  };

  const assertToggleNoJitter = async (selectors: readonly string[]) => {
    const snap = () =>
      Object.fromEntries(selectors.map((sel) => [sel, app.layout(sel)!]));
    const before = snap();
    await app.hover("id:next-held-collapse-toggle");
    assertNoHoverJitter(before, snap());
  };

  // 1 queued item: shown directly in flow above recipient bar with no collapse bar and no overlap.
  await app.press("id:set-held-1");
  await app.waitFor("id:next-held-item-held-1");
  expect(app.shows("id:next-held-collapse-toggle")).toBe(false);
  assertInFlowWithoutOverlap();
  assertSingleLayerFlush("single", 0);

  // 2 queued items: auto-collapses to first card + "+1 more queued" toggle.
  await app.press("id:set-held-2");
  await app.waitFor("id:next-held-collapse-toggle");
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-2")).toBe(false);
  expect(app.texts()).toContain("+1 more queued");
  expect(app.texts()).toContain("Expand");
  assertInFlowWithoutOverlap();

  // 3 queued items: auto-collapses to first card + "+2 more queued" full-bleed footer bar.
  await app.press("id:set-held-3");
  await app.waitFor("text:+2 more queued");
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-2")).toBe(false);
  expect(app.shows("id:next-held-item-held-3")).toBe(false);
  assertInFlowWithoutOverlap();
  assertSingleLayerFlush("collapsed", 0);

  // Hovering collapse toggle introduces 0px layout jitter.
  await assertToggleNoJitter([
    "id:next-held-collapse-toggle",
    "id:next-held-item-held-1",
    "id:next-held-messages",
  ]);

  // Expand -> shows all 3 cards inside scroll container and header "3 queued messages · Collapse".
  await app.press("id:next-held-collapse-toggle");
  await app.waitFor("id:next-held-scroll");
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-2")).toBe(true);
  expect(app.shows("id:next-held-item-held-3")).toBe(true);
  expect(app.texts()).toContain("3 queued messages");
  expect(app.texts()).toContain("Collapse");
  assertInFlowWithoutOverlap();
  assertSingleLayerFlush("expanded", 0);

  // Hovering collapse toggle while expanded introduces 0px layout jitter.
  await assertToggleNoJitter([
    "id:next-held-collapse-toggle",
    "id:next-held-scroll",
    "id:next-held-item-held-1",
    "id:next-held-messages",
  ]);

  // Verify Dark mode single-layer flush geometry & 0px collapse-toggle hover jitter (expanded & collapsed).
  await app.hover("id:toggle-theme");
  await app.press("id:toggle-theme");
  assertSingleLayerFlush("expanded", border.hair);
  await assertToggleNoJitter([
    "id:next-held-collapse-toggle",
    "id:next-held-scroll",
    "id:next-held-messages",
  ]);
  await app.press("id:next-held-collapse-toggle");
  await app.waitUntil(() => !app.shows("id:next-held-item-held-2"));
  assertSingleLayerFlush("collapsed", border.hair);
  await assertToggleNoJitter([
    "id:next-held-collapse-toggle",
    "id:next-held-item-held-1",
    "id:next-held-messages",
  ]);
  await app.hover("id:toggle-theme");
  await app.press("id:toggle-theme");

  // Collapsed in Light mode -> hides items 2-3.
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-3")).toBe(false);
  expect(app.texts()).toContain("+2 more queued");

  // 5 queued items expanded -> scroll container capped at maxHeight 280px and still in flow.
  await app.press("id:set-held-5");
  await app.waitFor("text:+4 more queued");
  await app.press("id:next-held-collapse-toggle");
  await app.waitFor("id:next-held-scroll");
  expect(app.shows("id:next-held-item-held-5")).toBe(true);
  expect(app.layout("id:next-held-scroll")!.height).toBeLessThanOrEqual(280.5);
  assertInFlowWithoutOverlap();

  // Draining back to 1 item hides the toggle and resets expanded state so growing to 3 auto-collapses.
  await app.press("id:set-held-1");
  await app.waitUntil(() => !app.shows("id:next-held-collapse-toggle"));
  expect(app.shows("id:next-held-item-held-1")).toBe(true);

  await app.press("id:set-held-3");
  await app.waitFor("id:next-held-collapse-toggle");
  expect(app.shows("id:next-held-item-held-2")).toBe(false);
  expect(app.shows("id:next-held-item-held-3")).toBe(false);
  expect(app.texts()).toContain("+2 more queued");

  // Draining back to 0 restores baseline composer and stream heights.
  await app.press("id:set-held-0");
  await app.waitUntil(() => !app.shows("id:next-held-messages"));
  expect(
    Math.abs(app.layout("id:next-chat-composer")!.height - composer0.height),
  ).toBeLessThan(0.5);
  expect(
    Math.abs(app.layout("id:next-chat-stream")!.height - stream0.height),
  ).toBeLessThan(0.5);
});

test("NextHeldMessages keeps failed outbox visible while auto-collapsed and allows @mention popover above queue", async () => {
  const storageKey = 'eta.composer.v2.["http://example.invalid","conv-1"]';
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    storage: {
      [storageKey]: JSON.stringify({
        doc: null,
        uploads: {},
        outgoing: [
          {
            id: "fail-1",
            text: "Failed message stays visible",
            attachments: [],
            failure: "Simulated send failure",
            at: Date.now(),
          },
        ],
      }),
    },
  });

  await app.waitFor("id:next-held-messages");
  await app.press("id:set-held-3");
  await app.waitFor("text:+2 more queued");

  // Failed delivery stays visible outside the collapsed fold.
  expect(app.shows("id:next-outbox-item-fail-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.shows("id:next-held-item-held-2")).toBe(false);

  // @mention popover still opens and inserts cleanly while in-flow queue is present.
  await app.type("id:next-composer-input", "Ping @fa");
  await app.waitFor("label:Mention Fable");
  await app.press("label:Mention Fable");
  await app.waitUntil(() => !app.shows("role:listbox"));
  expect(app.texts().join("\n")).toContain("@Fable");
});

test("NextHeldMessages collapse toggle uses localized Chinese strings in zh-CN", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  await app.waitFor("id:next-held-messages");
  await app.press("id:set-held-3");
  await app.waitFor("id:next-held-collapse-toggle");
  expect(app.texts()).toContain("还有 2 条排队消息");
  expect(app.texts()).toContain("展开");

  await app.press("id:next-held-collapse-toggle");
  await app.waitFor("id:next-held-scroll");
  expect(app.texts()).toContain("共 3 条排队消息");
  expect(app.texts()).toContain("收起");
});
