import type { Extension, ShellContext } from "../src/extensions/types";
import type { ProcessLaunch } from "../src/ui/editor";
import type { InterfaceHooks } from "../src/ui/run-interface";
import type { AppOptions } from "./ui-support/app";
import { EventEmitter } from "node:events";
import { stripVTControlCharacters } from "node:util";
import { ProcessTerminal } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ViewBase } from "../src/extensions/view";
import { createApp } from "../src/ui/app";
import { runInterface } from "../src/ui/run-interface";
import { appDoubles, TEST_URL } from "./ui-support/app";
import { noDrafts } from "./ui-support/no-drafts";
import { flush, KEYS, realDelay } from "./ui-support/render";
import { TestScreen } from "./ui-support/screen";
import { RESTORED, terminalModes } from "./ui-support/terminal-modes";
import { fakeTty } from "./ui-support/tty";

const MOUSE_ON = "\u001B[?1000h";
const LEAVE_SCREEN = "\u001B[?1049l";
const READ_MS = 650;

class FakeProcess extends EventEmitter {
  readonly exits: number[] = [];
  readonly errors: string[] = [];
  exit = (code: number): void => {
    this.exits.push(code);
  };

  stderr = {
    write: (text: string): boolean => {
      this.errors.push(text);
      return true;
    },
  };
}

class Breaking extends ViewBase {
  broken = false;

  override render(): string[] {
    if (this.broken) throw new Error("the view broke");
    return ["BREAKING VIEW"];
  }

  handleInput(): void {
    this.broken = true;
  }
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  vi.restoreAllMocks();
});

function probe() {
  let shell: ShellContext | undefined;
  const extension: Extension = {
    id: "zz-root",
    activate: (ctx) => {
      shell = ctx;
      return () => {};
    },
  };
  return {
    extension,
    ctx: () => {
      if (!shell) throw new Error("no shell");
      return shell;
    },
  };
}

async function start(
  options: AppOptions & { connect?: () => never; drawn?: () => never } = {},
) {
  const tty = fakeTty();
  cleanups.push(tty.restore);
  const feature = probe();
  const doubles = appDoubles({
    ...options,
    extensions: [feature.extension],
    config: options.config,
  });
  let finish: (code: number) => void = () => {};
  const killed: string[] = [];
  const programs: ProcessLaunch[] = [];
  const screen = new TestScreen(new ProcessTerminal(), true);
  const proc = new FakeProcess();
  let hooks: InterfaceHooks | undefined;
  runInterface({
    process: proc,
    controller: {
      start: async () => options.connect?.(),
      stop: async () => {},
      killTemporaryNow: () => {},
    },
    deadlineMs: 500,
    screen,
    drafts: noDrafts,
    startProgram: (launch) => {
      programs.push(launch);
      return {
        exited: new Promise<number>((resolve) => {
          finish = resolve;
        }),
        kill: () => killed.push(launch.command),
      };
    },
    draw: (given) => {
      hooks = given;
      const app = createApp(screen, {
        ...doubles.deps,
        runProcess: given.runProcess,
        quit: given.quit,
      });
      cleanups.push(() => {
        app.dispose();
        screen.end();
      });
      options.drawn?.();
    },
  });
  if (!hooks) throw new Error("runInterface did not draw");
  await flush();
  screen.renderNow();
  const type = async (data: string) => {
    tty.type(data);
    await realDelay(20);
    await flush();
  };
  return {
    tty,
    screen,
    proc,
    type,
    programs,
    killed,
    ...doubles,
    ctx: feature.ctx,
    finish: (code: number) => finish(code),
    modes: () => terminalModes(tty.written()),
    left: () => stripVTControlCharacters(terminalModes(tty.written()).left),
  };
}

type Running = Awaited<ReturnType<typeof start>>;

const ENDINGS: [name: string, code: number, end: (r: Running) => void][] = [
  [
    "the quit key twice",
    0,
    (r) => {
      r.tty.type(KEYS.ctrlC);
      r.tty.type(KEYS.ctrlC);
    },
  ],
  ["SIGTERM", 0, (r) => r.proc.emit("SIGTERM", "SIGTERM")],
  ["SIGHUP, as closing the window on Windows", 0, (r) => r.proc.emit("SIGHUP")],
  [
    "an uncaught exception",
    1,
    (r) => r.proc.emit("uncaughtException", new Error("boom")),
  ],
  [
    "an unhandled rejection",
    1,
    (r) => r.proc.emit("unhandledRejection", new Error("boom")),
  ],
];

const INTERRUPT: (typeof ENDINGS)[number] = [
  "SIGINT",
  0,
  (r) => r.proc.emit("SIGINT", "SIGINT"),
];

async function expectLeft(r: Running, code: number) {
  await realDelay(30);
  expect(r.proc.exits).toEqual([code]);
  expect(r.modes()).toMatchObject(RESTORED);
  expect(r.left()).not.toContain("Connected");
  expect(r.left()).not.toContain("Connecting");
  expectTitleGivenBack(r.tty.written());
}

const PUSH_TITLE = "\u001B[22;0t";
const POP_TITLE = "\u001B[23;0t";
const CLEAR_TITLE = "\u001B]0;\u0007";
const ETA_TITLE = "\u001B]0;eta\u0007";

function expectTitleGivenBack(written: string) {
  const count = (part: string) => written.split(part).length - 1;
  expect(count(PUSH_TITLE)).toBe(count(POP_TITLE));
  expect(written.lastIndexOf(CLEAR_TITLE)).toBeGreaterThan(
    written.lastIndexOf(ETA_TITLE),
  );
  expect(written.lastIndexOf(POP_TITLE)).toBeGreaterThan(
    written.lastIndexOf(CLEAR_TITLE),
  );
}

async function handOver(r: Running) {
  void r.ctx().runInteractive("ssh", ["-t", "box"]);
  await vi.waitFor(() => expect(r.programs).toHaveLength(1));
}

describe("the terminal while eta draws", () => {
  it("is taken over in full", async () => {
    const r = await start();
    expect(r.modes()).toMatchObject({
      alternateScreen: true,
      mouse: true,
      bracketedPaste: true,
    });
    expect(r.tty.written()).toContain(`${PUSH_TITLE}${ETA_TITLE}`);
  });

  it("asks for the mouse after raw input is on, each time it takes the terminal", async () => {
    const r = await start();
    await handOver(r);
    r.finish(0);
    await vi.waitFor(() => expect(r.modes().mouse).toBe(true));
    r.screen.setMouse(false);
    r.screen.setMouse(true);
    expect(
      r.tty
        .writtenPerRaw()
        .map((written) => written.split(LEAVE_SCREEN)[0]!.includes(MOUSE_ON)),
    ).toEqual([true, true, false, true]);
  });

  it.each([INTERRUPT, ...ENDINGS])(
    "is given back after %s",
    async (_name, code, end) => {
      const r = await start();
      end(r);
      await expectLeft(r, code);
    },
  );

  it("is given back when leaving the screen itself fails", async () => {
    const r = await start();
    vi.spyOn(r.screen, "stop").mockImplementation(() => {
      throw new Error("stop broke");
    });
    r.proc.emit("SIGTERM", "SIGTERM");
    await expectLeft(r, 0);
  });

  it("is given back when a view throws while it is drawn", async () => {
    const r = await start();
    r.ctx().openLayer(() => new Breaking(r.ctx().tui));
    await flush();
    await realDelay(READ_MS);
    try {
      r.tty.type("x");
      r.screen.renderNow();
    } catch (error) {
      r.proc.emit("uncaughtException", error);
    }
    await expectLeft(r, 1);
    expect(r.proc.errors.join("")).toContain("the view broke");
  });
});

describe("the terminal while eta is connecting", () => {
  it.each([INTERRUPT, ...ENDINGS])(
    "is given back after %s",
    async (_name, code, end) => {
      const r = await start({
        phase: { name: "connecting", url: TEST_URL, temporary: false },
        patch: { wire: undefined },
      });
      end(r);
      await expectLeft(r, code);
    },
  );
});

describe("the terminal when eta fails to start", () => {
  const broke = () => {
    throw new Error("could not start");
  };

  it.each([
    ["the connection", { connect: broke }],
    ["drawing the interface", { drawn: broke }],
  ])(
    "is given back and the error written when %s fails",
    async (_name, fault) => {
      const r = await start(fault);
      await expectLeft(r, 1);
      expect(r.proc.errors.join("")).toContain("could not start");
    },
  );
});

describe("the terminal while another program has it", () => {
  it("is clean for the program", async () => {
    const r = await start();
    await handOver(r);
    expect(r.modes()).toMatchObject(RESTORED);
    expectTitleGivenBack(r.tty.written());
  });

  it("is not written to by what changes behind the program", async () => {
    const r = await start();
    await handOver(r);
    const before = r.tty.written().length;
    r.ctx().notify("BEHIND THE EDITOR");
    r.controller.setPhase({
      name: "reconnecting",
      url: TEST_URL,
      temporary: false,
      since: Date.now(),
      hadConnection: true,
      stillRetryingEveryMs: undefined,
    });
    await realDelay(60);
    expect(r.tty.written().slice(before)).toBe("");
  });

  it.each([
    ["exit code 0", 0],
    ["a failing exit code", 3],
  ])("is taken back and redrawn after %s", async (_name, code) => {
    const r = await start();
    await handOver(r);
    const before = r.tty.written().length;
    r.finish(code);
    await realDelay(60);
    expect(r.modes()).toMatchObject({ alternateScreen: true, mouse: true });
    expect(stripVTControlCharacters(r.tty.written().slice(before))).toContain(
      TEST_URL,
    );
    expect(r.tty.written().slice(before)).toContain(
      `${PUSH_TITLE}${ETA_TITLE}`,
    );
  });

  it.each(ENDINGS.slice(1))(
    "stays given back, the program killed, after %s",
    async (_name, code, end) => {
      const r = await start();
      await handOver(r);
      end(r);
      await realDelay(30);
      expect(r.killed).toEqual(["ssh"]);
      r.finish(0);
      await expectLeft(r, code);
    },
  );

  it("is taken back when giving it up for the program fails", async () => {
    const r = await start();
    vi.spyOn(r.screen, "stop").mockImplementationOnce(() => {
      throw new Error("stop broke");
    });
    const before = r.tty.written().length;
    void r.ctx().runInteractive("ssh", ["box"]);
    await realDelay(80);
    await flush();
    r.screen.renderNow();
    expect(r.programs).toEqual([]);
    expect(r.modes()).toMatchObject({ alternateScreen: true, mouse: true });
    expect(stripVTControlCharacters(r.tty.written().slice(before))).toContain(
      "stop broke",
    );
    await r.type("still here");
    r.screen.renderNow();
    expect(stripVTControlCharacters(r.screen.text())).toContain("still here");
  });

  it("swallows what arrives late before handing over", async () => {
    const r = await start();
    await r.type("\u001B[?7u");
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    void r.ctx().runInteractive("ssh", ["box"]);
    await realDelay(100);
    expect(r.programs).toEqual([]);
    r.tty.type("late");
    clock.mockRestore();
    await vi.waitFor(() => expect(r.programs).toHaveLength(1));
    r.finish(0);
    await realDelay(60);
    await flush();
    r.screen.renderNow();
    expect(stripVTControlCharacters(r.screen.text())).not.toContain("late");
  });

  it("leaves SIGINT to the program", async () => {
    const r = await start();
    await handOver(r);
    r.proc.emit("SIGINT", "SIGINT");
    await realDelay(20);
    expect(r.proc.exits).toEqual([]);
    expect(r.killed).toEqual([]);
  });
});
