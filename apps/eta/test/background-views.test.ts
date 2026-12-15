/**
 * What clients are told of background work, over the wire: a task's board row carries what its
 * run's runtime runs in the background (beside its status, which stays as it is), the session's
 * `background` section lists each task for the run panel, `sessions.stopTask` stops one through
 * the runtime's single-task stop, and a group member with background work is free, with its work
 * on its member row.
 *
 * oar's scripted runtime stands in for Claude Code; it has no single-task stop of its own, so the
 * test gives its sessions one that ends the task the way Claude Code reports a stopped one.
 */
import type { Runtime, Session } from "@botiverse/oar";
import type { ScriptedTask } from "@botiverse/oar/testing";
import type {
  BackgroundTaskView,
  BoardTaskView,
  MemberView,
} from "@eta/client-contracts";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { world } from "./support/world";

/** A Claude Code whose every first turn starts a build in the background and stops. */
async function onClaude() {
  const sessions: Session[] = [];
  const builds: ScriptedTask[] = [];
  const stops: string[] = [];
  const scripted = scriptedRuntime({
    id: "claude",
    turn: async (turn) => {
      builds.push(
        turn.task({
          taskType: "shell",
          description: "sleep 60 && echo done",
          background: true,
        }),
      );
      turn.say("The build is running in the background.");
    },
  });
  const runtime: Runtime = {
    ...scripted,
    session: async (installation, options, context) => {
      const session = await scripted.session(installation, options, context);
      // The single-task stop Claude Code has: the task ends, reported as stopped.
      (session as { stopTask?: Session["stopTask"] }).stopTask = async (
        taskId,
      ) => {
        stops.push(taskId);
        builds.find((build) => build.taskId === taskId)?.end("stopped");
        return { kind: "accepted" } as Awaited<
          ReturnType<NonNullable<Session["stopTask"]>>
        >;
      };
      sessions.push(session);
      return session;
    },
  };
  const w = await world({
    runtimes: createOarRuntimes({ registry: createRuntimeRegistry([runtime]) }),
  });
  const agent = await w.agent("Ada", { runtime: "claude" });
  const project = await w.project();
  const group = await w.group(project.id, [agent.id]);
  await w.watch(group.id);
  return { w, agent, group, sessions, builds, stops };
}

describe("background work on the wire", () => {
  it("rides on the task's row beside its status, lists in the session, and stops one task", async () => {
    const { w, agent, group, builds, stops } = await onClaude();
    w.client.subscribe("tasks");
    const task = w.host.product.board.create(
      {
        title: "Build",
        description: "Run the build",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );
    const row = () =>
      w.client
        .section<BoardTaskView[]>("tasks", "list")
        ?.find((entry) => entry.id === task.id);
    await until(() => row()?.pending?.background === 1);
    // The task's status and its run's are what they were: the run is going, in the background.
    expect(row()!.status).toBe("in_progress");
    expect(row()!.runStatus).toBe("running");
    expect(row()!.pending!.tasks).toEqual([
      {
        id: builds[0]!.taskId,
        name: "sleep 60 && echo done",
        startedAt: expect.any(Number),
        status: "running",
      },
    ]);

    // Its latest word reaches the row and the session's own section.
    const sessionId = w.host.db
      .query<{ session_id: string }, [string]>(
        "SELECT session_id FROM task_run WHERE task_id = ? AND session_id IS NOT NULL",
      )
      .get(task.id)!.session_id;
    w.client.subscribe(`sessions.${sessionId}`);
    const listed = () =>
      w.client.section<BackgroundTaskView[]>(
        `sessions.${sessionId}`,
        "background",
      );
    await until(() => listed()?.length === 1);
    builds[0]!.update({ description: "compiling 3/10" });
    await until(() => row()?.pending?.tasks[0]?.detail === "compiling 3/10");
    await until(() => listed()?.[0]?.detail === "compiling 3/10");

    // A task that is not one of its background tasks is refused, with why.
    await expect(
      w.client.call("sessions", "stopTask", {
        session: sessionId,
        taskId: "no-such-task",
      }),
    ).resolves.toEqual({
      stopped: false,
      reason: expect.stringMatching(/no such background task/),
    });

    // The stop goes to the runtime for that task alone, and the views follow its end.
    await expect(
      w.client.call("sessions", "stopTask", {
        session: sessionId,
        taskId: builds[0]!.taskId,
      }),
    ).resolves.toEqual({
      stopped: true,
    });
    expect(stops).toEqual([builds[0]!.taskId]);
    await until(() => listed()?.length === 0);
    await until(() => row() !== undefined && row()!.pending === undefined);
  });

  it("leaves a group member with background work free, its work on its row", async () => {
    const { w, agent, group, builds } = await onClaude();
    await w.send(group.id, "build it");
    const member = () =>
      w.client
        .section<MemberView[]>(`conversations.${group.id}`, "members")
        ?.find((entry) => entry.agentId === agent.id);
    // Its reply ends with the build still going: it is free, and its row says what runs.
    await until(
      () => member()?.status === "idle" && member()?.pending?.background === 1,
    );
    expect(member()!.pending!.tasks[0]).toMatchObject({
      id: builds[0]!.taskId,
      name: "sleep 60 && echo done",
      status: "running",
    });

    builds[0]!.end("completed", { summary: "done" });
    await until(
      () => member() !== undefined && member()!.pending === undefined,
    );
  });
});
