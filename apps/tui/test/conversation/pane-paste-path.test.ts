/** What a pasted path makes the input look up on disk, and when it offers to attach it. */
import type { Pane } from "./pane";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "../support/temp";
import { realDelay } from "../ui-support/render";
import { pane, rows } from "./pane";

const disk = vi.hoisted(() => ({
  asked: [] as string[],
  answered: Promise.resolve() as Promise<void>,
}));

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return {
    ...real,
    stat: async (path: string) => {
      disk.asked.push(String(path));
      await disk.answered;
      return real.stat(path);
    },
  };
});

const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;

beforeEach(() => {
  disk.asked.length = 0;
  disk.answered = Promise.resolve();
});

async function opened(): Promise<Pane> {
  return pane({
    messages: rows(1, 1),
    ops: ["conversations.send", "conversations.attach"],
    columns: 100,
  });
}

async function settled(p: Pane) {
  await realDelay(30);
  await p.settle();
}

async function file() {
  const path = join(await tempDir("eta-tui-paste-"), "shot.png");
  await writeFile(path, "x");
  return path;
}

const onNetworkForm = (path: string) =>
  process.platform === "win32" ? `\\\\?\\${path}` : `/${path}`;

function hold() {
  let release = () => {};
  disk.answered = new Promise((resolve) => {
    release = resolve;
  });
  return () => release();
}

describe("a pasted path", () => {
  it.each([
    ["two slashes", async () => "//nohost.invalid/share/a.txt"],
    ["two backslashes", async () => "\\\\nohost.invalid\\share\\a.txt"],
    ["a quoted share", async () => '"\\\\nohost.invalid\\share\\a.txt"'],
    ["a file address with a host", async () => "file://nohost.invalid/a.txt"],
    ["a file that is there", async () => onNetworkForm(await file())],
  ])("starting with %s is not looked up", async (_, text) => {
    const p = await opened();
    await p.press(paste(await text()));
    await settled(p);
    expect(disk.asked).toEqual([]);
    expect(p.text()).not.toContain("Attach ");
  });

  it("is offered only once the disk has answered", async () => {
    const release = hold();
    const p = await opened();
    await p.press(paste(await file()));
    await settled(p);
    expect(p.text()).not.toContain("Attach shot.png?");
    release();
    await settled(p);
    expect(p.text()).toContain("Attach shot.png? Alt+A");
  });

  it("is not offered when something was typed meanwhile", async () => {
    const release = hold();
    const p = await opened();
    await p.press(paste(await file()));
    await p.press("x");
    release();
    await settled(p);
    expect(p.text()).not.toContain("Attach shot.png?");
  });
});
