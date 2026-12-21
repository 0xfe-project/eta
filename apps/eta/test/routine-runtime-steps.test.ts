/**
 * PR 2/6 comprehensive test suite for 3-mode routine runtime step primitives,
 * Gate 2 real AST, Gate 1 opt-in TLA+, causal-chain cycle guard, TriggerProvider.validate(),
 * mid-run cancellation, live wire streaming, and prompt-mode Spine synthesis.
 */
import type {
  RoutineArgs,
  RoutineSummary,
  RunView,
  ScriptVerificationReport,
} from "@eta/client-contracts";
import type { HostOptions } from "../src/host";
import { describe, expect, it } from "vitest";
import { auditRoutineScript } from "../src/routines/script-ast";
import { verifyRoutineTla } from "../src/routines/script-tla";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, gate, HANG, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const DAILY = { kind: "daily", time: "09:00" } as const;

async function setupWorld(
  respond: Parameters<typeof scriptedModels>[0] = () => say("ok"),
  options: Partial<HostOptions> = {},
) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({
    models,
    tasks: { runs: false },
    routines: { timer: false, coalesceMs: 10, ...options.routines },
    ...options,
  });
  w.host.product.captainSupervisor.stop();
  w.client.subscribe("routines");

  const act = async <A extends keyof RoutineArgs, R = unknown>(
    action: A,
    args: RoutineArgs[A],
  ): Promise<R> => (await w.client.call("routines", action, args)) as R;

  const watch = async (id: string) => {
    w.client.subscribe(`routines.${id}`);
    await until(() => w.client.section(`routines.${id}`, "info") !== undefined);
  };

  const runsOf = (id: string): RunView[] =>
    w.client.section<RunView[]>(`routines.${id}`, "runs") ?? [];

  const ended = async (id: string, runId: string): Promise<RunView> => {
    await until(() => {
      const r = runsOf(id).find((x) => x.id === runId);
      return r !== undefined && r.status !== "running";
    });
    return runsOf(id).find((x) => x.id === runId)!;
  };

  return { w, requests, act, watch, runsOf, ended };
}

describe("3-mode routine runtime steps, gates 1-3, cancellation & live streaming", () => {
  it("mode 1 (Pure Code, 0 tok): supports routine.step(setTitle, log, idempotencyKey) and implicit single-step fallback", async () => {
    const t = await setupWorld();
    const project = await t.w.project();
    const worker = await t.w.agent("Coder");
    const group = await t.w.group(project.id, [worker.id], "pure-code");
    const task = t.w.host.product.board.create(
      {
        title: "Check migration freeze",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
      },
      { kind: "agent", agentId: worker.id },
    );

    const script = `
import { routine } from "eta:routine";

export async function run() {
  const found = await routine.step("Scan board", async (step) => {
    const tasks = await routine.tasks.list();
    step.setTitle("Scan board (" + tasks.length + ")");
    step.log("$ scan --count " + tasks.length);
    return { count: tasks.length };
  });

  await routine.step("Comment once", { idempotencyKey: "comment-${task.id}-v1" }, async () => {
    await routine.tasks.comment(${task.number}, "First idempotent comment", { wake: false });
    return "commented";
  });

  await routine.step("Comment duplicate", { idempotencyKey: "comment-${task.id}-v1" }, async () => {
    await routine.tasks.comment(${task.number}, "Should never execute", { wake: false });
    return "duplicate";
  });

  return routine.report("Pure Code OK", "Found " + found.count);
}
`;

    // Gate 3 dry-run must NOT consume the idempotencyKey or mutate the board.
    const verify = await t.act<"verifyScript", ScriptVerificationReport>(
      "verifyScript",
      {
        name: "Pure Code Routine",
        execution: { mode: "script", script, writes: ["tasks.comment"] },
      },
    );
    expect(verify.ok).toBe(true);
    expect(verify.tla.skipped).toBe(true);
    expect(verify.dryRun?.summary.steps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "skipped",
    ]);
    expect(verify.dryRun?.summary.steps[0]?.title).toBe("Scan board (1)");
    expect(verify.dryRun?.summary.steps[0]?.commands).toEqual(
      expect.arrayContaining(["$ tasks.list", "$ scan --count 1"]),
    );
    expect(
      t.w.host.product.board
        .activity(task.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(0);

    // Save WITHOUT tlaSpec / workflowGraph (opt-in Gate 1!).
    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "Pure Code Routine",
        brief: "Pure code with idempotency.",
        schedule: DAILY,
        timezone: "UTC",
        execution: { mode: "script", script, writes: ["tasks.comment"] },
      },
    );
    await t.watch(routine.id);

    // Run 1 executes "Comment once" and skips "Comment duplicate".
    const { run: run1 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const done1 = await t.ended(routine.id, run1.id);
    expect(done1.status).toBe("sent");
    expect(done1.tokenCount ?? 0).toBe(0);
    expect(done1.steps.map((s) => s.status)).toEqual([
      "completed",
      "completed",
      "skipped",
    ]);
    expect(done1.steps[0]?.title).toBe("Scan board (1)");
    expect(done1.steps[1]?.preview).toBe("commented");
    expect(done1.steps[2]?.skipReason).toMatch(/Idempotent skip/);
    expect(
      t.w.host.product.board
        .activity(task.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(1);
    expect(t.requests).toHaveLength(0);

    // Run 2 skips BOTH idempotent steps across runs.
    const { run: run2 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const done2 = await t.ended(routine.id, run2.id);
    expect(done2.steps.map((s) => s.status)).toEqual([
      "completed",
      "skipped",
      "skipped",
    ]);
    expect(
      t.w.host.product.board
        .activity(task.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(1);

    // Implicit single-step fallback when run(ctx) calls neither routine.step() nor ai.*.
    const { routine: fallback } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Fallback Routine",
      brief: "No explicit steps.",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
export async function run() {
  const list = await routine.tasks.list();
  return routine.report("Summary", "Total tasks: " + list.length);
}
`,
      },
    });
    await t.watch(fallback.id);
    const { run: fbRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: fallback.id });
    const fbDone = await t.ended(fallback.id, fbRun.id);
    expect(fbDone.status).toBe("sent");
    expect(fbDone.steps).toHaveLength(1);
    expect(fbDone.steps[0]).toMatchObject({
      kind: "code",
      title: "Fallback Routine",
      status: "completed",
      preview: "Total tasks: 1",
      tokenCount: 0,
    });
    expect(fbDone.steps[0]?.commands).toEqual(["$ tasks.list"]);
  });

  it("mode 2 (Code Guard -> Agent): handles check(ctx) reason, routine.skip(), and when:false deterministic .skipped steps", async () => {
    const t = await setupWorld((req) => {
      if (req.last.includes("Diagnose alert")) {
        return say("Diagnosis: flaky test confirmed.");
      }
      return say("ok");
    });
    await t.w.agent("Maine");

    // 1. Two-phase check(ctx) returning { trigger: false, reason } -> 0 tok, Gate step, no ghost steps.
    const { routine: checkGuard } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Check Guard Miss",
      brief: "Short-circuit in check().",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function check() {
  return { trigger: false, reason: "All CI checks green" };
}
export async function run() {
  await ai.agent("Maine", { prompt: "Diagnose alert" });
  return routine.noNews();
}
`,
      },
    });
    await t.watch(checkGuard.id);
    const { run: r1 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: checkGuard.id });
    const d1 = await t.ended(checkGuard.id, r1.id);
    expect(d1.status).toBe("no_news");
    expect(d1.gateReason).toBe("All CI checks green");
    expect(d1.steps).toHaveLength(1);
    expect(d1.steps[0]).toMatchObject({
      kind: "gate",
      title: "Pre-check guard",
      status: "completed",
      skipReason: "All CI checks green",
      tokenCount: 0,
    });
    expect(t.requests).toHaveLength(0);

    // 2. Mid-run routine.skip(reason) settles cleanly as no_news with gateReason.
    const { routine: skipMidRun } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Mid-Run Skip",
      brief: "Calls routine.skip().",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
export async function run() {
  await routine.step("Inspect queue", () => {
    routine.skip("Queue empty");
  });
  return routine.report("Unreachable", "should not run");
}
`,
      },
    });
    await t.watch(skipMidRun.id);
    const { run: r2 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: skipMidRun.id });
    const d2 = await t.ended(skipMidRun.id, r2.id);
    expect(d2.status).toBe("no_news");
    expect(d2.gateReason).toBe("Queue empty");
    expect(d2.steps).toHaveLength(1);
    expect(d2.steps[0]).toMatchObject({
      kind: "code",
      title: "Inspect queue",
      status: "skipped",
      skipReason: "Queue empty",
    });

    // 3. Single-phase when: false on routine.step and ai.agent records .skipped (0ms, 0 tok); when: true runs ai.agent.
    const { routine: whenGuard } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "When Guard",
      brief: "Deterministic skipped steps.",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  const triggerAi = (await routine.tasks.list()).length > 0;
  await routine.step("Optional follow-up", { when: triggerAi, skipReason: "No failing tasks" }, () => "ran");
  const out = await ai.agent("Maine", {
    title: "Maine · Diagnose",
    when: triggerAi,
    skipReason: "No failing tasks",
    prompt: "Diagnose alert",
  });
  return out
    ? routine.report("Diagnosed", out.text)
    : routine.noNews();
}
`,
      },
    });
    await t.watch(whenGuard.id);
    const { run: r3 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: whenGuard.id });
    const d3 = await t.ended(whenGuard.id, r3.id);
    expect(d3.status).toBe("no_news");
    expect(d3.gateReason).toBe("No failing tasks");
    expect(
      d3.steps.map((s) => ({
        kind: s.kind,
        status: s.status,
        durationMs: s.durationMs,
        tokenCount: s.tokenCount,
      })),
    ).toEqual([
      { kind: "code", status: "skipped", durationMs: 0, tokenCount: 0 },
      { kind: "agent", status: "skipped", durationMs: 0, tokenCount: 0 },
    ]);
    expect(t.requests).toHaveLength(0);

    // Hit path: add a task so when === true executes ai.agent.
    const project = await t.w.project();
    const worker = await t.w.agent("Worker");
    const group = await t.w.group(project.id, [worker.id], "hit-path");
    t.w.host.product.board.create(
      {
        title: "Failing check",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
      },
      { kind: "agent", agentId: worker.id },
    );
    const { run: r4 } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: whenGuard.id });
    const d4 = await t.ended(whenGuard.id, r4.id);
    expect(d4.status).toBe("sent");
    expect(d4.report).toBe("Diagnosis: flaky test confirmed.");
    expect(d4.steps[1]).toMatchObject({
      kind: "agent",
      title: "Maine · Diagnose",
      status: "completed",
    });
    expect(d4.steps[1]?.sessionId).toBeTruthy();
  });

  it("mode 3 (Hybrid Code <-> Agent): scopes ai.agent tools to execution.writes, enforces maxWrites, archives child session, and attributes usage", async () => {
    const observedTools: string[][] = [];
    let attemptCount = 0;
    const t = await setupWorld((req) => {
      observedTools.push(req.tools);
      if ((req.transcript[0] ?? "").includes("Read-only check")) {
        return say(JSON.stringify({ ok: true }));
      }
      if ((req.transcript[0] ?? "").includes("Close merged task")) {
        attemptCount += 1;
        if (attemptCount === 1) {
          return call("update_task", { task: "1", status: "done" });
        }
        if (attemptCount === 2) {
          return call("update_task", { task: "1", status: "in_review" });
        }
        return say(JSON.stringify({ closed: true }));
      }
      return say("done");
    });

    const project = await t.w.project();
    const worker = await t.w.agent("Worker");
    const group = await t.w.group(project.id, [worker.id], "hybrid");
    const task = t.w.host.product.board.create(
      {
        title: "Merged PR task",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
        status: "in_review",
      },
      { kind: "agent", agentId: worker.id },
    );

    // Part A: Without tasks.update in writes, update_task is NOT offered.
    const { routine: roRoutine } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Hybrid Read-Only Agent",
      brief: "Read-only agent boundary.",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  const res = await ai.agent("Captain", {
    title: "Captain · Read-only check",
    prompt: "Read-only check",
    schema: { ok: "boolean" },
  });
  return routine.report("RO", JSON.stringify(res.output));
}
`,
      },
    });
    await t.watch(roRoutine.id);
    const { run: roRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: roRoutine.id });
    const roDone = await t.ended(roRoutine.id, roRun.id);
    expect(roDone.status).toBe("sent");
    expect(observedTools[0]).toContain("list_tasks");
    expect(observedTools[0]).toContain("read_file");
    expect(observedTools[0]).not.toContain("update_task");
    expect(observedTools[0]).not.toContain("comment_task");
    expect(observedTools[0]).not.toContain("esmrun");

    const roSessionId = roDone.steps[0]!.sessionId!;
    const roSession = (await t.w.host.server.sessions.list()).find(
      (s) => s.id === roSessionId,
    );
    expect(roSession?.ok === true ? roSession.meta.archived : false).toBe(true);
    expect(
      roSession?.ok === true ? roSession.meta.conversationId : undefined,
    ).toBe(`routine:${roRun.id}:step:0`);

    // Part B: With writes: ["tasks.update"] and maxWrites: 1, first update succeeds, second hits write budget!
    observedTools.length = 0;
    const { routine: rwRoutine } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Hybrid Scoped Write Agent",
      brief: "Interleaved code and agent.",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        writes: ["tasks.update"],
        budgets: { maxWrites: 1 },
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  const list = await routine.step("Load tasks", () => routine.tasks.list({ status: "in_review" }));
  const agentOut = await ai.agent("Captain", {
    title: "Captain · Close merged task",
    prompt: "Close merged task",
    input: { taskId: list[0].id },
    schema: { closed: "boolean" },
  });
  await routine.step("Verify outcome", () => ({ closed: agentOut.output.closed }));
  return routine.report("Hybrid OK", "closed=" + agentOut.output.closed);
}
`,
      },
    });
    await t.watch(rwRoutine.id);
    const { run: rwRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: rwRoutine.id });
    const rwDone = await t.ended(rwRoutine.id, rwRun.id);
    expect(rwDone.status).toBe("sent");
    expect(rwDone.steps.map((s) => s.kind)).toEqual(["code", "agent", "code"]);
    expect(observedTools[0]).toContain("update_task");
    expect(observedTools[0]).not.toContain("comment_task");
    expect(
      rwDone.steps[1]?.commands.some((line) =>
        line.startsWith("$ update_task"),
      ),
    ).toBe(true);
    // Task #1 ended up "done" (the 2nd update_task was blocked by maxWrites = 1).
    expect(t.w.host.product.board.detail(task.id)?.status).toBe("done");
    // Child session archived and attributed in usage table to routineId.
    const rwSessionId = rwDone.steps[1]!.sessionId!;
    const rwSession = (await t.w.host.server.sessions.list()).find(
      (s) => s.id === rwSessionId,
    );
    expect(rwSession?.ok === true ? rwSession.meta.archived : false).toBe(true);
    const usageRows = t.w.host.db
      .query<{ routine_id: string | null }, [string]>(
        "SELECT routine_id FROM usage WHERE session_id = ?",
      )
      .all(rwSessionId);
    expect(usageRows.length).toBeGreaterThan(0);
    expect(usageRows.every((r) => r.routine_id === rwRoutine.id)).toBe(true);
  });

  it("gate 2 real AST catches missing_run_export, forbidden eta import, undeclared_write line:col, check_side_effect, dynamic access, AI calls, and loops", async () => {
    // Missing run export
    const missingRun = auditRoutineScript({
      mode: "script",
      script: `import { routine } from "eta:routine"; export function check() { return { trigger: false }; }`,
    });
    expect(missingRun.ok).toBe(false);
    expect(missingRun.hasCheck).toBe(true);
    expect(missingRun.hasRun).toBe(false);
    expect(missingRun.issues.some((i) => i.code === "missing_run_export")).toBe(
      true,
    );

    // Forbidden `eta` import
    const badEtaImport = auditRoutineScript({
      mode: "script",
      script: `import { eta } from "eta:routine"; export function run() { return eta; }`,
    });
    expect(badEtaImport.ok).toBe(false);
    expect(
      badEtaImport.issues.some((i) => i.code === "forbidden_import_name"),
    ).toBe(true);

    // Undeclared write with exact line & column
    const undeclared = auditRoutineScript({
      mode: "script",
      script: [
        'import { routine } from "eta:routine";',
        "export async function run() {",
        '  await routine.tasks.comment("1", "hi");',
        "  return routine.noNews();",
        "}",
      ].join("\n"),
    });
    expect(undeclared.ok).toBe(false);
    expect(undeclared.detectedWrites).toEqual([
      { permission: "tasks.comment", line: 3, column: 23 },
    ]);
    expect(
      undeclared.issues.some(
        (i) => i.code === "undeclared_write" && i.line === 3,
      ),
    ).toBe(true);

    // check() side effect + dynamic capability access + loops + AI call counts
    const complex = auditRoutineScript({
      mode: "script",
      writes: ["tasks.update"],
      script: [
        'import { routine } from "eta:routine";',
        'import { ai } from "eta:ai";',
        "export async function check({ payload } = {}) {",
        '  await routine.tasks.update("1", { status: "done" });',
        "  return { trigger: true };",
        "}",
        "export async function run() {",
        "  let i = 0;",
        "  do { i += 1; } while (i < 2);",
        "  for (const x of [1]) { await ai.ask('q'); }",
        "  await ai.agent('Captain', { prompt: 'x' });",
        "  const k = 'tasks';",
        "  routine[k];",
        "  return routine.noNews();",
        "}",
      ].join("\n"),
    });
    expect(complex.ok).toBe(false);
    expect(complex.hasCheck).toBe(true);
    expect(complex.hasRun).toBe(true);
    expect(complex.detectedAiCalls).toBe(2);
    expect(complex.detectedLoops).toBe(2);
    expect(complex.issues.some((i) => i.code === "check_side_effect")).toBe(
      true,
    );
    expect(
      complex.issues.some((i) => i.code === "dynamic_capability_access"),
    ).toBe(true);

    // Opt-in Gate 1 returns skipped when no spec supplied
    const skipped = await verifyRoutineTla({
      budgets: { maxAiCalls: 5, maxWrites: 5, maxDurationMs: 60_000 },
    });
    expect(skipped).toMatchObject({
      ok: true,
      skipped: true,
      engine: "skipped",
    });

    // Computed string-literal write detection: routine.tasks["comment"]
    const bracketWrite = auditRoutineScript({
      mode: "script",
      script: [
        'import { routine } from "eta:routine";',
        "export async function run() {",
        '  await routine.tasks["comment"]("1", "hi");',
        "  return routine.noNews();",
        "}",
      ].join("\n"),
    });
    expect(bracketWrite.ok).toBe(false);
    expect(bracketWrite.detectedWrites).toEqual([
      { permission: "tasks.comment", line: 3, column: 23 },
    ]);
    expect(bracketWrite.issues.some((i) => i.code === "undeclared_write")).toBe(
      true,
    );

    // AST whitelist / escape hatches via acorn ESTree walker
    const escapes = auditRoutineScript({
      mode: "script",
      script: [
        'import { routine } from "eta:routine";',
        "export async function run(x) {",
        '  eval("1");',
        '  new Function("return 1")();',
        "  process.exit(1);",
        "  await import(x);",
        "  return routine.noNews();",
        "}",
      ].join("\n"),
    });
    expect(escapes.ok).toBe(false);
    expect(
      escapes.issues.filter((i) => i.code === "forbidden_escape").length,
    ).toBe(4);

    // Extracted RoutineWorkflowGraph: idempotent looped steps pass opt-in Gate 1 TLA+
    const idempotentAst = auditRoutineScript({
      mode: "script",
      writes: ["tasks.comment"],
      script: [
        'import { routine } from "eta:routine";',
        'import { ai } from "eta:ai";',
        "export async function run() {",
        '  const items = await routine.step("Load", () => routine.tasks.list());',
        "  for (const item of items) {",
        '    await ai.agent("Captain", { title: "Triage", prompt: "Inspect" });',
        '    await routine.step("Comment", { idempotencyKey: "c:" + item.id }, async () => {',
        '      await routine.tasks.comment(item.id, "done");',
        "    });",
        "  }",
        '  return routine.report("Done", "ok");',
        "}",
      ].join("\n"),
    });
    expect(idempotentAst.ok).toBe(true);
    expect(idempotentAst.workflowGraph).toBeDefined();
    const idempotentTla = await verifyRoutineTla({
      requiresTla: true,
      workflowGraph: idempotentAst.workflowGraph,
      budgets: idempotentAst.budgets,
    });
    expect(idempotentTla.ok).toBe(true);
    expect(idempotentTla.distinctStates).toBeGreaterThan(1);

    // Omitting idempotencyKey on a writing step fails IdempotentWrites when checked via TLA+
    const nonIdempotentAst = auditRoutineScript({
      mode: "script",
      writes: ["tasks.comment"],
      script: [
        'import { routine } from "eta:routine";',
        "export async function run() {",
        '  await routine.step("Comment", async () => {',
        '    await routine.tasks.comment("1", "dup");',
        "  });",
        '  return routine.report("Done", "ok");',
        "}",
      ].join("\n"),
    });
    expect(nonIdempotentAst.ok).toBe(true);
    expect(nonIdempotentAst.workflowGraph).toBeDefined();
    const nonIdempotentTla = await verifyRoutineTla({
      requiresTla: true,
      workflowGraph: nonIdempotentAst.workflowGraph,
      budgets: nonIdempotentAst.budgets,
    });
    expect(nonIdempotentTla.ok).toBe(false);
    expect(nonIdempotentTla.violatedProperty).toBe("IdempotentWrites");
  });

  it("engine causal-chain cycle guard suppresses direct A->A, indirect A->B->A, and depth>=3 A->B->C->D loops", async () => {
    const t = await setupWorld();
    const project = await t.w.project();
    const worker = await t.w.agent("Worker");
    const group = await t.w.group(project.id, [worker.id], "cycles");
    const task = t.w.host.product.board.create(
      {
        title: "Cycle target",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
        status: "todo",
      },
      { kind: "agent", agentId: worker.id },
    );

    const makeCycleRoutine = async (name: string, from: string, to: string) => {
      const { routine } = await t.act<"create", { routine: RoutineSummary }>(
        "create",
        {
          name,
          brief: `Move ${from} -> ${to}`,
          schedule: null,
          trigger: {
            provider: "eta-events",
            source: "tasks",
            trigger: "task.status.changed",
            config: { to: [from] },
          },
          timezone: "UTC",
          execution: {
            mode: "script",
            writes: ["tasks.update"],
            script: `
import { routine } from "eta:routine";
export async function run({ triggerEvents }) {
  const ev = triggerEvents?.events?.[0];
  if (!ev?.payload?.taskId) return routine.noNews("No trigger event");
  await routine.tasks.update(ev.payload.taskId, { status: ${JSON.stringify(to)} });
  return routine.report(${JSON.stringify(name)}, "moved to ${to}");
}
`,
          },
        },
      );
      await t.watch(routine.id);
      return routine;
    };

    // Indirect cycle + depth chain: todo -> in_progress (A -> B) -> in_review (B -> C) -> blocked (C -> D) -> todo (D -> A)
    const rA = await makeCycleRoutine("Cycle A", "in_progress", "in_review");
    const rB = await makeCycleRoutine("Cycle B", "in_review", "blocked");
    const rC = await makeCycleRoutine("Cycle C", "blocked", "backlog");
    const rD = await makeCycleRoutine("Cycle D", "backlog", "in_progress");

    t.w.host.product.board.update(
      task.id,
      { status: "in_progress" },
      { kind: "user", agentId: null },
    );

    await until(() =>
      [rA, rB, rC].every((r) =>
        t.runsOf(r.id).some((x) => x.status === "sent"),
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(t.runsOf(rA.id)).toHaveLength(1);
    expect(t.runsOf(rB.id)).toHaveLength(1);
    expect(t.runsOf(rC.id)).toHaveLength(1);
    // D is at causal depth 3 (A -> B -> C), so MAX_ROUTINE_CAUSAL_DEPTH = 3 suppresses D!
    expect(t.runsOf(rD.id)).toHaveLength(0);
  });

  it("triggerProvider.validate() rejects invalid webhook, rss, web-monitor, and file-watch configs pre-save", async () => {
    const fakeHome = await tempDir("eta-trigger-validate-");
    const t = await setupWorld(() => say("ok"), {
      fileWatch: { home: fakeHome },
    });

    const cases: RoutineArgs["create"][] = [
      {
        name: "Bad Webhook",
        brief: "Invalid authMode.",
        schedule: null,
        trigger: {
          provider: "webhook",
          source: "http",
          trigger: "WEBHOOK_RECEIVED",
          config: { authMode: "bogus" },
        },
        timezone: "UTC",
      },
      {
        name: "Bad RSS",
        brief: "Invalid URL.",
        schedule: null,
        trigger: {
          provider: "rss",
          source: "feed",
          trigger: "RSS_NEW_ITEM",
          config: { url: "ftp://invalid.example.com/feed.xml" },
        },
        timezone: "UTC",
      },
      {
        name: "Bad Web Monitor",
        brief: "Both selector and jsonPath.",
        schedule: null,
        trigger: {
          provider: "web-monitor",
          source: "http",
          trigger: "WEB_CONTENT_CHANGED",
          config: {
            url: "https://example.com/page",
            selector: ".main",
            jsonPath: "$.a",
          },
        },
        timezone: "UTC",
      },
      {
        name: "Bad File Watch",
        brief: "Relative path.",
        schedule: null,
        trigger: {
          provider: "file-watch",
          source: "fs",
          trigger: "FILE_CHANGED",
          config: { path: "relative/dir" },
        },
        timezone: "UTC",
      },
    ];

    for (const input of cases) {
      await expect(t.act("create", input)).rejects.toThrow();
    }
    expect(t.w.host.product.routines.store.list()).toHaveLength(0);

    // verifyScript also validates trigger configs pre-save via TriggerProvider.validate().
    const noopScript = `
import { routine } from "eta:routine";
export async function run() {
  return routine.noNews();
}
`;
    await expect(
      t.act("verifyScript", {
        name: "Invalid Trigger Probe",
        trigger: {
          provider: "rss",
          source: "feed",
          trigger: "RSS_NEW_ITEM",
          config: { url: "ftp://invalid.example.com/feed.xml" },
        },
        execution: { mode: "script", script: noopScript },
      }),
    ).rejects.toThrow();
    await expect(
      t.act("verifyScript", {
        name: "Invalid File Watch Probe",
        trigger: {
          provider: "file-watch",
          source: "fs",
          trigger: "FILE_CHANGED",
          config: { path: "relative/dir" },
        },
        execution: { mode: "script", script: noopScript },
      }),
    ).rejects.toThrow();
    const validVerify = await t.act<"verifyScript", ScriptVerificationReport>(
      "verifyScript",
      {
        name: "Valid Trigger Probe",
        trigger: {
          provider: "rss",
          source: "feed",
          trigger: "RSS_NEW_ITEM",
          config: { url: "https://example.com/feed.xml" },
        },
        execution: { mode: "script", script: noopScript },
      },
    );
    expect(validVerify.ok).toBe(true);
  });

  it("streams live step progress over wire and cancels an in-flight ai.agent run cleanly via routines.cancelRun", async () => {
    const agentStarted = gate();
    let hangNext = true;
    const t = await setupWorld((req) => {
      if (req.last.includes("Hold open")) {
        agentStarted.open();
        if (hangNext) return HANG;
        return say("Recovered after cancel");
      }
      return say("ok");
    });
    await t.w.agent("Scout");

    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "Cancellable Routine",
        brief: "Multi-step cancel test.",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  await routine.step("Prepare context", (step) => {
    step.log("$ prepare --fast");
    return { ready: true };
  });
  const res = await ai.agent("Scout", {
    title: "Scout · Hold open",
    prompt: "Hold open",
  });
  return routine.report("Done", res.text);
}
`,
        },
      },
    );
    await t.watch(routine.id);

    const { run } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    await agentStarted.opened;

    // Live wire streaming: step 0 completed, step 1 running with sessionId, list carries activeStepTitle.
    await until(() => {
      const active = t.runsOf(routine.id).find((r) => r.id === run.id);
      return (
        active?.status === "running" &&
        active.steps.length === 2 &&
        active.steps[0]?.status === "completed" &&
        active.steps[1]?.status === "running" &&
        active.steps[1]?.sessionId !== null
      );
    });
    await until(() =>
      (t.w.client.section<RoutineSummary[]>("routines", "list") ?? []).some(
        (r) =>
          r.id === routine.id &&
          r.runs.some(
            (item) =>
              item.id === run.id &&
              item.activeStepTitle === "Scout · Hold open",
          ),
      ),
    );

    const runningView = t.runsOf(routine.id).find((r) => r.id === run.id)!;
    const childSessionId = runningView.steps[1]!.sessionId!;

    const cancelled = await t.act<
      "cancelRun",
      { routine: RoutineSummary; cancelled: boolean }
    >("cancelRun", { routineId: routine.id, runId: run.id });
    expect(cancelled.cancelled).toBe(true);

    const failed = await t.ended(routine.id, run.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("Cancelled by user");
    expect(failed.steps[0]?.status).toBe("completed");
    expect(failed.steps[1]).toMatchObject({
      status: "failed",
      error: "Cancelled by user",
    });

    const childSession = (await t.w.host.server.sessions.list()).find(
      (s) => s.id === childSessionId,
    );
    expect(childSession?.ok === true ? childSession.meta.archived : false).toBe(
      true,
    );

    // Slot is freed and next run completes cleanly.
    hangNext = false;
    const { run: nextRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const nextDone = await t.ended(routine.id, nextRun.id);
    expect(nextDone.status).toBe("sent");
    expect(nextDone.report).toBe("Recovered after cancel");
  });

  it("prompt-mode Spine synthesis (Q5=A): records 1 agent step for live prompt runs and synthesizes historical session runs", async () => {
    const t = await setupWorld((req) => {
      if (
        req.lastRole === "user" &&
        (req.transcript[0] ?? "").includes("<routine-run>")
      ) {
        return call("report", { title: "Daily Digest", body: "All clear." });
      }
      return say("ok");
    });

    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "Morning Digest",
        brief: "Summarize status.",
        schedule: DAILY,
        timezone: "UTC",
      },
    );
    await t.watch(routine.id);

    const { run } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const done = await t.ended(routine.id, run.id);
    expect(done.status).toBe("sent");
    expect(done.sessionId).toBeTruthy();
    expect(done.steps).toHaveLength(1);
    expect(done.steps[0]).toMatchObject({
      kind: "agent",
      title: "Captain · Morning Digest",
      status: "completed",
      sessionId: done.sessionId,
    });

    // Historical prompt-mode run with sessionId and 0 step rows synthesizes 1 agent Spine row.
    const store = t.w.host.product.routines.store;
    const histWithSession = store.startRun(routine.id, "schedule")!;
    store.setRunSession(histWithSession.id, "hist-session-1");
    store.finishRun(histWithSession.id, {
      status: "sent",
      title: "Old",
      report: "Old report",
    });
    // Historical skipped run with null sessionId and 0 step rows omits Spine (steps: []).
    const histNoSession = store.skipRun(routine.id, "schedule", "Captain off");

    await t.act("seen", { routineId: routine.id });
    await until(() =>
      t.runsOf(routine.id).some((r) => r.id === histNoSession.id),
    );
    const views = t.runsOf(routine.id);
    const histView = views.find((r) => r.id === histWithSession.id)!;
    expect(histView.steps).toHaveLength(1);
    expect(histView.steps[0]).toMatchObject({
      id: `prompt-${histWithSession.id}`,
      kind: "agent",
      title: "Captain · Morning Digest",
      status: "completed",
      sessionId: "hist-session-1",
    });
    const skippedView = views.find((r) => r.id === histNoSession.id)!;
    expect(skippedView.steps).toEqual([]);
  });
});
