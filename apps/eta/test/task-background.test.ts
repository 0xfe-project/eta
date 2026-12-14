/**
 * A task run whose runtime keeps working in the background after its turn ends. Claude Code moves
 * a long build to the background and stops; when the build ends it opens a turn of its own on the
 * notification. The run waits for that turn instead of nudging or failing, and takes it as its own.
 * A mentioned agent's run waits the same way. Meanwhile the session says what it is pending on, and
 * is not closed under that work; a host that stops during the wait ends the run as completed, and
 * the session's next prompt tells the agent its work was lost.
 *
 * oar's scripted runtime stands in for Claude Code: a turn starts a background task through its
 * task reports, and a queued input on the idle session is the turn the runtime opens by itself.
 */
import type { Runtime, Session } from "@botiverse/oar";
import type { ScriptedTask, ScriptedTurn } from "@botiverse/oar/testing";
import type { World } from "./support/world";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { databasePath } from "../src/db";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { world } from "./support/world";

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
 * A host whose Claude Code is a script: the task's first turn starts a build in the background
 * (when `backgrounds`) and stops without reporting; the turn on the build's notification reports.
 */
async function onClaude(backgrounds: boolean, dataDir?: string) {
  const sessions: Session[] = [];
  const inputs: string[] = [];
  const builds: ScriptedTask[] = [];
  const scripted = scriptedRuntime({
    id: "claude",
    turn: async (turn) => {
      inputs.push(turn.input);
      if (turn.input === NOTIFICATION) {
        turn.say("The build passed.");
        await turn.tool("mcp__eta__finish_task", "{}", async () =>
          callHostTool(turn, "finish_task", { summary: "Built and passed." }),
        );
        return;
      }
      if (inputs.length === 1 && backgrounds)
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
      sessions.push(session);
      return session;
    },
  };
  const w = await world({
    runtimes: createOarRuntimes({ registry: createRuntimeRegistry([runtime]) }),
    ...(dataDir === undefined ? {} : { dataDir }),
  });
  const agent = await w.agent("Ada", { runtime: "claude" });
  const project = await w.project();
  const group = await w.group(project.id, [agent.id]);
  await w.watch(group.id);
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
  return { w, task, sessions, inputs, builds };
}

const runOf = (w: World, taskId: string) =>
  w.host.db
    .query<{ status: string; error: string | null }, [string]>(
      "SELECT status, error FROM task_run WHERE task_id = ? ORDER BY created_at DESC, rowid DESC",
    )
    .get(taskId)!;

const sessionOf = (w: World, taskId: string): string =>
  w.host.db
    .query<{ session_id: string }, [string]>(
      "SELECT session_id FROM task_run WHERE task_id = ? AND session_id IS NOT NULL",
    )
    .get(taskId)!.session_id;

const managedOf = (w: World, sessionId: string) =>
  w.host.server.sessions
    .openSessions()
    .find((entry) => entry.meta.id === sessionId)!;

/** What a session's row on disk says. */
async function rowOf(
  dataDir: string,
  sessionId: string,
): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(dataDir, "sessions", sessionId, "meta.json"), "utf8"),
  ) as Record<string, unknown>;
}

const kinds = (w: World, taskId: string): string[] =>
  w.host.product.board.activity(taskId).map((entry) => entry.kind);

describe("a task run whose runtime works on in the background", () => {
  it("waits for the runtime's own turn when the work ends, and finishes in it, never nudged", async () => {
    const { w, task, sessions, inputs, builds } = await onClaude(true);
    await until(() => inputs.length === 1 && builds.length === 1);
    // The turn has ended with the build still going: the run waits, it does not nudge or fail.
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(runOf(w, task.id).status).toBe("running");
    expect(kinds(w, task.id)).not.toContain("run_nudged");
    expect(inputs).toHaveLength(1);
    // Moving the task now is a question: the run waits on work in the background.
    expect(w.host.product.board.moveAnswer(task.id, "in_review")).toEqual({
      ambiguous: true,
      choices: ["stopRun"],
      causes: ["run_going", "background"],
      stopsRuns: false,
    });

    // The build ends, and the runtime answers its notification with a turn of its own.
    builds[0]!.end("completed", { summary: "done" });
    await sessions.at(-1)!.queue(NOTIFICATION);
    await until(() => runOf(w, task.id).status === "completed");
    expect(w.host.product.board.detail(task.id)!.status).toBe("in_review");
    expect(inputs).toEqual([expect.stringContaining("task #"), NOTIFICATION]);
    expect(kinds(w, task.id)).not.toContain("run_nudged");
  });

  it("nudges and then fails a run that stops with nothing in the background, as before", async () => {
    const { w, task, inputs } = await onClaude(false);
    await until(() => runOf(w, task.id).status === "failed");
    expect(runOf(w, task.id).error).toBe(
      "The run ended without calling finish_task.",
    );
    expect(kinds(w, task.id)).toEqual(
      expect.arrayContaining(["run_nudged", "run_failed"]),
    );
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).toContain("You stopped without calling finish_task");
    // Not the infrastructure's failure: the task is blocked at once, and nothing runs again.
    await until(
      () => w.host.product.board.detail(task.id)!.status === "blocked",
    );
  });
});

describe("a session pending on background work", () => {
  it("says what it waits on, keeps it in its row, and is not closed under it", async () => {
    const dataDir = await tempDir();
    const { w, task, sessions, inputs, builds } = await onClaude(true, dataDir);
    await until(() => inputs.length === 1 && builds.length === 1);
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    const id = sessionOf(w, task.id);
    const managed = managedOf(w, id);
    await until(() => managed.pending?.().background === 1);
    expect(managed.pending!()).toEqual({
      background: 1,
      tasks: [
        {
          id: builds[0]!.taskId,
          name: "sleep 60 && echo done",
          startedAt: expect.any(Number),
          status: "running",
        },
      ],
    });
    builds[0]!.update({ description: "compiling 3/10" });
    await until(() => managed.pending!().tasks[0]?.detail === "compiling 3/10");
    await until(
      async () => (await rowOf(dataDir, id)).background !== undefined,
    );
    expect((await rowOf(dataDir, id)).background).toEqual([
      {
        id: builds[0]!.taskId,
        name: "sleep 60 && echo done",
        startedAt: expect.any(Number),
        status: "running",
      },
    ]);

    // Nothing lets it go while the build runs: not a close, not the idle sweep.
    expect(await w.host.server.sessions.close(id)).toBe(false);
    expect(managedOf(w, id)).toBe(managed);
    expect(
      await w.host.server.sessions.sweepRuntimes(Date.now() + 86_400_000),
    ).toEqual([]);
    expect(sessions.at(-1)!.status().value.kind).not.toBe("closed");

    // The build ends: the session is pending on nothing, and its row says so.
    builds[0]!.end("completed", { summary: "done" });
    await until(() => managed.pending!().background === 0);
    await until(
      async () => (await rowOf(dataDir, id)).background === undefined,
    );
  });
});

describe("a mentioned agent whose runtime works on in the background", () => {
  it("answers, waits for the runtime's own turn, and answers again from it", async () => {
    const inputs: string[] = [];
    const sessions: Session[] = [];
    const builds: ScriptedTask[] = [];
    const scripted = scriptedRuntime({
      id: "claude",
      turn: async (turn) => {
        inputs.push(turn.input);
        if (turn.input === NOTIFICATION) {
          turn.say("The build says: use the border variable.");
          return;
        }
        builds.push(
          turn.task({
            taskType: "shell",
            description: "bun run build",
            background: true,
          }),
        );
        turn.say("Checking with a build in the background.");
      },
    });
    const runtime: Runtime = {
      ...scripted,
      session: async (installation, options, context) => {
        const session = await scripted.session(installation, options, context);
        sessions.push(session);
        return session;
      },
    };
    const w = await world({
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([runtime]),
      }),
    });
    const ada = await w.agent("Ada", { runtime: "claude" });
    const bea = await w.agent("Bea", { runtime: "claude" });
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bea.id]);
    await w.watch(group.id);
    // In the backlog, the executor does not run: only the mentioned agent does.
    const task = w.host.product.board.create(
      {
        title: "Dark mode",
        description: "Do dark mode",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await w.client.call("tasks", "comment", {
      taskId: task.id,
      body: "@Bea how should dark mode look?",
      mentions: [bea.id],
    });
    const answers = () =>
      w.host.product.board
        .activity(task.id)
        .filter(
          (entry) => entry.kind === "comment" && entry.actor.agentId === bea.id,
        )
        .map((entry) => entry.body);

    // Its first answer is in the thread, and the run waits on the build.
    await until(() => builds.length === 1 && answers().length === 1);
    await until(() => sessions.at(-1)?.status().value.kind === "idle");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(runOf(w, task.id).status).toBe("running");
    expect(answers()).toEqual(["Checking with a build in the background."]);

    builds[0]!.end("completed", { summary: "done" });
    await sessions.at(-1)!.queue(NOTIFICATION);
    await until(() => runOf(w, task.id).status === "completed");
    expect(answers()).toEqual([
      "Checking with a build in the background.",
      "The build says: use the border variable.",
    ]);
    expect(w.host.product.board.detail(task.id)!.status).toBe("backlog");
  });
});

describe("a host that stops while a run waits on background work", () => {
  it("ends the run as completed, and the next prompt tells the agent the work was lost", async () => {
    const dataDir = await tempDir();
    const first = await onClaude(true, dataDir);
    await until(() => first.inputs.length === 1 && first.builds.length === 1);
    await until(() => first.sessions.at(-1)?.status().value.kind === "idle");
    const id = sessionOf(first.w, first.task.id);
    await until(
      async () => (await rowOf(dataDir, id)).background !== undefined,
    );
    // The run has gone on to wait on the build.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(runOf(first.w, first.task.id).status).toBe("running");
    await first.w.host.close();
    const db = new Database(databasePath(dataDir));
    expect(
      db
        .query<{ status: string; error: string | null }, [string]>(
          "SELECT status, error FROM task_run WHERE task_id = ?",
        )
        .get(first.task.id),
    ).toEqual({ status: "completed", error: null });
    expect(
      db
        .query<{ kind: string; body: string | null }, [string]>(
          "SELECT kind, body FROM task_activity WHERE task_id = ? AND kind LIKE 'run_%' ORDER BY rowid",
        )
        .all(first.task.id)
        .at(-1),
    ).toEqual({
      kind: "run_completed",
      body: expect.stringContaining(
        "The server restarted while this run waited on work running in the background.",
      ),
    });
    db.close();

    // A new host on the same data: the user comments, and the agent is told of the lost work.
    const inputs: string[] = [];
    const again = scriptedRuntime({
      id: "claude",
      turn: async (turn) => {
        inputs.push(turn.input);
        turn.say("Rerunning the build.");
        await turn.tool("mcp__eta__finish_task", "{}", async () =>
          callHostTool(turn, "finish_task", { summary: "Rebuilt." }),
        );
      },
    });
    const w = await world({
      dataDir,
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([again]),
      }),
    } as never);
    // The row still says what ran when the host went: opening the session finds it lost.
    expect((await rowOf(dataDir, id)).background).toEqual([
      expect.objectContaining({ name: "sleep 60 && echo done" }),
    ]);
    await w.client.call("tasks", "comment", {
      taskId: first.task.id,
      body: "Where is the build?",
    });
    await until(() => inputs.length === 1);
    expect(inputs[0]).toContain(
      "The host restarted while you had work running in the background, and that work was lost with the restart",
    );
    expect(inputs[0]).toContain("- sleep 60 && echo done");
    expect(inputs[0]).toContain(
      "If you still need what it was doing, run it again.",
    );
    expect(inputs[0]).toContain("Where is the build?");
    // Told once: the row forgets it.
    await until(async () => {
      const row = await rowOf(dataDir, id);
      return row.background === undefined && row.backgroundLost === undefined;
    });
  });
});

describe("a group member whose runtime works on in the background", () => {
  it("counts as free: the next message is answered, not held", async () => {
    const inputs: string[] = [];
    const builds: ScriptedTask[] = [];
    const scripted = scriptedRuntime({
      id: "claude",
      turn: async (turn) => {
        inputs.push(turn.input);
        if (builds.length === 0)
          builds.push(
            turn.task({
              taskType: "shell",
              description: "bun run build",
              background: true,
            }),
          );
        turn.say(`answer ${inputs.length}`);
      },
    });
    const w = await world({
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([scripted]),
      }),
    });
    const ada = await w.agent("Ada", { runtime: "claude" });
    const project = await w.project();
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);
    const first = await w.send(group.id, "@Ada start the build");
    expect((await w.settled(group.id, first.replies[0]!.id)).status).toBe(
      "done",
    );
    await until(() => builds.length === 1);
    const session = w.host.server.sessions
      .openSessions()
      .find((entry) => entry.meta.agentId === ada.id)!;
    expect(session.pending!().background).toBe(1);

    const second = await w.send(group.id, "@Ada and the docs?");
    expect(w.held(group.id)).toEqual([]);
    expect((await w.settled(group.id, second.replies[0]!.id)).status).toBe(
      "done",
    );
    expect(inputs.at(-1)).toContain("and the docs?");
    expect(session.pending!().background).toBe(1);
    builds[0]!.end("completed", { summary: "done" });
  });
});
