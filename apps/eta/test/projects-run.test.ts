/**
 * A one-shot command in a project directory: it returns a run id at once, and
 * the output and status arrive on `projects.runs.<runId>`. Stopping is its own
 * call, because the wire has no client-to-host cancel.
 */
import type { ProjectRunOutput, ProjectRunStatus } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { LINK_LIMITS } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { RUN_LIMITS } from "../src/projects/runs";
import { until } from "./support/client";
import { world } from "./support/world";

const outputBytes = (output: ProjectRunOutput): number =>
  output.chunks.reduce(
    (total, chunk) => total + Buffer.byteLength(chunk.text),
    0,
  );

describe("projects.run", () => {
  it("publishes output and the exit code", async () => {
    const w = await world();
    const project = await w.project();
    const { runId } = (await w.client.call("projects", "run", {
      projectId: project.id,
      command: "printf out; printf err >&2",
    })) as { runId: string };
    const target = `projects.runs.${runId}`;
    w.client.subscribe(target);
    await until(
      () =>
        w.client.section<ProjectRunStatus>(target, "status")?.running === false,
    );
    const status = w.client.section<ProjectRunStatus>(target, "status");
    const output = w.client.section<ProjectRunOutput>(target, "output");
    expect(status).toMatchObject({
      running: false,
      code: 0,
      timedOut: false,
      aborted: false,
    });
    expect(output?.truncated).toBe(false);
    const text = output?.chunks.map((chunk) => chunk.text).join("") ?? "";
    expect(text).toContain("out");
    expect(text).toContain("err");
    expect(output?.chunks.some((chunk) => chunk.stream === "stderr")).toBe(
      true,
    );

    const failed = (await w.client.call("projects", "run", {
      projectId: project.id,
      command: "exit 3",
    })) as { runId: string };
    const failedTarget = `projects.runs.${failed.runId}`;
    w.client.subscribe(failedTarget);
    await until(
      () =>
        w.client.section<ProjectRunStatus>(failedTarget, "status")?.running ===
        false,
    );
    expect(
      w.client.section<ProjectRunStatus>(failedTarget, "status")?.code,
    ).toBe(3);
  });

  it("times out and says so", async () => {
    const w = await world();
    const project = await w.project();
    const { runId } = (await w.client.call("projects", "run", {
      projectId: project.id,
      command: "sleep 30",
      timeoutMs: 200,
    })) as { runId: string };
    const target = `projects.runs.${runId}`;
    w.client.subscribe(target);
    await until(
      () =>
        w.client.section<ProjectRunStatus>(target, "status")?.timedOut === true,
    );
    expect(w.client.section<ProjectRunStatus>(target, "status")).toMatchObject({
      running: false,
      code: 124,
      timedOut: true,
      aborted: false,
    });
  });

  it("returns before the command finishes, and stop aborts it", async () => {
    const w = await world();
    const project = await w.project();
    const started = Date.now();
    const { runId } = (await w.client.call("projects", "run", {
      projectId: project.id,
      command: "sleep 30",
    })) as { runId: string };
    expect(Date.now() - started).toBeLessThan(3_000);
    const target = `projects.runs.${runId}`;
    w.client.subscribe(target);
    await until(
      () =>
        w.client.section<ProjectRunStatus>(target, "status")?.running === true,
    );
    expect(await w.client.call("projects", "runStop", { runId })).toEqual({
      stopped: true,
    });
    await until(
      () =>
        w.client.section<ProjectRunStatus>(target, "status")?.aborted === true,
    );
    expect(w.client.section<ProjectRunStatus>(target, "status")).toMatchObject({
      running: false,
      aborted: true,
      timedOut: false,
    });
    expect(await w.client.call("projects", "runStop", { runId })).toEqual({
      stopped: false,
    });
  });

  it("truncates output past 1 MiB and marks it", async () => {
    const w = await world();
    const project = await w.project();
    const { runId } = (await w.client.call("projects", "run", {
      projectId: project.id,
      command:
        'awk \'BEGIN{s=""; for(i=0;i<100;i++) s=s "x"; for(i=0;i<20480;i++) printf "%s", s}\'',
      timeoutMs: 30_000,
    })) as { runId: string };
    const target = `projects.runs.${runId}`;
    w.client.subscribe(target);
    await until(
      () =>
        w.client.section<ProjectRunStatus>(target, "status")?.running === false,
      30_000,
    );
    const output = w.client.section<ProjectRunOutput>(target, "output");
    expect(output?.truncated).toBe(true);
    expect(outputBytes(output!)).toBe(RUN_LIMITS.outputBytes);
    expect(w.client.section<ProjectRunStatus>(target, "status")?.code).toBe(0);
  });

  it("refuses a blank command, a timeout out of range, and too many at once", async () => {
    const w = await world();
    const project = await w.project();
    const run = (args: Record<string, unknown>) =>
      w.client.call("projects", "run", { projectId: project.id, ...args });
    await expect(run({ command: "   " })).rejects.toThrow(/command/);
    await expect(run({ command: "true", timeoutMs: 0 })).rejects.toThrow(
      /timeoutMs/,
    );
    await expect(
      run({ command: "true", timeoutMs: LINK_LIMITS.runTimeoutMs + 1 }),
    ).rejects.toThrow(/timeoutMs/);
    await expect(
      w.client.call("projects", "run", { projectId: "nope", command: "true" }),
    ).rejects.toThrow(/no such project/);
    expect(
      await w.client.call("projects", "runStop", { runId: "nope" }),
    ).toEqual({ stopped: false });

    const ids: string[] = [];
    try {
      for (let i = 0; i < RUN_LIMITS.maxRunning; i += 1) {
        const { runId } = (await run({ command: "sleep 30" })) as {
          runId: string;
        };
        ids.push(runId);
      }
      await expect(run({ command: "sleep 30" })).rejects.toThrow(/too many/);
    } finally {
      for (const runId of ids)
        await w.client.call("projects", "runStop", { runId });
    }
  });
});
