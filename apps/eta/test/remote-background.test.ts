/**
 * Background work on a daemon's machine. The session of an agent pinned to a daemon runs there, so
 * its runtime's task reports are the daemon's: it waits on them for the primary (`backgrounded`
 * over the link), its pending state reaches the browser on the mirrored session target, and one
 * task is stopped through `sessions.stopTask`, which the primary hands to the daemon.
 *
 * A daemon older than all this answers `backgrounded` with "unknown method": the primary takes that
 * as a session with nothing in the background, and the run goes on as it always did.
 *
 * oar's scripted runtime stands in for Claude Code on the daemon, as in `task-background.test.ts`.
 */
import type { Runtime, Session } from "@botiverse/oar";
import type { ScriptedTask, ScriptedTurn } from "@botiverse/oar/testing";
import type { RuntimeBackgroundTask } from "@eta/core";
import type { Peer } from "@eta/daemon";
import type { RemoteWorld } from "./support/remote";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { DaemonNode } from "@eta/daemon";
import { createOarRuntimes } from "@eta/runtime-oar";
import { afterEach, describe, expect, it, vi } from "vitest";
import { until } from "./support/client";
import { remoteWorld } from "./support/remote";

/** Call one of eta's tools the way Claude Code does: over the MCP server the session was given. */
async function callHostTool(
  turn: ScriptedTurn,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const server = turn.options.mcpServers?.find((entry) => entry.name === "eta");
  if (server === undefined || !("url" in server))
    throw new Error("the session was not given eta's tools");
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      ...server.headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const reply = (await response.json()) as {
    result?: { content: { text?: string }[] };
    error?: { message: string };
  };
  if (reply.result === undefined)
    throw new Error(reply.error?.message ?? "no result");
  return reply.result.content.map((part) => part.text ?? "").join("");
}

const NOTIFICATION = "<task-notification>build completed</task-notification>";

/**
 * Claude Code on the daemon, as a script: the task's first turn starts a build in the background
 * and stops without reporting; the turn on the build's notification reports (`finishes`, for an
 * executor; a mentioned agent only answers). Its sessions can
 * stop one task (`stopTask`), which ends the build as stopped.
 */
function claudeOnDaemon({ finishes = true }: { finishes?: boolean } = {}) {
  const sessions: Session[] = [];
  const inputs: string[] = [];
  const builds: ScriptedTask[] = [];
  const stops: string[] = [];
  const scripted = scriptedRuntime({
    id: "claude",
    turn: async (turn) => {
      inputs.push(turn.input);
      if (turn.input === NOTIFICATION) {
        turn.say("The build passed.");
        if (finishes)
          await turn.tool("mcp__eta__finish_task", "{}", async () =>
            callHostTool(turn, "finish_task", { summary: "Built and passed." }),
          );
        return;
      }
      if (inputs.length === 1)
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
      // Claude Code stops one background task on its own; the scripted runtime has no such call.
      Object.assign(session, {
        stopTask: async (taskId: string) => {
          stops.push(taskId);
          builds.find((build) => build.taskId === taskId)?.end("stopped");
          return { kind: "accepted" };
        },
      });
      sessions.push(session);
      return session;
    },
  };
  return {
    runtimes: createOarRuntimes({
      registry: createRuntimeRegistry([runtime]),
    }),
    sessions,
    inputs,
    builds,
    stops,
  };
}

/** A daemon with Claude Code on it, an agent pinned there, and a task in a project there. */
async function onDaemon() {
  const claude = claudeOnDaemon();
  const r = await remoteWorld({}, { node: { runtimes: claude.runtimes } });
  const agent = await r.agent("Ada", {
    runtime: "claude",
    machineId: r.daemon.machineId,
  });
  const group = await r.group(r.remoteProject.id, [agent.id]);
  await r.watch(group.id);
  const task = r.host.product.board.create(
    {
      title: "Build",
      description: "Run the build",
      status: "todo",
      conversationId: group.id,
      workspace: "local",
    },
    { kind: "agent", agentId: agent.id },
  );
  return { r, task, ...claude };
}

const runOf = (r: RemoteWorld, taskId: string) =>
  r.host.db
    .query<{ status: string; error: string | null }, [string]>(
      "SELECT status, error FROM task_run WHERE task_id = ? ORDER BY created_at DESC, rowid DESC",
    )
    .get(taskId)!;

const sessionOf = (r: RemoteWorld, taskId: string): string =>
  r.host.db
    .query<{ session_id: string }, [string]>(
      "SELECT session_id FROM task_run WHERE task_id = ? AND session_id IS NOT NULL",
    )
    .get(taskId)!.session_id;

const kinds = (r: RemoteWorld, taskId: string): string[] =>
  r.host.product.board.activity(taskId).map((entry) => entry.kind);

/** Every `runtime:background` the browser was shown on a session's target, oldest first. */
function backgroundShown(
  r: RemoteWorld,
  sessionId: string,
): RuntimeBackgroundTask[][] {
  return r.client.frames.flatMap((frame) => {
    const event = frame as {
      type: string;
      target?: string;
      name?: string;
      data?: { tasks: RuntimeBackgroundTask[] };
    };
    return event.type === "event" &&
      event.target === `sessions.${sessionId}` &&
      event.name === "runtime:background" &&
      event.data !== undefined
      ? [event.data.tasks]
      : [];
  });
}

const settle = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("a task run on a daemon whose runtime works on in the background", () => {
  it("waits there for the runtime's own turn, and finishes in it, never nudged", async () => {
    const { r, task, sessions, inputs, builds } = await onDaemon();
    await until(() => inputs.length === 1 && builds.length === 1);
    // The turn has ended with the build still going: the run waits, it does not nudge or fail.
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    await settle(1_500);
    expect(runOf(r, task.id).status).toBe("running");
    expect(kinds(r, task.id)).not.toContain("run_nudged");
    expect(inputs).toHaveLength(1);
    // The wait is the daemon's: the primary asked for it over the link.
    expect(
      r.traffic.in.some((text) => text.includes('"method":"backgrounded"')),
    ).toBe(true);

    // The build ends, and the runtime answers its notification with a turn of its own.
    builds[0]!.end("completed", { summary: "done" });
    await sessions.at(-1)!.queue(NOTIFICATION);
    await until(() => runOf(r, task.id).status === "completed");
    expect(r.host.product.board.detail(task.id)!.status).toBe("in_review");
    expect(inputs).toEqual([expect.stringContaining("task #"), NOTIFICATION]);
    expect(kinds(r, task.id)).not.toContain("run_nudged");
  });

  it("stops waiting there when the user comments, and the comment is the session's next prompt", async () => {
    const { r, task, sessions, inputs, builds } = await onDaemon();
    await until(() => inputs.length === 1 && builds.length === 1);
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    await until(() =>
      r.traffic.in.some((text) => text.includes('"method":"backgrounded"')),
    );
    await r.client.call("tasks", "comment", {
      taskId: task.id,
      body: "How is the build going?",
    });
    // The primary cancels the daemon's wait and gives the comment as the run's next turn.
    await until(() => inputs.length === 2);
    expect(inputs[1]).toContain("How is the build going?");
    expect(r.traffic.in.some((text) => text.includes('"op":"cancel"'))).toBe(
      true,
    );
  });

  it("shows the browser what the session is pending on, and stops one task when asked", async () => {
    const { r, task, sessions, inputs, builds, stops } = await onDaemon();
    await until(() => inputs.length === 1 && builds.length === 1);
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    const id = sessionOf(r, task.id);
    // The browser watches the session as it watches one on the primary.
    r.client.subscribe(`sessions.${id}`);
    await until(() =>
      backgroundShown(r, id).some((tasks) => tasks.length === 1),
    );
    expect(
      backgroundShown(r, id)
        .filter((tasks) => tasks.length === 1)
        .at(-1),
    ).toEqual([
      {
        id: builds[0]!.taskId,
        name: "sleep 60 && echo done",
        startedAt: expect.any(Number),
        status: "running",
      },
    ]);

    // A task the runtime does not run is refused, not failed.
    await expect(
      r.client.call("sessions", "stopTask", { session: id, taskId: "nope" }),
    ).resolves.toEqual({
      stopped: false,
      reason: "no such background task: nope",
    });
    // The user stops the build: the call goes to the daemon, and the runtime ends it.
    await expect(
      r.client.call("sessions", "stopTask", {
        session: id,
        taskId: builds[0]!.taskId,
      }),
    ).resolves.toEqual({ stopped: true });
    expect(stops).toEqual([builds[0]!.taskId]);
    await until(() => backgroundShown(r, id).at(-1)?.length === 0);
  });
});

describe("a mentioned agent on a daemon whose runtime works on in the background", () => {
  it("answers, waits there for the runtime's own turn, and answers again from it", async () => {
    const claude = claudeOnDaemon({ finishes: false });
    const r = await remoteWorld({}, { node: { runtimes: claude.runtimes } });
    const ada = await r.agent("Ada", {
      runtime: "claude",
      machineId: r.daemon.machineId,
    });
    const bea = await r.agent("Bea", {
      runtime: "claude",
      machineId: r.daemon.machineId,
    });
    const group = await r.group(r.remoteProject.id, [ada.id, bea.id]);
    await r.watch(group.id);
    // In the backlog, the executor does not run: only the mentioned agent does.
    const task = r.host.product.board.create(
      {
        title: "Dark mode",
        description: "Do dark mode",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await r.client.call("tasks", "comment", {
      taskId: task.id,
      body: "@Bea how should dark mode look?",
      mentions: [bea.id],
    });
    const answers = () =>
      r.host.product.board
        .activity(task.id)
        .filter(
          (entry) => entry.kind === "comment" && entry.actor.agentId === bea.id,
        )
        .map((entry) => entry.body);

    await until(() => claude.builds.length === 1 && answers().length === 1);
    await until(() => claude.sessions.at(-1)?.status().value.kind === "idle");
    await settle(1_500);
    expect(runOf(r, task.id).status).toBe("running");

    claude.builds[0]!.end("completed", { summary: "done" });
    // The runtime's own turn on the notification is the mentioned agent's second answer.
    await claude.sessions.at(-1)!.queue(NOTIFICATION);
    await until(() => runOf(r, task.id).status === "completed");
    expect(answers()).toEqual([
      "The build is running in the background.",
      "The build passed.",
    ]);
  });
});

describe("a daemon older than background work", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is asked, says it does not know the call, and the run goes on as before: nudged, then failed", async () => {
    // The daemon serves everything but `backgrounded`, as one built before it did.
    const attach = DaemonNode.prototype.attach;
    vi.spyOn(DaemonNode.prototype, "attach").mockImplementation(function (
      this: DaemonNode,
      peer: Peer,
    ) {
      const old = new Proxy(peer, {
        get: (target, key) => {
          if (key === "handle")
            return (method: string, handler: never) =>
              method === "backgrounded"
                ? undefined
                : target.handle(method, handler);
          const value: unknown = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return attach.call(this, old);
    });
    const { r, task, inputs } = await onDaemon();
    await until(() => runOf(r, task.id).status === "failed");
    expect(runOf(r, task.id).error).toBe(
      "The run ended without calling finish_task.",
    );
    expect(kinds(r, task.id)).toEqual(
      expect.arrayContaining(["run_nudged", "run_failed"]),
    );
    // The brief, then the nudge: never a wait. (A link that a loaded machine drops can run it once
    // more, which is the same pair again.)
    expect(inputs.length).toBeGreaterThanOrEqual(2);
    expect(inputs[0]).toContain("task #");
    expect(inputs[1]).toContain("You stopped without calling finish_task");
    expect(
      r.traffic.out.some((text) =>
        text.includes("unknown method: backgrounded"),
      ),
    ).toBe(true);
  });
});
