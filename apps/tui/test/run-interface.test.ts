/**
 * How the interface is hooked into its process: every way the process can end goes through the
 * shutdown, and a program on the terminal is known to it. A double stands in for `process`.
 */
import type { ProcessLaunch } from "../src/ui/editor";
import type { InterfaceHooks, TerminalProgram } from "../src/ui/run-interface";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import { runInterface, runOnTerminal } from "../src/ui/run-interface";
import { EtaScreen } from "../src/ui/screen";
import { noDrafts } from "./ui-support/no-drafts";
import { realDelay } from "./ui-support/render";
import { FakeTerminal } from "./ui-support/screen";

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

/** A program on the terminal that ends when the test says so. */
function heldProgram(events: string[]) {
  let finish: (code: number) => void = () => {};
  const program: TerminalProgram = {
    exited: new Promise<number>((resolve) => {
      finish = resolve;
    }),
    kill: () => events.push("program:kill"),
  };
  return { program, finish: (code: number) => finish(code) };
}

function setup(
  options: { program?: TerminalProgram; stop?: () => Promise<void> } = {},
) {
  const events: string[] = [];
  const screen: string[] = [];
  const proc = new FakeProcess();
  const flushed: number[] = [];
  let hooks: InterfaceHooks | undefined;
  const launches: ProcessLaunch[] = [];
  runInterface({
    process: proc,
    controller: {
      start: async () => {},
      stop: async () => {
        events.push("stop");
        await options.stop?.();
      },
      killTemporaryNow: () => events.push("killTemporaryNow"),
    },
    deadlineMs: 1_000,
    drafts: { flush: () => flushed.push(events.length) },
    screen: {
      releaseMouse: () => screen.push("release"),
      end: () => {
        screen.push("end");
        events.push("end");
      },
    },
    startProgram: (launch) => {
      launches.push(launch);
      if (!options.program) throw new Error("no program in this test");
      return options.program;
    },
    draw: (given) => {
      hooks = given;
    },
  });
  if (!hooks) throw new Error("runInterface did not draw");
  return { events, proc, hooks, launches, screen, flushed };
}

const EDITOR: ProcessLaunch = { command: "vi", args: ["/test/eta/tui.json"] };

describe("runInterface", () => {
  it("kills the temporary host on the process's exit event", () => {
    const { events, proc } = setup();
    proc.emit("exit", 0);
    expect(events).toEqual(["killTemporaryNow"]);
  });

  it.each([
    "exit",
    "SIGINT",
    "SIGTERM",
    "SIGHUP",
    "uncaughtException",
    "unhandledRejection",
  ])("saves the drafts before anything else on %s", async (event) => {
    const { proc, flushed } = setup();
    proc.emit(event, new Error("x"));
    await realDelay(20);
    expect(flushed[0]).toBe(0);
  });

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "quits on %s: stops the controller, leaves the screen, exits 0",
    async (signal) => {
      const { events, proc } = setup();
      proc.emit(signal, signal);
      await realDelay(20);
      expect(events).toEqual(["stop", "end"]);
      expect(proc.exits).toEqual([0]);
    },
  );

  it("quits through the quit it hands the interface", async () => {
    const { events, proc, hooks } = setup();
    await hooks.quit();
    expect(events).toEqual(["stop", "end"]);
    expect(proc.exits).toEqual([0]);
  });

  it.each(["uncaughtException", "unhandledRejection"] as const)(
    "crashes on %s: prints the error and exits 1",
    async (event) => {
      const { events, proc } = setup();
      proc.emit(event, new Error(`${event} here`));
      await realDelay(20);
      expect(events).toEqual(["stop", "killTemporaryNow", "end"]);
      expect(proc.errors.join("")).toContain(`${event} here`);
      expect(proc.exits).toEqual([1]);
    },
  );

  it("starts programs on the terminal with startProgram and leaves SIGINT to them while they run", async () => {
    const events: string[] = [];
    const held = heldProgram(events);
    const { proc, hooks, launches } = setup({ program: held.program });
    const ran = hooks.runProcess(EDITOR);
    expect(launches).toEqual([EDITOR]);

    proc.emit("SIGINT", "SIGINT");
    await realDelay(20);
    expect(proc.exits).toEqual([]);
    expect(events).toEqual([]);

    held.finish(0);
    expect(await ran).toBe(0);
    proc.emit("SIGINT", "SIGINT");
    await realDelay(20);
    expect(proc.exits).toEqual([0]);
  });

  it("kills the program on the terminal when a SIGTERM quits eta", async () => {
    const events: string[] = [];
    const held = heldProgram(events);
    const { proc, hooks } = setup({ program: held.program });
    void hooks.runProcess(EDITOR);
    proc.emit("SIGTERM", "SIGTERM");
    await realDelay(20);
    expect(events).toEqual(["program:kill"]);
    expect(proc.exits).toEqual([0]);
  });

  it("kills the program on the terminal when eta crashes", async () => {
    const events: string[] = [];
    const held = heldProgram(events);
    const { proc, hooks } = setup({ program: held.program });
    void hooks.runProcess(EDITOR);
    proc.emit("uncaughtException", new Error("boom"));
    await realDelay(20);
    expect(events).toEqual(["program:kill"]);
    expect(proc.exits).toEqual([1]);
  });
});

describe("runInterface and the screen", () => {
  const neverStops = () => new Promise<void>(() => {});

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "releases the mouse on %s before the host has stopped",
    async (signal) => {
      const r = setup({ stop: neverStops });
      r.proc.emit(signal, signal);
      await realDelay(20);
      expect(r.events).toEqual(["stop"]);
      expect(r.screen).toEqual(["release"]);
    },
  );

  it.each(["uncaughtException", "unhandledRejection"] as const)(
    "releases the mouse on %s before the host has stopped",
    async (event) => {
      const r = setup({ stop: neverStops });
      r.proc.emit(event, new Error("boom"));
      await realDelay(20);
      expect(r.events).toEqual(["stop"]);
      expect(r.screen).toEqual(["release"]);
    },
  );
});

describe("once eta is leaving", () => {
  const neverStops = () => new Promise<void>(() => {});

  it.each([
    ["quits", (proc: FakeProcess) => proc.emit("SIGTERM", "SIGTERM")],
    [
      "crashes",
      (proc: FakeProcess) => proc.emit("uncaughtException", new Error("boom")),
    ],
  ])("starts no program after it %s", async (_how, leave) => {
    const events: string[] = [];
    const { proc, hooks, launches } = setup({
      program: heldProgram(events).program,
      stop: neverStops,
    });
    leave(proc);
    expect(await hooks.runProcess(EDITOR)).toBeNull();
    expect(launches).toEqual([]);
  });

  it("cancels the programs waiting for the terminal", async () => {
    const events: string[] = [];
    const held = heldProgram(events);
    const screen = new EtaScreen(new FakeTerminal(), false);
    const proc = new FakeProcess();
    const launches: ProcessLaunch[] = [];
    let hooks: InterfaceHooks | undefined;
    runInterface({
      process: proc,
      controller: {
        start: async () => {},
        stop: neverStops,
        killTemporaryNow: () => {},
      },
      deadlineMs: 1_000,
      screen,
      drafts: noDrafts,
      startProgram: (launch) => {
        launches.push(launch);
        return { ...held.program, kill: () => held.finish(1) };
      },
      draw: (given) => {
        hooks = given;
      },
    });
    const given = hooks;
    if (!given) throw new Error("runInterface did not draw");
    screen.take();
    const running = screen.handOver(() => given.runProcess(EDITOR));
    const waiting = screen.handOver(() => given.runProcess(EDITOR));
    await realDelay(20);
    proc.emit("SIGTERM", "SIGTERM");
    expect(await running).toBe(1);
    expect(await waiting).toBeNull();
    expect(launches).toHaveLength(1);
    screen.end();
  });
});

describe("runOnTerminal", () => {
  const started: TerminalProgram[] = [];
  afterEach(() => {
    for (const program of started.splice(0)) program.kill();
  });
  function start(launch: ProcessLaunch): TerminalProgram {
    const program = runOnTerminal(launch);
    started.push(program);
    return program;
  }

  it("resolves with the program's exit code", async () => {
    const program = start({
      command: process.execPath,
      args: ["-e", "process.exit(3)"],
    });
    expect(await program.exited).toBe(3);
  });

  it("rejects when the program cannot start", async () => {
    const program = start({
      command: "eta-tui-no-such-program",
      args: [],
    });
    await expect(program.exited).rejects.toThrow();
  });

  it("ends the program with kill", async () => {
    const program = start({
      command: process.execPath,
      args: ["-e", "setTimeout(() => {}, 30000)"],
    });
    await realDelay(200);
    const begun = Date.now();
    program.kill();
    const code = await program.exited;
    expect(code).not.toBe(0);
    expect(Date.now() - begun).toBeLessThan(5_000);
  });
});
