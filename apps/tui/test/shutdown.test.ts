/** How eta ends: quitting, crashing, and the signals. */
import { describe, expect, it } from "vitest";
import { createShutdown } from "../src/ui/shutdown";
import { realDelay } from "./ui-support/render";

function harness(options: { stopMs?: number; deadlineMs?: number } = {}) {
  const events: string[] = [];
  // How many events had happened each time the terminal was released.
  const released: number[] = [];
  const shutdown = createShutdown({
    releaseTerminal: () => released.push(events.length),
    stop: async () => {
      events.push("stop:start");
      await realDelay(options.stopMs ?? 0);
      events.push("stop:end");
    },
    killNow: () => events.push("kill"),
    restore: () => events.push("restore"),
    writeError: (text) => events.push(`stderr:${text.split("\n")[0]}`),
    exit: (code) => events.push(`exit:${code}`),
    deadlineMs: options.deadlineMs ?? 1_000,
  });
  return { events, released, shutdown };
}

describe("quit", () => {
  it("stops the controller, then leaves the screen, then exits 0, once", async () => {
    const { events, shutdown } = harness();
    await Promise.all([shutdown.quit(), shutdown.quit()]);
    expect(events).toEqual(["stop:start", "stop:end", "restore", "exit:0"]);
  });
});

describe("crash", () => {
  it("stops the temporary host gracefully first, then kills what is left, leaves the screen, prints the error and exits 1", async () => {
    const { events, shutdown } = harness();
    await shutdown.crash(new Error("render broke"));
    expect(events).toEqual([
      "stop:start",
      "stop:end",
      "kill",
      "restore",
      "stderr:Error: render broke",
      "exit:1",
    ]);
  });

  it("does not wait for a stop that outlasts the deadline", async () => {
    const { events, shutdown } = harness({ stopMs: 2_000, deadlineMs: 50 });
    const started = Date.now();
    await shutdown.crash(new Error("stuck"));
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(events).toEqual([
      "stop:start",
      "kill",
      "restore",
      "stderr:Error: stuck",
      "exit:1",
    ]);
  });

  it("prints something that is not an Error as text", async () => {
    const { events, shutdown } = harness();
    await shutdown.crash("plain words");
    expect(events).toContain("stderr:plain words");
  });

  it("takes over from a quit in progress and runs once", async () => {
    const { events, shutdown } = harness({ stopMs: 100 });
    const quitting = shutdown.quit();
    await shutdown.crash(new Error("during quit"));
    await shutdown.crash(new Error("again"));
    void quitting;
    expect(events.filter((e) => e.startsWith("exit:"))).toEqual(["exit:1"]);
    expect(events.filter((e) => e.startsWith("stderr:"))).toEqual([
      "stderr:Error: during quit",
    ]);
  });
});

describe("signals", () => {
  it("gives SIGINT back after a program that could not start", async () => {
    const { events, shutdown } = harness();
    await expect(
      shutdown.runChild(Promise.reject(new Error("ENOENT"))),
    ).rejects.toThrow("ENOENT");
    shutdown.onSignal("SIGINT");
    await realDelay(10);
    expect(events.at(-1)).toBe("exit:0");
  });
});
