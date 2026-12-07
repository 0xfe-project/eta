/**
 * How a Windows terminal says its shell exited. `node-pty` fires `exit` when ConPTY's output pipe
 * closes and can fire it before the exit status reaches it; the status still comes out right.
 */
import type { IPty } from "node-pty";
import type { NodePtySpawn, OpenPty } from "../src/terminal/pty";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXIT_CODE_WAIT_MS, openWindows } from "../src/terminal/pty";

interface FakeConpty {
  spawn: NodePtySpawn;
  /** The output pipe closed: `node-pty` fires `exit` with what its agent has heard so far. */
  pipeClosed: () => void;
  /** The native side heard the process's exit status. */
  statusHeard: (code: number) => void;
}

function fakeConpty(): FakeConpty {
  let fireExit: (event: { exitCode: number }) => void = () => undefined;
  const agent = {
    exitCode: undefined as number | undefined,
    _$onProcessExit(code: number) {
      agent.exitCode = code;
    },
  };
  const pty = {
    _agent: agent,
    onData: () => ({ dispose: () => undefined }),
    onExit: (listener: (event: { exitCode: number }) => void) => {
      fireExit = listener;
      return { dispose: () => undefined };
    },
    write: () => undefined,
    resize: () => undefined,
    kill: () => undefined,
  };
  return {
    spawn: () => pty as unknown as IPty,
    pipeClosed: () => fireExit({ exitCode: agent.exitCode as number }),
    statusHeard: (code) => agent._$onProcessExit(code),
  };
}

function open(conpty: FakeConpty, onExit: OpenPty["onExit"]): void {
  openWindows(
    {
      file: "cmd.exe",
      args: [],
      cwd: ".",
      env: {},
      cols: 80,
      rows: 24,
      onData: () => undefined,
      onExit,
    },
    conpty.spawn,
  );
}

describe("a Windows terminal's exit", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("carries the exit status that reaches node-pty after its exit event", async () => {
    const conpty = fakeConpty();
    const exited = new Promise<number | null>((resolve) =>
      open(conpty, resolve),
    );
    conpty.pipeClosed();
    conpty.statusHeard(3);
    expect(await exited).toBe(3);
  });

  it("says there is no status when none comes", async () => {
    vi.useFakeTimers();
    const conpty = fakeConpty();
    const onExit = vi.fn();
    open(conpty, onExit);
    conpty.pipeClosed();
    expect(onExit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(EXIT_CODE_WAIT_MS);
    expect(onExit).toHaveBeenCalledExactlyOnceWith(null);
  });
});
