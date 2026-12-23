/**
 * Layers with a list, on a real host and a short terminal: the first-time setup keeps every part
 * reachable, and /new's list lets Enter pick only what the cursor is on.
 */
import type { AgentView, ProjectView } from "@eta/client-contracts";
import { mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import { Places } from "@eta/places";
import { describe, expect, it } from "vitest";
import manage from "../../src/ext/manage";
import { createSetupExtension } from "../../src/ext/setup";
import { renderWithHost } from "../ext-support/render-with-host";
import { tempDir } from "../support/temp";
import { KEYS } from "../ui-support/render";

const COLUMNS = 60;

function frameLines(frame: string): string[] {
  return stripVTControlCharacters(frame).replace(/\n$/, "").split("\n");
}

describe("the first-time setup on terminals too short for it", () => {
  const SETUP_TITLE = "Setup · Esc to leave";
  const LIST_POSITION = /^\s*\(\d+\/\d+\)$/;

  /** The setup layer's rows under its title, border and padding off; undefined without the layer. */
  function setupRows(frame: string): string[] | undefined {
    const lines = frameLines(frame);
    const title = lines.findIndex((line) => line.includes(SETUP_TITLE));
    if (title === -1) return undefined;
    const bottom = lines.findIndex(
      (line, index) => index > title && line.startsWith("╰"),
    );
    if (bottom === -1) return undefined;
    return lines
      .slice(title + 1, bottom)
      .map((line) => line.replace(/^│ ?/, "").replace(/ ?│$/, "").trimEnd());
  }

  /** The row the list's cursor is on, or undefined when it is out of view. */
  function cursorRow(rows: readonly string[]): string | undefined {
    return rows.find((row) => row.startsWith("❯ "));
  }

  async function openSetup(rows: number) {
    const r = await renderWithHost({
      extensions: [createSetupExtension()],
      columns: COLUMNS,
      rows,
    });
    await r.waitFor(SETUP_TITLE);
    await r.settle();
    return r;
  }

  it.each([10, 12, 16])(
    "at 60×%i: every row whole in every frame, every line outside the list reachable with PageUp and PageDown, the cursor in view",
    async (rows) => {
      const tall = await openSetup(40);
      const whole = (setupRows(tall.lastFrame()) ?? []).filter(
        (row) => row !== "",
      );
      await tall.close();
      const outsideList = whole.filter(
        (row) => !row.startsWith("❯ ") && !row.startsWith("  "),
      );
      expect(outsideList.length).toBeGreaterThan(4);

      const r = await openSetup(rows);
      expect(cursorRow(setupRows(r.lastFrame()) ?? [])).toBeDefined();
      const bottom = () =>
        frameLines(r.lastFrame()).find((line) => line.startsWith("╰")) ?? "";
      const page = async (key: string, more: RegExp) => {
        for (let i = 0; i < 20; i += 1) {
          await r.press(key);
          await r.settle(40);
          if (!more.test(bottom())) break;
        }
      };
      await page("\u001B[6~", /↓ \d+ more/);
      await page("\u001B[5~", /↑ \d+ more/);
      await r.press(KEYS.enter);
      await r.settle();
      expect(cursorRow(setupRows(r.lastFrame()) ?? [])).toBeDefined();

      const seen = new Set<string>();
      for (const frame of r.stdout.frames) {
        expect(frameLines(frame).length).toBeLessThanOrEqual(rows);
        const shown = setupRows(frame);
        if (shown === undefined) continue;
        for (const row of shown) {
          if (row === "" || LIST_POSITION.test(row)) continue;
          expect(whole, `a row drawn whole: "${row}"`).toContain(row);
          seen.add(row);
        }
      }
      for (const row of outsideList)
        expect(seen, `"${row}" reachable`).toContain(row);
    },
    120_000,
  );
});

describe("/new on a 60×7 terminal", () => {
  it("enter after PageUp took the cursor out of view brings it back and starts nothing; the next Enter starts", async () => {
    const home = await realpath(await tempDir("eta-tui-home-"));
    const r = await renderWithHost({
      extensions: [manage],
      host: {
        overrides: { places: new Places({ home, os: process.platform }) },
      },
      columns: 60,
      rows: 7,
    });
    await r.wire.call<{ agent: AgentView }>("agents", "create", {
      name: "Ada",
      model: "fake:fake-model",
    });
    for (let i = 0; i < 3; i += 1) {
      const path = join(home, `eta-tui-gate-${i}`);
      await mkdir(path);
      await r.wire.call<{ project: ProjectView }>("projects", "create", {
        path,
      });
    }
    await r.runCommand("/new");
    await r.waitFor("New conversation");
    await r.settle();
    // Into searching, where the projects are the rows; the box's own `›` is not the cursor.
    await r.press(KEYS.enter);
    await r.waitFor("eta-tui-gate-");
    await r.settle();
    const cursorOnRow = /❯ \S*eta-tui-gate-/;
    expect(r.screen()).toMatch(cursorOnRow);
    await r.press("\u001B[5~");
    await r.settle();
    expect(r.screen()).not.toMatch(cursorOnRow);
    await r.press(KEYS.enter);
    await r.settle();
    expect(r.screen()).not.toContain("Started");
    expect(r.screen()).toMatch(cursorOnRow);
    await r.press(KEYS.enter);
    await r.waitFor("Started");
  });
});
