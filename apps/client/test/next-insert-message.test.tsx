import { expect, open, test } from "nsh/test";
import { insertedAdditionRowStyle } from "../src/next/pages/chat/insert-message";
import { nextElevation, palette } from "../src/shared/theme";
import { border, space } from "../src/shared/tokens";

const fixture = "./fixtures/next-insert-message.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

test("NextMessageStream renders Insert buttons on active anchors, hides on idle, folds additions, and sends steer with idempotent clientId", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  // Hidden task_draft_decided row is not shown.
  expect(app.shows("text:HIDDEN_DECIDED_ROW")).toBe(false);

  // Folded data.into addition is rendered under the anchor rather than as a standalone row.
  expect(app.count("id:next-inserted-addition-u-folded")).toBe(1);
  expect(app.count("id:next-inserted-additions")).toBe(5);
  expect(app.shows("text:Check Windows logs too")).toBe(true);
  expect(app.shows("text:/Inserted · /")).toBe(true);

  // Insert button is shown on active anchors (user prompt + Captain Review) and hidden on idle prompt.
  expect(app.count("id:next-insert-btn-u-active")).toBe(1);
  expect(app.count("id:next-insert-btn-rev-active")).toBe(1);
  expect(app.count("id:next-insert-btn-u-idle")).toBe(0);

  // Open Insert popover on u-active, verify target agent name, type draft, close & reopen to verify draft preserved.
  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  expect(app.shows("text:/Ada/")).toBe(true);

  await app.type("id:next-insert-input", "Focus on macOS runner");
  // Close popover by pressing trigger again, then reopen and verify draft is preserved.
  await app.press("id:next-insert-btn-u-active");
  expect(app.count("id:next-insert-popover")).toBe(0);

  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  expect(app.shows("text:Focus on macOS runner")).toBe(true);

  // Trigger simulated failure on first send, verify error shown and popover stays open.
  await app.press("id:sim-fail-next");
  await app.press("id:next-insert-submit-btn");
  await app.waitFor("id:next-insert-error");
  expect(app.shows("text:/Simulated steer failure/")).toBe(true);
  expect(app.shows("text:CALLS:1")).toBe(true);

  // Retry same text: succeeds, reuses idempotent clientId, closes popover, and folds new addition under u-active.
  await app.press("id:next-insert-submit-btn");
  await app.waitFor("text:CALLS:2");
  expect(app.count("id:next-insert-popover")).toBe(0);
  expect(app.shows("text:LAST_MODE:steer")).toBe(true);
  expect(app.shows("text:LAST_INTO:u-active")).toBe(true);
  expect(app.shows("text:LAST_MENTIONS:ada")).toBe(true);
  expect(app.shows("text:SAME_CLIENT_ID:true")).toBe(true);
  expect(app.shows("text:Focus on macOS runner")).toBe(true);

  // When active reply finishes, Insert button disappears.
  await app.press("id:sim-finish-active");
  expect(app.count("id:next-insert-btn-u-active")).toBe(0);
});

test("NextInsertedAdditions renders inline inside a single unified user bubble for short/long combinations in Light and Dark modes", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 1200,
    locale: "en-US",
  });

  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") {
      await app.press("id:sim-theme-dark");
    }
    const pal = palette(scheme);
    const el = nextElevation(pal);
    const expectedSideInset = space[12] + (el.isDark ? border.hair : 0);

    for (const [anchorId, additionId] of [
      ["u-short", "u-short-ins"],
      ["u-long", "u-long-ins"],
      ["u-compact", "u-compact-ins"],
    ] as const) {
      const bubbleSelector = `id:next-user-bubble-${anchorId}`;
      const additionsSelector = `${bubbleSelector} >> id:next-inserted-additions`;
      const rowSelector = `${bubbleSelector} >> id:next-inserted-addition-${additionId}`;

      expect(app.count(bubbleSelector)).toBe(1);
      expect(app.count(additionsSelector)).toBe(1);
      expect(app.count(rowSelector)).toBe(1);

      // Inline additions must not draw a nested tonal box inside the user bubble.
      expect(
        app.viewStyle(additionsSelector)?.backgroundColor ?? null,
      ).toBeNull();

      const bubbleLayout = app.layout(bubbleSelector);
      const additionsLayout = app.layout(additionsSelector);
      const rowLayout = app.layout(rowSelector);
      expect(bubbleLayout).not.toBeNull();
      expect(additionsLayout).not.toBeNull();
      expect(rowLayout).not.toBeNull();

      // Inserted block starts flush inside the bubble's content box and spans its full inner width.
      expect(
        Math.abs(additionsLayout!.x - (bubbleLayout!.x + expectedSideInset)),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(
          bubbleLayout!.width - additionsLayout!.width - 2 * expectedSideInset,
        ),
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(rowLayout!.width - additionsLayout!.width),
      ).toBeLessThanOrEqual(1);
      expect(rowLayout!.y).toBeGreaterThan(bubbleLayout!.y);
    }

    // Compact user bubble + short insertion must not over-expand to match the wide bubble.
    const compactBubble = app.layout("id:next-user-bubble-u-compact")!;
    const longBubble = app.layout("id:next-user-bubble-u-long")!;
    expect(compactBubble.width).toBeLessThan(longBubble.width);

    // Standalone additions under Captain Review keep their recessed tonal surface container.
    const revAdditionRow = app.layout("id:next-inserted-addition-rev-ins-1");
    expect(revAdditionRow).not.toBeNull();
    expect(
      app.viewStyle("id:next-inserted-additions >> nth=1")?.backgroundColor,
    ).toBe(rgbaHex(el.recessed));

    // Inline and standalone dividers use visible `c().border` in Light & Dark modes (never transparent).
    const inlineFirst = insertedAdditionRowStyle(pal, {
      inline: true,
      index: 0,
    });
    const inlineSecond = insertedAdditionRowStyle(pal, {
      inline: true,
      index: 1,
    });
    expect(inlineFirst.borderTopWidth).toBe(border.hair);
    expect(inlineFirst.borderColor).toBe(pal.border);
    expect(inlineFirst.borderColor).not.toBe("transparent");
    expect(inlineFirst.marginTop).toBe(space[8]);
    expect(inlineFirst.paddingTop).toBe(space[8]);
    expect(inlineSecond.borderTopWidth).toBe(border.hair);
    expect(inlineSecond.borderColor).toBe(pal.border);
    expect(inlineSecond.marginTop).toBe(space[8]);
    expect(inlineSecond.paddingTop).toBe(space[8]);

    const standaloneFirst = insertedAdditionRowStyle(pal, {
      inline: false,
      index: 0,
    });
    const standaloneSecond = insertedAdditionRowStyle(pal, {
      inline: false,
      index: 1,
    });
    expect(standaloneFirst.borderTopWidth).toBeUndefined();
    expect(standaloneSecond.borderTopWidth).toBe(border.hair);
    expect(standaloneSecond.borderColor).toBe(pal.border);
    expect(standaloneSecond.borderColor).not.toBe("transparent");
    expect(standaloneSecond.marginTop).toBeUndefined();
    expect(standaloneSecond.paddingTop).toBe(space[8]);
  }
});

test("NextInsertPopover folds long pastes into chips, sends blocks, and renders folded chip in NextInsertedAdditions", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  await app.paste("id:next-insert-input", {
    text: "step1\nstep2\nstep3\nstep4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");

  await app.press("id:next-insert-submit-btn");
  await app.waitFor("text:CALLS:1");
  expect(app.count("id:next-insert-popover")).toBe(0);
  expect(app.shows("text:LAST_BLOCKS:[[0,23]]")).toBe(true);

  // NextInsertedAdditions renders folded paste chip instead of exploding raw text.
  await app.waitFor("id:next-paste-chip");
  expect(app.shows("label:Unfold pasted text (4 lines)")).toBe(true);
  expect(app.texts().join("\n")).not.toContain("step2");

  // Clicking folded chip unfolds lines in place.
  await app.press("id:next-paste-chip");
  await app.waitFor("text:/step2/");
  expect(app.count("id:next-paste-chip")).toBe(0);
});
