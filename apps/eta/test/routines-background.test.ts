/**
 * A routine run whose runtime keeps working in the background after its turn ends, as a task run's
 * does (`task-background.test.ts`): the run waits for the turn the runtime opens when that work
 * ends, at most an hour, instead of nudging; a restart during the wait ends it with a handoff
 * that tells the next run the work was lost.
 *
 * Captain, who runs routines, is on eta's own loop today, which runs nothing in the background, so
 * the session is a stand-in here: a handle whose `backgrounded` the test answers by hand.
 */
import type { RunOutcome } from "@eta/client-contracts";
import type { KernelTool } from "@eta/core";
import type { Database } from "bun:sqlite";
import type { Backgrounded, SessionHandle } from "../src/conversations/places";
import type { RoutineCaptain } from "../src/routines/runner";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { RoutineRunner } from "../src/routines/runner";
import { RoutineStore } from "../src/routines/store";
import { routineKey } from "../src/session-owner";
import { until } from "./support/client";
import { tempDir } from "./support/host";

type BackgroundWait = Parameters<NonNullable<SessionHandle["backgrounded"]>>[0];

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const completed = (text = ""): RunOutcome => ({
  status: "completed",
  text,
  thinking: "",
});

/**
 * A Captain whose session is a stand-in. Every turn ends at once, saying nothing; each turn leaves
 * work in the background while `backgrounds` says so, and `waits` holds the waits on it for the
 * test to answer.
 */
async function setup(options: { timeoutMs?: number } = {}) {
  const db = openDatabase(":memory:");
  open.push(db);
  applyMigrations(db, loadMigrations());
  const store = new RoutineStore(db);
  const prompts: string[] = [];
  const waits: {
    wait: BackgroundWait;
    answer: (result: Backgrounded) => void;
  }[] = [];
  const state = { backgrounds: true };
  const handle: SessionHandle = {
    id: "session-1",
    running: false,
    steer: async () => undefined,
    model: async () => undefined,
    modelInput: async () => undefined,
    lastSeq: async () => 0,
    run: async (prompt) => {
      prompts.push(prompt);
      return completed();
    },
    abort: () => undefined,
    stop: async () => undefined,
    backgrounded: async (wait) => {
      if (!state.backgrounds) return { kind: "none" };
      return await new Promise<Backgrounded>((resolve) => {
        if (wait.signal.aborted) {
          resolve({ kind: "called" });
          return;
        }
        wait.signal.addEventListener("abort", () =>
          resolve({ kind: "called" }),
        );
        waits.push({ wait, answer: resolve });
      });
    },
  };
  const captain: RoutineCaptain = {
    status: () => ({ captainOn: true }) as never,
    model: () => "fake:fake-model",
    is: () => true,
    open: async (input) => {
      input.created(handle.id);
      return handle;
    },
    reported: async () => undefined,
  };
  const runner = new RoutineRunner({
    store,
    captain,
    dataDir: await tempDir(),
    timeoutMs: options.timeoutMs,
    changed: () => undefined,
    warn: () => undefined,
  });
  runner.attach({
    setMeta: async () => undefined,
    close: async () => true,
  } as never);
  const routine = store.create({
    name: "Nightly build",
    brief: "Build the project and say how it went.",
    schedule: null,
    timezone: "UTC",
    enabled: true,
  });
  /** A tool of the run's session, as Captain would call it. */
  const tool = (runId: string, name: string): KernelTool => {
    const found = runner
      .sessionTools({
        meta: {
          id: handle.id,
          createdAt: 0,
          cwd: "/",
          conversationId: routineKey(runId),
          agentId: "captain",
        },
      })
      .find((entry) => entry.name === name);
    if (found === undefined) throw new Error(`no tool ${name}`);
    return found;
  };
  const report = async (runId: string) =>
    await tool(runId, "report").execute(
      { title: "Build", body: "It passed." },
      { turn: 0, toolCallId: "call-1" },
    );
  return { store, runner, routine, prompts, waits, state, report };
}

describe("a routine run whose runtime works on in the background", () => {
  it("waits for the runtime's own turn, which reports, and is never nudged", async () => {
    const t = await setup();
    const run = t.runner.start(t.routine.id, "user")!;
    await until(() => t.waits.length === 1);
    expect(t.waits[0]!.wait.limitMs).toBe(60 * 60_000);
    expect(t.store.run(run.id)!.status).toBe("running");

    // The build ends; the runtime opens its turn, which reports.
    t.waits[0]!.wait.following();
    await t.report(run.id);
    t.waits[0]!.answer({ kind: "turn", outcome: completed("Reported.") });
    await until(() => t.store.run(run.id)!.status !== "running");
    expect(t.store.run(run.id)).toMatchObject({ status: "sent" });
    expect(t.prompts).toHaveLength(1);
  });

  it("does not count the wait against the run's time", async () => {
    const t = await setup({ timeoutMs: 100 });
    const run = t.runner.start(t.routine.id, "user")!;
    await until(() => t.waits.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(t.store.run(run.id)!.status).toBe("running");
    t.waits[0]!.wait.following();
    await t.report(run.id);
    t.waits[0]!.answer({ kind: "turn", outcome: completed() });
    await until(() => t.store.run(run.id)!.status !== "running");
    expect(t.store.run(run.id)).toMatchObject({ status: "sent" });
  });

  it("is nudged with a word about the work when it ended with no turn", async () => {
    const t = await setup();
    const run = t.runner.start(t.routine.id, "user")!;
    await until(() => t.waits.length === 1);
    t.state.backgrounds = false;
    t.waits[0]!.answer({ kind: "quiet" });
    await until(() => t.store.run(run.id)!.status !== "running");
    expect(t.prompts).toHaveLength(2);
    expect(t.prompts[1]).toContain(
      "The work you left running in the background has not brought you back",
    );
    expect(t.store.run(run.id)).toMatchObject({
      status: "failed",
      error: "The run ended without calling report or no_news.",
    });
  });

  it("a restart during the wait ends it, and the next run's handoff says the work was lost", async () => {
    const t = await setup();
    const run = t.runner.start(t.routine.id, "user")!;
    await until(() => t.waits.length === 1);
    await t.runner.detach();
    expect(t.store.run(run.id)).toMatchObject({
      status: "failed",
      error:
        "The server restarted while this run waited on work running in the background; that work was lost.",
    });
    expect(t.store.handoff(t.routine.id)?.text).toContain(
      "so that work was lost before it finished. Run it again if it is still needed.",
    );
  });

  it("a run with nothing in the background is nudged at once, as before", async () => {
    const t = await setup();
    t.state.backgrounds = false;
    const run = t.runner.start(t.routine.id, "user")!;
    await until(() => t.store.run(run.id)!.status !== "running");
    expect(t.waits).toHaveLength(0);
    expect(t.prompts).toHaveLength(2);
    expect(t.prompts[1]).not.toContain("background");
  });
});
