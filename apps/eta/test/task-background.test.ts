/**
 * A task run whose runtime keeps working in the background after its turn ends. Claude Code moves
 * a long build to the background and stops; when the build ends it opens a turn of its own on the
 * notification. The run waits for that turn instead of nudging or failing, and takes it as its own.
 *
 * oar's scripted runtime stands in for Claude Code: a turn starts a background task through its
 * task reports, and a queued input on the idle session is the turn the runtime opens by itself.
 */
import type { Runtime, Session } from "@botiverse/oar";
import type { ScriptedTask, ScriptedTurn } from "@botiverse/oar/testing";
import type { World } from "./support/world";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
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
async function onClaude(backgrounds: boolean) {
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
      "SELECT status, error FROM task_run WHERE task_id = ?",
    )
    .get(taskId)!;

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
  });
});
