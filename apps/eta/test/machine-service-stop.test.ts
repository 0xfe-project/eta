import type { MachineLink } from "../src/machines/hub";
import { describe, expect, it } from "vitest";
import { stopDaemonService } from "../src/machines/remove";

type Link = Parameters<typeof stopDaemonService>[0];

function fakeLink(daemon: (...args: unknown[]) => Promise<unknown>): Link {
  return { daemon } as unknown as Pick<MachineLink, "daemon">;
}

describe("stopDaemonService", () => {
  it("reports an unlinked machine as unreachable", async () => {
    expect(await stopDaemonService(undefined)).toEqual({
      status: "unreachable",
      reason: "the machine is not connected",
    });
  });

  it("asks stopService with a timeout and reports acceptance", async () => {
    const calls: unknown[][] = [];
    const link = fakeLink(async (...args) => {
      calls.push(args);
      return { ok: true };
    });
    expect(await stopDaemonService(link)).toEqual({ status: "disabled" });
    expect(calls).toEqual([["stopService", {}, { timeoutMs: 5_000 }]]);
  });

  it("tells an unsupported daemon from a failed one", async () => {
    expect(
      await stopDaemonService(
        fakeLink(async () => ({
          ok: false,
          unsupported: true,
          reason: "this daemon runs from source",
        })),
      ),
    ).toEqual({
      status: "unsupported",
      reason: "this daemon runs from source",
    });
    expect(
      await stopDaemonService(
        fakeLink(async () => ({ ok: false, reason: "no permission" })),
      ),
    ).toEqual({ status: "failed", reason: "no permission" });
  });

  it("treats an older daemon's unknown method as unsupported and other failures as failed", async () => {
    expect(
      await stopDaemonService(
        fakeLink(async () => {
          throw new Error("unknown method: stopService");
        }),
      ),
    ).toMatchObject({ status: "unsupported" });
    expect(
      await stopDaemonService(
        fakeLink(async () => {
          throw new Error("timed out");
        }),
      ),
    ).toEqual({ status: "failed", reason: "timed out" });
  });
});
