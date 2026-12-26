import type { PaneOptions } from "./pane";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { tempDir } from "../support/temp";
import { KEYS, realDelay } from "../ui-support/render";
import { ID, pane, rows } from "./pane";

const NEWLINE = "\u001B\r";
const PAGE_UP = "\u001B[5~";
const CTRL_END = "\u001B[1;5F";
const WHEEL_UP = "\u001B[<64;2;2M";
const WHEEL_DOWN = "\u001B[<65;2;2M";
const AWAY = "Ctrl+End";
const TAB = { kind: CONVERSATION_VIEW, id: ID };
const LONG_ERROR = "the host refused this because ".repeat(12);

async function filled(options: Partial<PaneOptions> = {}) {
  const p = await pane({ messages: rows(1, 40), ...options });
  let newest = 40;
  const settle = async () => {
    await p.settle();
    await p.settle();
  };
  const press = async (...keys: string[]) => {
    for (const key of keys) await p.press(key);
    await settle();
  };
  const arrive = async (count = 1) => {
    newest += count;
    p.push(rows(1, newest));
    await settle();
  };
  const overInput = () => {
    const lines = p.lines();
    return lines.slice(
      0,
      Math.max(
        0,
        lines.findIndex((line) => /^─+$/.test(line)),
      ),
    );
  };
  const transcript = () => overInput().slice(0, -1);
  const shows = (seq: number) =>
    overInput().some((line) => new RegExp(`line ${seq}\\b`).test(line));
  return {
    ...p,
    press,
    settle,
    arrive,
    transcript,
    shows,
    newest: () => newest,
    showsNewest: () => shows(newest),
  };
}

describe("the newest line stays in sight under a growing input", () => {
  it("keeps following while a draft of several lines is in the box", async () => {
    const p = await filled();
    await p.press("a", NEWLINE, "b", NEWLINE, "c");
    expect(p.showsNewest()).toBe(true);
    await p.arrive(6);
    expect(p.showsNewest()).toBe(true);
    expect(p.text()).not.toContain(AWAY);
  });

  it("keeps following while attached files are listed", async () => {
    const dir = await tempDir("eta-tui-follow-");
    const path = join(dir, "notes.txt");
    await writeFile(path, "x");
    const p = await filled({
      columns: 100,
      ops: ["conversations.send", "conversations.attach"],
      answers: {
        "conversations.attach": (args) => ({
          attachment: {
            id: args.uploadId,
            name: args.name,
            contentType: args.contentType,
            size: 1,
          },
        }),
      },
    });
    for (const char of `/attach ${path}`) await p.press(char);
    await p.press(KEYS.enter);
    await realDelay(400);
    await p.settle();
    expect(p.text()).toContain("+ notes.txt");
    expect(p.showsNewest()).toBe(true);
    await p.arrive(6);
    expect(p.showsNewest()).toBe(true);
  });
});

describe("the completion menu is a lid on a transcript that goes on", () => {
  it("moves up as messages arrive, and closing it moves nothing", async () => {
    const p = await filled();
    await p.press("/");
    const under = p.transcript();
    await p.arrive(20);
    expect(p.transcript()).not.toEqual(under);
    const behind = p.transcript();
    await p.press(KEYS.escape, KEYS.backspace);
    expect(p.transcript().slice(0, behind.length)).toEqual(behind);
    expect(p.showsNewest()).toBe(true);
  });

  it("gives way to a wheel that reaches the end, and then follows above itself", async () => {
    const p = await filled();
    await p.press("/");
    for (let notch = 0; notch < 5; notch += 1) {
      p.input(WHEEL_DOWN);
      await realDelay(60);
    }
    await p.settle();
    expect(p.showsNewest()).toBe(true);
    await p.arrive(6);
    expect(p.showsNewest()).toBe(true);
  });

  it("leaves a screen scrolled away where it is", async () => {
    const p = await filled();
    await p.press(PAGE_UP);
    await p.press("/");
    const before = p.transcript();
    await p.arrive(6);
    expect(p.transcript()).toEqual(before);
    expect(p.text()).toContain(AWAY);
  });
});

describe("an error of several lines", () => {
  it("covers until something new arrives, and leaves the screen at the bottom", async () => {
    const p = await filled({ columns: 40 });
    const before = p.transcript();
    p.ctx.aboveInput.fail(LONG_ERROR, TAB);
    p.ctx.tui.requestRender();
    await p.settle();
    const shown = p.transcript().slice(0, -2);
    expect(shown).toEqual(before.slice(0, shown.length));
    await p.arrive(1);
    expect(p.showsNewest()).toBe(true);
    await p.arrive(1);
    expect(p.showsNewest()).toBe(true);
    p.ctx.aboveInput.dismiss(TAB);
    await p.settle();
    expect(p.showsNewest()).toBe(true);
    expect(p.text()).not.toContain(AWAY);
  });
});

function seeded(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % below;
  };
}

const SIZES = [
  [80, 24],
  [120, 32],
  [40, 14],
  [60, 10],
] as const;

describe("a screen at the bottom follows, or says that it does not", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "through a random run of what grows and shrinks, seed %i",
    async (seed) => {
      const pick = seeded(seed * 7_919);
      const p = await filled();
      let away = false;
      let underError = false;
      let draft = 0;
      const ran: string[] = [];
      const clear = async () => {
        await p.press(KEYS.escape);
        while (draft > 0) {
          await p.press(KEYS.backspace);
          draft -= 1;
        }
        await p.settle();
      };
      const ops: [string, () => Promise<void>][] = [
        [
          "arrive",
          async () => {
            underError = false;
            await p.arrive(1 + pick(4));
          },
        ],
        [
          "grow draft",
          async () => {
            if (draft === 0) await p.press("a");
            await p.press(NEWLINE, "b");
            draft += draft === 0 ? 3 : 2;
          },
        ],
        [
          "shrink draft",
          async () => {
            for (let i = 0; i < 2 && draft > 0; i += 1, draft -= 1)
              await p.press(KEYS.backspace);
          },
        ],
        [
          "menu",
          async () => {
            await clear();
            await p.press("/");
            draft = 1;
          },
        ],
        ["close menu", clear],
        [
          "error",
          async () => {
            underError = true;
            p.ctx.aboveInput.fail(LONG_ERROR.slice(0, 30 + pick(200)), TAB);
            p.ctx.tui.requestRender();
          },
        ],
        [
          "error gone",
          async () => {
            underError = false;
            p.ctx.aboveInput.dismiss(TAB);
            p.ctx.tui.requestRender();
          },
        ],
        [
          "wheel up",
          async () => {
            away = true;
            p.input(WHEEL_UP);
            await realDelay(60);
          },
        ],
        [
          "wheel down",
          async () => {
            p.input(WHEEL_DOWN);
            await realDelay(60);
          },
        ],
        [
          "end",
          async () => {
            if (draft !== 1) away = false;
            await p.press(CTRL_END);
          },
        ],
        [
          "resize",
          async () => {
            const [columns, height] = SIZES[pick(SIZES.length)]!;
            p.resize(columns, height);
          },
        ],
      ];
      const menuOpen = () => /❯ \/\w|\(1\/\d+\)/.test(p.text());
      const lost = () =>
        !away &&
        !underError &&
        p.transcript().length > 1 &&
        !p.showsNewest() &&
        !p.text().includes(AWAY);
      for (let step = 0; step < 40; step += 1) {
        const [name, run] = ops[pick(ops.length)]!;
        ran.push(name);
        await run();
        await p.settle();
        if (lost()) {
          if (menuOpen()) await clear();
          expect(lost(), `${ran.join(", ")}\n${p.newest()}\n${p.text()}`).toBe(
            false,
          );
        }
      }
    },
    120_000,
  );
});
