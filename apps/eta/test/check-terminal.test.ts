import { describe, expect, it, vi } from "xmas:test";
import { callUntilMounted } from "../scripts/call-until-mounted";

type Call = (target: string, action: string, args: unknown) => Promise<unknown>;

describe("callUntilMounted", () => {
  it("retries unknown op: projects.create and resolves once the op mounts", async () => {
    let time = 10_000;
    const sleeps: number[] = [];
    const call = vi
      .fn<
        (
          target: string,
          action: string,
          args: unknown,
        ) => Promise<{ project: { id: string } }>
      >()
      .mockRejectedValueOnce(new Error("unknown op: projects.create"))
      .mockRejectedValueOnce(new Error("unknown op: projects.create"))
      .mockResolvedValueOnce({ project: { id: "proj-1" } });

    const result = await callUntilMounted(
      call,
      "projects",
      "create",
      { path: "/tmp/demo" },
      {
        now: () => time,
        sleep: async (ms) => {
          sleeps.push(ms);
          time += ms;
        },
      },
    );

    expect(result).toEqual({ project: { id: "proj-1" } });
    expect(call).toHaveBeenCalledTimes(3);
    expect(call).toHaveBeenNthCalledWith(1, "projects", "create", {
      path: "/tmp/demo",
    });
    expect(call).toHaveBeenNthCalledWith(2, "projects", "create", {
      path: "/tmp/demo",
    });
    expect(call).toHaveBeenNthCalledWith(3, "projects", "create", {
      path: "/tmp/demo",
    });
    expect(sleeps).toEqual([100, 100]);
  });

  it("rejects immediately on non-unknown op errors", async () => {
    const sleeps: number[] = [];
    const failure = new Error("directory does not exist");
    const call = vi.fn<Call>().mockRejectedValueOnce(failure);

    await expect(
      callUntilMounted(
        call,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toBe(failure);

    expect(call).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);

    const wrongOp = new Error("unknown op: agents.create");
    const callOther = vi.fn<Call>().mockRejectedValueOnce(wrongOp);

    await expect(
      callUntilMounted(
        callOther,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toBe(wrongOp);

    expect(callOther).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  it("fails fast if the host has already exited", async () => {
    const preExitedCall = vi.fn<Call>();
    const sleeps: number[] = [];

    await expect(
      callUntilMounted(
        preExitedCall,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          hostExitCode: () => 1,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toThrow("host exited with code 1 before projects.create mounted");
    expect(preExitedCall).not.toHaveBeenCalled();
    expect(sleeps).toEqual([]);

    // Exit code 0 is falsy and must still trigger fast failure after an unknown op reply.
    let exitCode: number | null = null;
    const zeroExitCall = vi.fn<Call>().mockImplementation(async () => {
      exitCode = 0;
      throw new Error("unknown op: projects.create");
    });

    await expect(
      callUntilMounted(
        zeroExitCall,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          hostExitCode: () => exitCode,
          sleep: async (ms) => {
            sleeps.push(ms);
          },
        },
      ),
    ).rejects.toThrow("host exited with code 0 before projects.create mounted");
    expect(zeroExitCall).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);

    // Host exiting while sleeping before the next retry must also fail before retrying.
    let sleepExitCode: number | null = null;
    const sleepExitCall = vi
      .fn<Call>()
      .mockRejectedValue(new Error("unknown op: projects.create"));

    await expect(
      callUntilMounted(
        sleepExitCall,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          hostExitCode: () => sleepExitCode,
          sleep: async (ms) => {
            sleeps.push(ms);
            sleepExitCode = 137;
          },
        },
      ),
    ).rejects.toThrow(
      "host exited with code 137 before projects.create mounted",
    );
    expect(sleepExitCall).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([100]);
  });

  it("times out cleanly after deadline", async () => {
    let time = 1_000;
    const sleeps: number[] = [];
    const call = vi
      .fn<Call>()
      .mockRejectedValue(new Error("unknown op: projects.create"));

    await expect(
      callUntilMounted(
        call,
        "projects",
        "create",
        { path: "/tmp/demo" },
        {
          timeoutMs: 250,
          intervalMs: 100,
          now: () => time,
          sleep: async (ms) => {
            sleeps.push(ms);
            time += ms;
          },
        },
      ),
    ).rejects.toThrow(
      "timed out waiting for projects.create to mount after 250ms: unknown op: projects.create",
    );

    expect(call).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([100, 100, 50]);
  });
});
