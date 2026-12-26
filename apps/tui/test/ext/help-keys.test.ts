import { afterEach, describe, expect, it } from "vitest";
import { ACTION_NAMES } from "../../src/config/types";
import { KEY_ROWS } from "../../src/ext/help/keys";
import { paletteWorld, shows } from "../palette/world";
import { settle, typingApp } from "../typing/world";
import { KEYS, plain, realDelay } from "../ui-support/render";

const rendered: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of rendered.splice(0)) r.unmount();
});

async function world(...args: Parameters<typeof paletteWorld>) {
  const made = await paletteWorld(...args);
  rendered.push(made.r);
  return made;
}

const size = { columns: 80, rows: 30 };

describe("the key list", () => {
  it("describes every action there is a key for", () => {
    const described = KEY_ROWS.flatMap((row) => row.actions);
    expect([...described].sort()).toEqual([...ACTION_NAMES].sort());
  });

  it("opens on ? with nothing typed at home, and the key that closes it does nothing else", async () => {
    const { r } = await world({ size });
    await r.type("?");
    await shows(r, "Go to a conversation or command");
    expect(plain(r)).toContain("Ctrl+P");
    expect(plain(r)).not.toContain("Stop the reply");
    await r.press("x");
    await realDelay(50);
    expect(plain(r)).not.toContain("Go to a conversation or command");
    expect(plain(r)).not.toMatch(/^x/m);
    await r.press("\u0010");
    await shows(r, "Go to");
  });

  it("lists the keys of the conversation in front too", async () => {
    const { r } = await world({ size, tabs: ["c1"] });
    await r.type("?");
    await shows(r, "Go to a conversation or command");
    expect(plain(r)).toContain("Stop the reply");
    await r.press(KEYS.enter);
    await realDelay(50);
    expect(plain(r)).not.toContain("Stop the reply");
  });

  it("is text once something is typed", async () => {
    const { r } = await world({ size, tabs: ["c1"] });
    await r.type("why?");
    await shows(r, "why?");
    expect(plain(r)).not.toContain("Go to a conversation or command");
  });

  it("closes over a conversation with a key that would act, without acting", async () => {
    const { r } = await world({ size, tabs: ["c1"] });
    await r.type("?");
    await shows(r, "Go to a conversation or command");
    await r.press("\u0010");
    await realDelay(50);
    expect(plain(r)).not.toContain("Go to");
  });

  it("scrolls instead of cutting on a small screen, and wraps long rows", async () => {
    const { r } = await world({
      size: { columns: 40, rows: 10 },
      tabs: ["c1"],
    });
    await r.type("?");
    await shows(r, "↓");
    const seen = new Set<string>();
    for (let round = 0; round < 40; round += 1) {
      for (const line of plain(r).split("\n")) seen.add(line);
      await r.press(KEYS.down);
    }
    const all = [...seen].join("\n");
    expect(all).not.toContain("…");
    expect(all).toContain("Stop the reply");
    expect(all).toContain("Quit");
  });

  it("is in /help above the commands", async () => {
    const { r } = await world({ size: { columns: 100, rows: 60 } });
    await r.type("/help");
    await r.press(KEYS.enter);
    await shows(r, "Commands");
    const text = plain(r);
    for (const key of ["Ctrl+P", "Ctrl+R", "Alt+←", "Ctrl+W", "Ctrl+C", "?"])
      expect(text).toContain(key);
    expect(text.indexOf("Ctrl+P")).toBeLessThan(text.indexOf("/help ["));
  });

  it("is named by the home screen's hints", async () => {
    const { r } = await world({ size });
    await shows(r, "/help");
    expect(plain(r)).toMatch(/^Ctrl\+P +\S/m);
    expect(plain(r)).toMatch(/^\? +\S/m);
  });
});

describe("arrow keys are written one way", () => {
  it("is an arrow in the key list as on the home page", async () => {
    const r = await typingApp({ messages: [] });
    await r.type("/help");
    await r.press(KEYS.enter);
    await settle();
    const text = plain(r);
    expect(text).not.toMatch(/\b(Left|Right)\b/);
    expect(text).toContain("Alt+←");
  });
});
