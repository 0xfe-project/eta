import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-header-and-tray.tsx";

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
