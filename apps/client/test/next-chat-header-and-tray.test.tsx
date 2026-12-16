import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";
import { attachmentTileStyles } from "../src/next/pages/chat/message-stream";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-chat-header-and-tray.tsx";
const SHIFT_TOLERANCE_PX = 0.5;

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function assertNoHoverJitter(
  before: Record<string, ViewLayout>,
  after: Record<string, ViewLayout>,
) {
  for (const [selector, b] of Object.entries(before)) {
    const a = after[selector];
    expect(a).not.toBeNull();
    expect(Math.abs(a!.x - b.x)).toBeLessThan(SHIFT_TOLERANCE_PX);
    expect(Math.abs(a!.y - b.y)).toBeLessThan(SHIFT_TOLERANCE_PX);
    expect(Math.abs(a!.width - b.width)).toBeLessThan(SHIFT_TOLERANCE_PX);
    expect(Math.abs(a!.height - b.height)).toBeLessThan(SHIFT_TOLERANCE_PX);
  }
}

test("NextChatHeader shortens home paths, hides Captain path, and removes machine chip", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Group chat header via NextChatPage shows shortened path and omits machine name
  await app.waitFor("id:next-chat-header");
  expect(app.shows("id:next-chat-header-path")).toBe(true);
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).not.toContain("/home/akrc/Developer/eta");
  expect(app.texts()).not.toContain("mac-studio");

  // 2. Captain chat header via NextChatPage hides both project path and machine chips
  await app.host.send("mode-captain");
  await app.waitFor("text:Standing by.");
  expect(app.count("id:next-chat-header-path")).toBe(0);
  expect(app.texts()).toContain("Captain");
  expect(app.texts()).not.toContain("/home/akrc/.eta/captain");
  expect(app.texts()).not.toContain("~/.eta/captain");
  expect(app.texts()).not.toContain("mac-studio");

  // 3. Direct NextChatHeader variants (Linux, macOS, Windows, Captain)
  await app.host.send("mode-header-cases");
  await app.waitFor("id:hdr-linux");
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).toContain("~/repo");
  expect(app.texts()).toContain("~\\repo");
  expect(app.count("id:next-chat-header-path")).toBe(3);
  expect(app.texts()).not.toContain("/home/akrc/.eta/captain");
  expect(app.texts()).not.toContain("~/.eta/captain");
});

test("next-att-tray renders 4 artifact cards in a single non-wrapping horizontal scroll row with bleed padding", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.waitFor("id:next-att-tray");
  expect(app.count("id:next-att-tray")).toBe(1);
  expect(app.count("id:next-att-tile-artifact")).toBe(4);

  const trayBox = app.layout("id:next-att-tray")!;
  const rowBox = app.layout("id:next-att-tray-row")!;
  const headerBox = app.layout("id:next-agent-msg-header")!;

  // Horizontal overflow inside the scroll container and negative bleed alignment
  expect(rowBox.width).toBeGreaterThan(trayBox.width);
  expect(Math.abs(trayBox.x - (headerBox.x - 8))).toBeLessThanOrEqual(1);

  const tiles = [0, 1, 2, 3].map(
    (i) => app.layout(`id:next-att-tile-artifact >> nth=${i}`)!,
  );

  // Bleed padding around the single row (top 4px, bottom 8px, horizontal 8px)
  expect(tiles[0]!.y - rowBox.y).toBe(4);
  expect(rowBox.y + rowBox.height - (tiles[0]!.y + tiles[0]!.height)).toBe(8);
  expect(tiles[0]!.x - rowBox.x).toBe(8);
  expect(rowBox.x + rowBox.width - (tiles[3]!.x + tiles[3]!.width)).toBe(8);
  expect(rowBox.height).toBe(102 + 4 + 8);
  expect(Math.abs(tiles[0]!.x - headerBox.x)).toBeLessThanOrEqual(1);

  // Non-wrapping horizontal flex row with fixed 248x102 unshrunk cards
  for (let i = 0; i < tiles.length; i++) {
    expect(tiles[i]!.height).toBe(102);
    expect(tiles[i]!.width).toBe(248);
    expect(tiles[i]!.y).toBe(tiles[0]!.y);
    if (i > 0) {
      expect(tiles[i]!.x).toBe(tiles[i - 1]!.x + tiles[i - 1]!.width + 8);
    }
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`AttachmentTile artifact and task cards keep resting shadow.btn (never shadow.float) with crisp hover feedback and < 0.5px layout shift (${scheme})`, async () => {
    const pal = palette(scheme);
    const el = nextElevation(pal);

    // 1. Style assertions across clickable, non-clickable, and highlighted states
    for (const clickable of [true, false]) {
      const chrome = attachmentTileStyles(pal, { clickable });
      expect(chrome.style.boxShadow).toEqual([...el.shadow.btn]);
      expect(chrome.style.boxShadow).not.toEqual([...el.shadow.float]);
      for (const layer of (chrome.style.boxShadow ?? []) as Array<{
        blur?: number;
      }>) {
        expect(layer.blur ?? 0).toBeLessThan(30);
      }
      expect(chrome.hoverStyle.boxShadow).toBeUndefined();
      expect(chrome.hoverStyle.backgroundColor).toBe(el.cardHover);
      expect(chrome.hoverStyle.borderWidth).toBeUndefined();
      expect(chrome.hoverStyle.borderColor).toBe(
        el.isDark ? el.cardBorderHover : undefined,
      );
    }

    const highlightedChrome = attachmentTileStyles(pal, {
      highlighted: true,
      clickable: false,
    });
    expect(highlightedChrome.style.boxShadow).toEqual([...el.shadow.btn]);
    expect(highlightedChrome.hoverStyle.boxShadow).toBeUndefined();
    expect(highlightedChrome.hoverStyle.borderColor).toBeUndefined();

    // 2. Live rendered hover + < 0.5px layout shift across artifact and task tiles
    const app = await open(fixture, {
      platform: "macos",
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
    });

    await app.host.send("mode-mixed-tray");
    await app.waitFor("id:next-att-tray");
    await app.waitFor("id:next-att-tile-artifact");
    await app.waitFor("id:next-att-tile-task");

    const trackedSelectors = [
      "id:next-att-tray",
      "id:next-att-tray-row",
      "id:next-att-tile-artifact",
      "id:next-att-tile-task",
    ] as const;

    expect(app.viewStyle("id:next-att-tile-artifact")?.backgroundColor).toBe(
      rgbaHex(el.card),
    );
    expect(app.viewStyle("id:next-att-tile-task")?.backgroundColor).toBe(
      rgbaHex(el.card),
    );

    const restLayouts = Object.fromEntries(
      trackedSelectors.map((s) => [s, app.layout(s)!]),
    );

    await app.hover("id:next-att-tile-artifact");
    expect(app.viewStyle("id:next-att-tile-artifact")?.backgroundColor).toBe(
      rgbaHex(el.cardHover),
    );
    assertNoHoverJitter(
      restLayouts,
      Object.fromEntries(trackedSelectors.map((s) => [s, app.layout(s)!])),
    );

    await app.hover("id:next-att-tile-task");
    expect(app.viewStyle("id:next-att-tile-task")?.backgroundColor).toBe(
      rgbaHex(el.cardHover),
    );
    assertNoHoverJitter(
      restLayouts,
      Object.fromEntries(trackedSelectors.map((s) => [s, app.layout(s)!])),
    );
  });
}
