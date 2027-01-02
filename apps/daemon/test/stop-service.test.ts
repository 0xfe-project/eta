import type { DetachedRunner } from "../src/service";
import { describe, expect, it } from "vitest";
import {
  STOP_SERVICE_DELAY_MS,
  stopOwnService,
  UNINSTALL_JOB_NAME,
} from "../src/stop-service";

const serviceEnv = { XPC_SERVICE_NAME: "io.eta.daemon" };
const binary = "/opt/eta/eta-daemon";

describe("stopOwnService", () => {
  it("answers at once and stops its own service a moment later from a job of its own", async () => {
    const starts: Parameters<DetachedRunner["start"]>[0][] = [];
    const scheduled: { run: () => Promise<void>; ms: number }[] = [];
    const result = await stopOwnService({
      env: serviceEnv,
      execPath: binary,
      runner: {
        start: async (job) => {
          starts.push(job);
        },
      },
      schedule: (run, ms) => {
        scheduled.push({ run, ms });
      },
    });
    expect(result).toEqual({ ok: true });
    // Nothing has run yet: the reply still has to leave the daemon.
    expect(starts).toEqual([]);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.ms).toBe(STOP_SERVICE_DELAY_MS);
    await scheduled[0]!.run();
    expect(starts).toEqual([
      {
        name: UNINSTALL_JOB_NAME,
        argv: [binary, "uninstall-service"],
        passEnv: [],
      },
    ]);
  });

  it("refuses when the daemon is run from source or not by a service", async () => {
    const runner = {
      start: async () => {
        throw new Error("should not run");
      },
    };
    const fromSource = await stopOwnService({
      env: {},
      execPath: "/usr/local/bin/bun",
      runner,
    });
    expect(fromSource).toMatchObject({ ok: false, unsupported: true });
    if (!fromSource.ok) expect(fromSource.reason).toMatch(/source/);
    const byHand = await stopOwnService({ env: {}, execPath: binary, runner });
    expect(byHand).toMatchObject({ ok: false, unsupported: true });
  });

  it("warns and stays quiet when the uninstall job cannot be started", async () => {
    const warnings: string[] = [];
    let scheduled: (() => Promise<void>) | undefined;
    const result = await stopOwnService({
      env: serviceEnv,
      execPath: binary,
      runner: {
        start: async () => {
          throw new Error("launchd is away");
        },
      },
      schedule: (run) => {
        scheduled = run;
      },
      warn: (message) => warnings.push(message),
    });
    expect(result).toEqual({ ok: true });
    await scheduled!();
    expect(warnings).toEqual([
      "could not stop the daemon service: launchd is away",
    ]);
  });
});
