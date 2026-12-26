import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { paletteWorld, shows } from "./palette/world";
import { plain, realDelay } from "./ui-support/render";

const rendered: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of rendered.splice(0)) r.unmount();
  vi.restoreAllMocks();
});

describe("the receipt of a copy by dragging", () => {
  it("is the last line, as other receipts are, and stays as long", async () => {
    vi.spyOn(process.stdout, "write").mockImplementation((() => true) as never);
    const { r } = await paletteWorld({ tabs: ["c1"] });
    rendered.push(r);
    await shows(r, "hello there");
    const row = plain(r)
      .split("\n")
      .findIndex((line) => line.includes("hello there"));
    const at = (code: number, column: number, end = "M") =>
      `\u001B[<${code};${column};${row + 1}${end}`;
    await r.press(at(0, 1));
    await r.press(at(32, 30));
    await r.press(at(0, 30, "m"));
    await shows(r, "Copied");
    await realDelay(1500);
    const lines = plain(r).split("\n");
    expect(lines[0]).not.toContain("Copied");
    expect(lines.at(-1)).toContain("Copied");
  });
});
