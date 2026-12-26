import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paletteWorld, shows, summary } from "./palette/world";
import { KEYS, plain } from "./ui-support/render";

const rendered: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of rendered.splice(0)) r.unmount();
  vi.restoreAllMocks();
});

const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"];
const conversations = names.map((name, at) =>
  summary(`c${at + 1}`, `${name} room`, { updatedAt: 9 - at }),
);
const tabs = conversations.map((one) => one.id);

async function narrow(columns: number) {
  const { r } = await paletteWorld({
    conversations,
    tabs,
    size: { columns, rows: 24 },
  });
  rendered.push(r);
  await shows(r, "Alpha room");
  return r;
}

const bar = (r: Parameters<typeof plain>[0]) =>
  plain(r).split("\n").at(-1) ?? "";

describe("a tab bar too narrow for its tabs", () => {
  it("counts the tabs it leaves out on each side and keeps the one in front", async () => {
    const r = await narrow(40);
    expect(bar(r)).toMatch(/^1:Alpha room.*4›.*Pending 0$/);
    await r.press(KEYS.altRight);
    await r.press(KEYS.altRight);
    expect(bar(r)).toContain("3:Charlie room");
    expect(bar(r)).toContain("‹2");
    expect(bar(r)).toContain("2›");
    await r.press(KEYS.altRight);
    await r.press(KEYS.altRight);
    expect(bar(r)).toMatch(/^‹3 +4:Delta room +5:Echo room/);
    expect(bar(r)).not.toContain("›");
  });

  it("still counts them beside a notice that leaves room", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation((() => true) as never);
    const r = await narrow(40);
    await shows(r, "hello there");
    const row = plain(r)
      .split("\n")
      .findIndex((line) => line.includes("hello there"));
    const at = (code: number, column: number, end = "M") =>
      `\u001B[<${code};${column};${row + 1}${end}`;
    await r.press(at(0, 1));
    await r.press(at(32, 20));
    await r.press(at(0, 20, "m"));
    await shows(r, "Copied");
    expect(bar(r)).toContain("1:Alpha room");
    expect(bar(r)).toContain("4›");
  });

  it("shows every tab without counts where they fit", async () => {
    const r = await narrow(120);
    expect(bar(r)).toContain("5:Echo room");
    expect(bar(r)).not.toMatch(/[‹›]/);
  });
});
