/**
 * Runs the screen in a real pseudo terminal, ConPTY on Windows. What counts is what the terminal
 * outside receives: ConPTY passes the mouse modes on only when they come after raw input was
 * switched on, and a terminal that never got them turns the wheel into arrow keys.
 */
import { join } from "node:path";
import process from "node:process";
import { describe, expect, it } from "vitest";

const CHILD = join(import.meta.dirname, "fixtures", "real-terminal-child.ts");
const MOUSE = new RegExp(
  `${String.fromCharCode(27)}\\[\\?(1000|1006)[hl]`,
  "g",
);
const ON = ["?1000h", "?1006h"];
const OFF = ["?1006l", "?1000l"];

async function mouseModesReceived() {
  let written = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn([process.execPath, CHILD], {
    terminal: {
      cols: 80,
      rows: 24,
      data: (_terminal, data) => {
        written += decoder.decode(data, { stream: true });
      },
    },
  });
  expect(await child.exited).toBe(0);
  const received = () =>
    (written.match(MOUSE) ?? []).map((mode) => mode.slice(2));
  for (let i = 0; i < 50 && received().at(-1) !== OFF.at(-1); i += 1)
    await Bun.sleep(20);
  return received().filter((mode, at, all) => mode !== all[at - 2]);
}

describe("the mouse in a real terminal", () => {
  it("is on after the start, after another program and after a reload, and off in between", async () => {
    expect(await mouseModesReceived()).toEqual([
      ...ON,
      ...OFF,
      ...ON,
      ...OFF,
      ...ON,
      ...OFF,
    ]);
  });
});
