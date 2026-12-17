/**
 * Code-First Routine script mode (`execution.mode = "script"`), `eta:routine` + `eta:ai`
 * capabilities inside `@eta/harness` `Realm`, hard per-run budgets, and the 3-gate Pre-Creation
 * Verification Gate (Gate 1: TLA+/TLC, Gate 2: AST/import/budget audit, Gate 3: read-only dry-run).
 */
import type {
  CaptainOperationView,
  CaptainRoutineProposal,
  RoutineArgs,
  RoutineSections,
  RoutineSummary,
  RoutineWorkflowGraph,
  RunView,
  ScriptVerificationReport,
} from "@eta/client-contracts";
import type { HostOptions } from "../src/host";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { captainProposalOf } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { auditRoutineScript } from "../src/routines/script-ast";
import {
  compileWorkflowGraphToTla,
  runBuiltinTlaChecker,
  runExternalTlc,
  verifyRoutineTla,
} from "../src/routines/script-tla";
import { until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const DAILY = { kind: "daily", time: "09:00" } as const;

const VALID_COMMENT_GRAPH: RoutineWorkflowGraph = {
  initial: "scan",
  maxItems: 3,
  states: {
    scan: { next: ["decide", "no_news"] },
    decide: { aiCalls: 1, next: ["comment", "no_news"] },
    comment: {
      writes: 1,
      mutates: ["task:comment"],
      idempotent: true,
      next: ["done"],
    },
    done: { terminal: "done" },
    no_news: { terminal: "no_news" },
  },
};

const VALID_WORKFLOW_TLA = `---- MODULE ValidRoutine ----
EXTENDS Naturals, FiniteSets

CONSTANTS MaxAiCalls, MaxWrites

VARIABLES pc, aiCalls, writes, written, duplicateWrites, triggeredSelf, outcome

vars == <<pc, aiCalls, writes, written, duplicateWrites, triggeredSelf, outcome>>

Init ==
  /\\ pc = "scan"
  /\\ aiCalls = 0
  /\\ writes = 0
  /\\ written = FALSE
  /\\ duplicateWrites = 0
  /\\ triggeredSelf = FALSE
  /\\ outcome = "pending"

AskAi ==
  /\\ pc = "scan"
  /\\ aiCalls < MaxAiCalls
  /\\ pc' = "checked"
  /\\ aiCalls' = aiCalls + 1
  /\\ UNCHANGED <<writes, written, duplicateWrites, triggeredSelf, outcome>>

WriteOnce ==
  /\\ pc = "checked"
  /\\ writes < MaxWrites
  /\\ pc' = "done"
  /\\ outcome' = "done"
  /\\ IF written
     THEN UNCHANGED <<writes, written, duplicateWrites>>
     ELSE /\\ writes' = writes + 1
          /\\ written' = TRUE
          /\\ UNCHANGED duplicateWrites
  /\\ UNCHANGED <<aiCalls, triggeredSelf>>

Done ==
  /\\ pc = "done"
  /\\ UNCHANGED vars

Next == AskAi \\/ WriteOnce \\/ Done

Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)

BudgetUpperBounds == aiCalls <= MaxAiCalls /\\ writes <= MaxWrites
IdempotentWrites == duplicateWrites = 0
NoBlackHoleStates == pc = "done" => outcome = "done"
NoSelfTriggerCycle == ~triggeredSelf
BoundedTermination == <>(outcome = "done")
====
`;

async function setupWorld(
  respond: Parameters<typeof scriptedModels>[0] = () => say("{}"),
  options: Partial<HostOptions> = {},
) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({
    models,
    tasks: { runs: false },
    routines: { timer: false, ...options.routines },
    ...options,
  });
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

  const direct = (await w.host.product.captain.conversation()).conversationId;
  await w.watch(direct);

  return { w, requests, act, watch, runsOf, ended, direct };
}

describe("code-first routine script mode (eta:routine + eta:ai + 3-gate verification)", () => {
  it("(a) executes a scripted routine calling routine.tasks.list + ai.ask + routine.tasks.comment, preserves naming invariant, and skips 0-match ticks", async () => {
    const t = await setupWorld((req) => {
      if (req.last.includes("Classify stale PR task")) {
        expect(req.tools).toEqual([]);
        return say(
          JSON.stringify({
            action: "remind",
            reason: "PR has been idle in review for > 2 days.",
          }),
        );
      }
      return say("ok");
    });

    const project = await t.w.project();
    const agent = await t.w.agent("Worker");
    const group = await t.w.group(project.id, [agent.id], "eng");

    const prTask = t.w.host.product.board.create(
      {
        title: "Stale PR review",
        description: "Track https://github.com/0xfe-project/eta/pull/1544",
        conversationId: group.id,
        workspace: "local",
        assignee: agent.id,
        status: "in_review",
      },
      { kind: "agent", agentId: agent.id },
    );

    const script = `
import * as routineMod from "eta:routine";
import * as aiMod from "eta:ai";
import * as watchMod from "eta:watch";
import { routine } from "eta:routine";
import { ai } from "eta:ai";

export async function check() {
  if ("eta" in routineMod || "eta" in aiMod || "eta" in watchMod) {
    throw new Error("eta export must never exist");
  }
  if (typeof globalThis.eta !== "undefined") {
    throw new Error("global eta must not be exposed");
  }
  const tasks = await routine.tasks.list({ status: "in_review" });
  const matched = tasks.filter((item) => item.prUrls.length > 0);
  if (matched.length === 0) return { trigger: false };
  return { trigger: true, payload: { matched } };
}

export async function run({ payload }) {
  const commented = [];
  for (const task of payload.matched) {
    const verdict = await ai.ask("Classify stale PR task", {
      context: { id: task.number, title: task.title, prUrl: task.prUrl },
      schema: { action: ["remind", "ignore"], reason: "string" },
    });
    if (verdict.action === "remind") {
      await routine.tasks.comment(task.id, "Script check: " + verdict.reason, { wake: false });
      commented.push(task.number);
    }
  }
  return commented.length > 0
    ? routine.report("PR Triage", "Commented on #" + commented.join(", #"))
    : routine.noNews();
}
`;

    // Gate 3 dry-run during creation must NOT create any comments or runs.
    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "PR Triage Script",
        brief: "Code-first stale PR triage.",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script,
          writes: ["tasks.comment"],
          budgets: { maxAiCalls: 5, maxWrites: 10, maxDurationMs: 60_000 },
          workflowGraph: VALID_COMMENT_GRAPH,
        },
      },
    );

    expect(routine.execution?.mode).toBe("script");
    expect(
      t.w.host.product.board
        .activity(prTask.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(0);
    expect(t.requests).toHaveLength(0);

    await t.watch(routine.id);
    const { run } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const finished = await t.ended(routine.id, run.id);
    expect(finished).toMatchObject({
      status: "sent",
      title: "PR Triage",
      report: `Commented on #${prTask.number}`,
      sessionId: null,
    });

    // Single-turn LLM call with 0 tools and 1 persisted task comment.
    expect(t.requests).toHaveLength(1);
    expect(t.requests[0]!.tools).toEqual([]);
    const comments = t.w.host.product.board
      .activity(prTask.id)
      .filter((a) => a.kind === "comment");
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toBe(
      "Script check: PR has been idle in review for > 2 days.",
    );

    // Move task to done -> check(ctx) returns { trigger: false } -> 0 new AI calls, 0 new comments.
    t.w.host.product.board.update(
      prTask.id,
      { status: "done" },
      { kind: "user", agentId: null },
    );
    const { run: quietRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const quietFinished = await t.ended(routine.id, quietRun.id);
    expect(quietFinished.status).toBe("no_news");
    expect(t.requests).toHaveLength(1);
    expect(
      t.w.host.product.board
        .activity(prTask.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(1);

    // Verify detail info section exposes execution mode cleanly.
    const info = t.w.client.section<RoutineSections["info"]>(
      `routines.${routine.id}`,
      "info",
    );
    expect(info?.execution?.mode).toBe("script");
  });

  it("supports all eta:routine reads/writes, eta:ai.plan/delegate, SSRF-guarded http.get, and SQLite restart persistence", async () => {
    const dir = await tempDir("eta-script-restart-");
    const httpCalls: string[] = [];
    const t = await setupWorld(
      (req) => {
        if (req.last.includes("Create an actionable step-by-step plan")) {
          return say(
            JSON.stringify({
              steps: [
                {
                  id: "s1",
                  title: "Post group summary",
                  action: "post",
                  target: "group",
                },
              ],
            }),
          );
        }
        return say("ok");
      },
      {
        dataDir: dir,
        routines: {
          timer: false,
          script: {
            httpFetch: async (url) => {
              httpCalls.push(String(url));
              return new Response(JSON.stringify({ status: "healthy" }), {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            },
            githubProbe: async ({ repo, number }) => ({
              adapter: "github_pr",
              via: "api",
              ok: true,
              truncated: false,
              elapsedMs: 5,
              data: {
                repo,
                number,
                title: "Add script mode",
                state: "merged",
                draft: false,
                mergeable: true,
                mergeableState: "clean",
                headSha: "abc123",
                url: `https://github.com/${repo}/pull/${number}`,
                summary: {
                  total: 1,
                  pass: 1,
                  fail: 0,
                  pending: 0,
                  skipping: 0,
                  cancel: 0,
                },
                checks: [],
              },
            }),
          },
        },
      },
    );

    const project = await t.w.project();
    const worker = await t.w.agent("DelegateWorker");
    const group = await t.w.group(project.id, [worker.id], "ops");
    const task = t.w.host.product.board.create(
      {
        title: "Deploy check",
        description: "https://github.com/0xfe-project/eta/pull/42",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
      },
      { kind: "agent", agentId: worker.id },
    );

    const fullScript = `
import { routine } from "eta:routine";
import { ai } from "eta:ai";

export async function run() {
  const detail = await routine.tasks.get(${task.number});
  const pr = await routine.github.prStatus(detail.prUrl);
  const health = await routine.http.get("https://status.example.com/health");
  let ssrfBlocked = false;
  try {
    await routine.http.get("http://169.254.169.254/latest/meta-data/");
  } catch {
    ssrfBlocked = true;
  }
  const plan = await ai.plan("Summarize status", { context: { pr, health: health.status, ssrfBlocked } });
  await routine.tasks.update(detail.id, { status: "done" });
  await routine.conversations.post(${JSON.stringify(group.id)}, "Plan steps: " + plan.steps.length + " ssrfBlocked=" + ssrfBlocked);
  const art = await routine.artifacts.publish({
    title: "Script Audit",
    content: "<h1>" + pr.state + "</h1>",
  });
  const delegated = await ai.delegate("DelegateWorker", "Follow up on #" + detail.number, {
    conversationId: ${JSON.stringify(group.id)},
    title: "Follow up task",
    status: "backlog",
  });
  return routine.report("Ops Complete", "art=" + art.title + " del=#" + delegated.taskNumber + " ssrf=" + ssrfBlocked);
}
`;

    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "Full Capability Script",
        brief: "Exercise all eta:routine and eta:ai primitives.",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script: fullScript,
          writes: [
            "tasks.update",
            "conversations.post",
            "artifacts.publish",
            "ai.delegate",
          ],
          tlaSpec: { tla: VALID_WORKFLOW_TLA },
        },
      },
    );

    await t.watch(routine.id);
    const { run } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const finished = await t.ended(routine.id, run.id);
    expect(finished.status).toBe("sent");
    expect(finished.report).toContain("art=Script Audit");
    expect(finished.report).toContain("ssrf=true");
    // Called once during Gate 3 read-only dry-run on create, and once during the live run.
    expect(httpCalls).toEqual([
      "https://status.example.com/health",
      "https://status.example.com/health",
    ]);
    expect(t.w.host.product.board.detail(task.id)?.status).toBe("done");
    expect(
      t.w.host.product.board.list().some((x) => x.title === "Follow up task"),
    ).toBe(true);

    // Close and reopen on the same dataDir -> SQLite migration 0079 persisted execution_json.
    await t.w.client.close();
    await t.w.host.close();
    const reopened = await testHost({
      dataDir: dir,
      routines: { timer: false },
    });
    const persisted = reopened.product.routines.store.get(routine.id);
    expect(persisted?.execution?.mode).toBe("script");
    if (persisted?.execution?.mode === "script") {
      expect(persisted.execution.writes).toEqual([
        "tasks.update",
        "conversations.post",
        "artifacts.publish",
        "ai.delegate",
      ]);
    }
  });

  it("(b) enforces hard per-run budgets (maxAiCalls, maxWrites, maxDurationMs) and rejects out-of-range budgets", async () => {
    const t = await setupWorld((req) => {
      if (req.last.includes("Q")) return say("ok");
      return say("ok");
    });

    // Out-of-range budgets rejected by Gate 2 before saving
    await expect(
      t.act("create", {
        name: "Over AI cap",
        brief: "Too high maxAiCalls",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script: `import { routine } from "eta:routine"; export async function run() { return routine.noNews(); }`,
          budgets: { maxAiCalls: 999 },
        },
      }),
    ).rejects.toThrow(/maxAiCalls/);

    await expect(
      t.act("create", {
        name: "Low duration",
        brief: "Too low maxDurationMs",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script: `import { routine } from "eta:routine"; export async function run() { return routine.noNews(); }`,
          budgets: { maxDurationMs: 200 },
        },
      }),
    ).rejects.toThrow(/maxDurationMs/);

    // Enforce maxAiCalls = 2 (3rd concurrent/sequential call fails)
    const { routine: aiCapRoutine } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "AI Budget Cap",
      brief: "Exceeds maxAiCalls=2",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run({ dryRun }) {
  await ai.ask("Q1");
  await ai.ask("Q2");
  if (!dryRun) {
    await Promise.all([ai.ask("Q3"), ai.ask("Q4")]);
  }
  return routine.noNews();
}
`,
        budgets: { maxAiCalls: 2 },
        tlaSpec: { tla: VALID_WORKFLOW_TLA },
      },
    });

    await t.watch(aiCapRoutine.id);
    const { run: aiRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: aiCapRoutine.id });
    const aiEnded = await t.ended(aiCapRoutine.id, aiRun.id);
    expect(aiEnded.status).toBe("failed");
    expect(aiEnded.error).toMatch(/AI call budget exceeded/);
    expect(t.requests).toHaveLength(2);

    // Enforce maxWrites = 1
    const project = await t.w.project();
    const agent = await t.w.agent("Writer");
    const group = await t.w.group(project.id, [agent.id], "write-cap");
    const task = t.w.host.product.board.create(
      {
        title: "Write budget target",
        conversationId: group.id,
        workspace: "local",
        assignee: agent.id,
      },
      { kind: "agent", agentId: agent.id },
    );

    const { routine: writeCapRoutine } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Write Budget Cap",
      brief: "Exceeds maxWrites=1",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
export async function run({ dryRun }) {
  await routine.tasks.comment(${task.number}, "First comment", { wake: false });
  if (!dryRun) {
    await routine.tasks.comment(${task.number}, "Second comment", { wake: false });
  }
  return routine.noNews();
}
`,
        writes: ["tasks.comment"],
        budgets: { maxWrites: 1 },
        workflowGraph: VALID_COMMENT_GRAPH,
      },
    });

    await t.watch(writeCapRoutine.id);
    const { run: writeRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: writeCapRoutine.id });
    const writeEnded = await t.ended(writeCapRoutine.id, writeRun.id);
    expect(writeEnded.status).toBe("failed");
    expect(writeEnded.error).toMatch(/write budget exceeded/);
    expect(
      t.w.host.product.board
        .activity(task.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(1);

    // Enforce maxDurationMs = 1_000 on infinite loop
    const { routine: timeCapRoutine } = await t.act<
      "create",
      { routine: RoutineSummary }
    >("create", {
      name: "Duration Cap",
      brief: "Stops infinite loop",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
export async function run({ dryRun }) {
  if (!dryRun) {
    for (;;) {}
  }
  return routine.noNews();
}
`,
        budgets: { maxDurationMs: 1_000 },
        tlaSpec: { tla: VALID_WORKFLOW_TLA },
      },
    });

    await t.watch(timeCapRoutine.id);
    const { run: timeRun } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: timeCapRoutine.id });
    const timeEnded = await t.ended(timeCapRoutine.id, timeRun.id);
    expect(timeEnded.status).toBe("failed");
    expect(timeEnded.error).toMatch(/timed out|stopped/i);
  });

  it("(c) Gate 2 AST/import whitelist & Gate 1 TLA+/TLC accept valid specs and reject unbounded/non-idempotent/black-hole/self-trigger specs with counterexample trace", async () => {
    // Gate 2 static checks
    const badImport = auditRoutineScript({
      mode: "script",
      script: `import fs from "node:fs";\nimport { routine } from "eta:routine";\nexport async function run() { return routine.noNews(); }`,
    });
    expect(badImport.ok).toBe(false);
    expect(badImport.issues[0]).toMatchObject({
      code: "forbidden_import",
      specifier: "node:fs",
      line: 1,
    });

    const badEtaName = auditRoutineScript({
      mode: "script",
      script: `import { eta } from "eta:routine";\nexport async function run() { return eta.noNews(); }`,
    });
    expect(badEtaName.ok).toBe(false);
    expect(
      badEtaName.issues.some((i) => i.code === "forbidden_import_name"),
    ).toBe(true);

    const undeclaredWrite = auditRoutineScript({
      mode: "script",
      script: `import { routine } from "eta:routine";\nexport async function run() {\n  await routine.tasks.comment("1", "hi");\n  return routine.noNews();\n}`,
      writes: [],
    });
    expect(undeclaredWrite.ok).toBe(false);
    expect(
      undeclaredWrite.issues.some(
        (i) => i.code === "undeclared_write" && i.line === 3,
      ),
    ).toBe(true);

    const dynamicBracket = auditRoutineScript({
      mode: "script",
      script: `import { routine } from "eta:routine";\nexport async function run() { return routine["tasks"].list(); }`,
    });
    expect(dynamicBracket.ok).toBe(false);
    expect(
      dynamicBracket.issues.some((i) => i.code === "dynamic_capability_access"),
    ).toBe(true);

    const checkMutation = auditRoutineScript({
      mode: "script",
      script: `import { routine } from "eta:routine";\nexport async function check({ now }) {\n  await routine.tasks.comment("1", String(now));\n  return { trigger: true };\n}\nexport async function run() { return routine.noNews(); }`,
      writes: ["tasks.comment"],
    });
    expect(checkMutation.ok).toBe(false);
    expect(
      checkMutation.issues.some((i) => i.code === "check_side_effect"),
    ).toBe(true);

    // Pure read-only script skips TLA+
    const readOnlyTla = await verifyRoutineTla({
      requiresTla: false,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(readOnlyTla.ok).toBe(true);
    expect(readOnlyTla.skipped).toBe(true);

    // Script with writes/AI/loops missing TLA+ is rejected
    const missingTla = await verifyRoutineTla({
      requiresTla: true,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(missingTla.ok).toBe(false);

    // Unbounded / non-terminating TLA+ spec rejected with lasso counterexample trace
    const unboundedTla = `---- MODULE UnboundedLoop ----
VARIABLES pc, outcome
vars == <<pc, outcome>>
Init == pc = "poll" /\\ outcome = "pending"
LoopA == pc = "poll" /\\ pc' = "retry" /\\ outcome' = "pending"
LoopB == pc = "retry" /\\ pc' = "poll" /\\ outcome' = "pending"
Next == LoopA \\/ LoopB
Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)
BoundedTermination == <>(outcome = "done")
====
`;
    const unboundedRes = runBuiltinTlaChecker({
      tla: unboundedTla,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(unboundedRes.ok).toBe(false);
    expect(unboundedRes.violatedProperty).toBe("BoundedTermination");
    expect(unboundedRes.counterexample?.length).toBeGreaterThanOrEqual(2);
    expect(
      unboundedRes.counterexample?.some((step) =>
        step.action.startsWith("Back to state"),
      ),
    ).toBe(true);

    // Budget-violating spec rejected
    const overBudgetTla = `---- MODULE OverBudget ----
EXTENDS Naturals
CONSTANTS MaxAiCalls, MaxWrites
VARIABLES pc, aiCalls, writes, outcome
vars == <<pc, aiCalls, writes, outcome>>
Init == pc = "start" /\\ aiCalls = 0 /\\ writes = 0 /\\ outcome = "pending"
Step == pc = "start" /\\ pc' = "done" /\\ aiCalls' = 12 /\\ writes' = 1 /\\ outcome' = "done"
Done == pc = "done" /\\ UNCHANGED vars
Next == Step \\/ Done
Spec == Init /\\ [][Next]_vars /\\ WF_vars(Next)
BudgetUpperBounds == aiCalls <= MaxAiCalls /\\ writes <= MaxWrites
BoundedTermination == <>(outcome = "done")
====
`;
    const budgetRes = runBuiltinTlaChecker({
      tla: overBudgetTla,
      budgets: { maxAiCalls: 5, maxWrites: 10, maxDurationMs: 60_000 },
    });
    expect(budgetRes.ok).toBe(false);
    expect(budgetRes.violatedProperty).toBe("BudgetUpperBounds");
    expect(budgetRes.counterexample?.length).toBeGreaterThanOrEqual(1);

    // Non-idempotent workflowGraph rejected under RestartOrConcurrentTick with trace
    const nonIdempotentGraph: RoutineWorkflowGraph = {
      initial: "scan",
      states: {
        scan: { next: ["comment"] },
        comment: {
          writes: 1,
          mutates: ["task:1"],
          idempotent: false,
          next: ["done"],
        },
        done: { terminal: "done" },
      },
    };
    const nonIdempotentCompiled = compileWorkflowGraphToTla(
      nonIdempotentGraph,
      { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    );
    const nonIdempotentRes = runBuiltinTlaChecker({
      tla: nonIdempotentCompiled.tla,
      cfg: nonIdempotentCompiled.cfg,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(nonIdempotentRes.ok).toBe(false);
    expect(nonIdempotentRes.violatedProperty).toBe("IdempotentWrites");
    expect(
      nonIdempotentRes.counterexample?.some(
        (step) => step.action === "RestartOrConcurrentTick",
      ),
    ).toBe(true);

    // Black-hole state rejected
    const blackHoleGraph: RoutineWorkflowGraph = {
      initial: "scan",
      states: {
        scan: { next: ["stuck"] },
        stuck: {},
      },
    };
    const blackHoleRes = await verifyRoutineTla({
      requiresTla: true,
      workflowGraph: blackHoleGraph,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(blackHoleRes.ok).toBe(false);
    expect(blackHoleRes.violatedProperty).toBe("NoBlackHoleStates");
    expect(blackHoleRes.counterexample?.length).toBeGreaterThanOrEqual(2);

    // Self-trigger cycle rejected
    const selfTriggerGraph: RoutineWorkflowGraph = {
      initial: "scan",
      states: {
        scan: { next: ["update"] },
        update: {
          writes: 1,
          mutates: ["tasks.update"],
          idempotent: false,
          triggersSelf: true,
          next: ["done"],
        },
        done: { terminal: "done" },
      },
    };
    const selfTriggerRes = await verifyRoutineTla({
      requiresTla: true,
      workflowGraph: selfTriggerGraph,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(selfTriggerRes.ok).toBe(false);
    expect(["IdempotentWrites", "NoSelfTriggerCycle"]).toContain(
      selfTriggerRes.violatedProperty,
    );

    // Valid bounded loop + idempotent graph accepted
    const validLoopGraph: RoutineWorkflowGraph = {
      initial: "scan",
      maxItems: 3,
      states: {
        scan: { next: ["process", "done"], loopGuard: "items" },
        process: {
          aiCalls: 1,
          writes: 1,
          mutates: ["task:1"],
          idempotent: true,
          next: ["scan"],
        },
        done: { terminal: "done" },
      },
    };
    const validGraphRes = await verifyRoutineTla({
      requiresTla: true,
      workflowGraph: validLoopGraph,
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(validGraphRes.ok).toBe(true);
    expect(validGraphRes.distinctStates).toBeGreaterThan(1);

    // Valid hand-written TLA+ spec accepted
    const validTlaRes = await verifyRoutineTla({
      requiresTla: true,
      tlaSpec: { tla: VALID_WORKFLOW_TLA },
      budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
    });
    expect(validTlaRes.ok).toBe(true);

    // External `tlc` binary runner integration (mock executable verifying invocation + counterexample parsing)
    const binDir = await tempDir("eta-fake-tlc-");
    const fakeTlcPass = join(binDir, "tlc-pass.mjs");
    await writeFile(
      fakeTlcPass,
      `console.log("TLC2 Version 2.18");
console.log("Model checking completed. No error has been found.");
console.log("12 states generated, 6 distinct states found, 0 states left on queue.");
process.exit(0);
`,
    );
    const extPass = await runExternalTlc({
      tla: VALID_WORKFLOW_TLA,
      cfg: "SPECIFICATION Spec\n",
      moduleName: "ValidRoutine",
      command: [process.execPath, fakeTlcPass],
    });
    expect(extPass.ok).toBe(true);
    expect(extPass.engine).toBe("tlc");
    expect(extPass.statesExplored).toBe(12);
    expect(extPass.distinctStates).toBe(6);

    const fakeTlcFail = join(binDir, "tlc-fail.mjs");
    await writeFile(
      fakeTlcFail,
      `console.log("Error: Invariant IdempotentWrites is violated.");
console.log("Error: The behavior up to this point is:");
console.log("State 1: <Initial predicate>");
console.log('/\\\\ pc = "scan"');
console.log("/\\\\ duplicateWrites = 0");
console.log("State 2: <RestartOrConcurrentTick>");
console.log('/\\\\ pc = "scan"');
console.log("/\\\\ duplicateWrites = 1");
console.log("6 states generated, 4 distinct states found, 0 states left on queue.");
process.exit(12);
`,
    );
    const extFail = await runExternalTlc({
      tla: VALID_WORKFLOW_TLA,
      cfg: "SPECIFICATION Spec\n",
      moduleName: "ValidRoutine",
      command: [process.execPath, fakeTlcFail],
    });
    expect(extFail.ok).toBe(false);
    expect(extFail.engine).toBe("tlc");
    expect(extFail.violatedProperty).toBe("IdempotentWrites");
    expect(extFail.counterexample).toHaveLength(2);
    expect(extFail.counterexample![1]!.action).toBe("RestartOrConcurrentTick");
  });

  it("(d) Gate 3 dry-run recorder captures preview summary with 0 side effects and guards Captain propose_routine", async () => {
    const t = await setupWorld();
    const project = await t.w.project();
    const worker = await t.w.agent("Reviewer");
    const group = await t.w.group(project.id, [worker.id], "triage");

    const task = t.w.host.product.board.create(
      {
        title: "Need triage",
        description: "Review https://github.com/0xfe-project/eta/pull/1080",
        conversationId: group.id,
        workspace: "local",
        assignee: worker.id,
        status: "in_review",
      },
      { kind: "agent", agentId: worker.id },
    );

    const script = `
import { routine } from "eta:routine";
import { ai } from "eta:ai";

export async function check() {
  const matched = await routine.tasks.list({ status: "in_review" });
  return matched.length > 0 ? { trigger: true, payload: { matched } } : { trigger: false };
}

export async function run({ payload }) {
  const target = payload.matched[0];
  const decision = await ai.ask("Should we remind?", {
    context: target,
    schema: { action: ["remind", "ignore"], reason: "string" },
  });
  await routine.tasks.comment(target.id, "Proposed comment: " + decision.reason, { wake: false });
  await routine.tasks.update(target.id, { title: "Updated during dry run" });
  await routine.conversations.post(${JSON.stringify(group.id)}, "Proposed group notice");
  await routine.artifacts.publish({ title: "Dry Run Artifact", content: "<p>hello</p>" });
  await ai.delegate("Reviewer", "Proposed follow-up", {
    conversationId: ${JSON.stringify(group.id)},
    title: "Dry Run Subtask",
  });
  return routine.report("Preview Report", "Matched #" + target.number);
}
`;

    const report = await t.act<"verifyScript", ScriptVerificationReport>(
      "verifyScript",
      {
        name: "Dry Run Check",
        execution: {
          mode: "script",
          script,
          writes: [
            "tasks.comment",
            "tasks.update",
            "conversations.post",
            "artifacts.publish",
            "ai.delegate",
          ],
          tlaSpec: { tla: VALID_WORKFLOW_TLA },
        },
      },
    );

    expect(report.ok).toBe(true);
    expect(report.ast.ok).toBe(true);
    expect(report.tla.ok).toBe(true);
    expect(report.dryRun?.ok).toBe(true);
    expect(report.dryRun?.summary.triggered).toBe(true);
    expect(report.dryRun?.summary.matchedCount).toBe(1);
    expect(report.dryRun?.summary.plannedAiCalls).toHaveLength(2);
    expect(
      report.dryRun?.summary.proposedWrites.map((w) => w.permission),
    ).toEqual([
      "tasks.comment",
      "tasks.update",
      "conversations.post",
      "artifacts.publish",
      "ai.delegate",
    ]);
    expect(report.dryRun?.summary.proposedOutcome).toEqual({
      status: "sent",
      title: "Preview Report",
      report: `Matched #${task.number}`,
    });

    // Zero side effects verified across every subsystem!
    expect(t.requests).toHaveLength(0);
    expect(
      t.w.host.product.board
        .activity(task.id)
        .filter((a) => a.kind === "comment"),
    ).toHaveLength(0);
    expect(t.w.host.product.board.detail(task.id)?.title).toBe("Need triage");
    expect(t.w.rows(group.id)).toHaveLength(0);
    expect(t.w.host.product.board.list()).toHaveLength(1);
    expect(t.w.host.product.routines.store.list()).toHaveLength(0);
    expect(
      t.w.host.db
        .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM artifact")
        .get()?.n,
    ).toBe(0);

    // Captain propose_routine rejects failing TLA+ spec before creating any proposal card
    await expect(
      t.w.host.product.captain.proposals.propose(
        t.w.host.product.captain.propose.routine,
        {
          name: "Bad Proposed Script",
          brief: "Should fail Gate 1",
          schedule: DAILY,
          timezone: "UTC",
          execution: {
            mode: "script",
            script,
            writes: [
              "tasks.comment",
              "tasks.update",
              "conversations.post",
              "artifacts.publish",
              "ai.delegate",
            ],
            workflowGraph: {
              initial: "scan",
              states: { scan: { next: ["stuck"] }, stuck: {} },
            },
          },
        },
        t.direct,
      ),
    ).rejects.toThrow(/NoBlackHoleStates|TLA\+\/TLC/);

    // Captain propose_routine succeeds with valid spec and attaches dryRunPreview
    const { operation } = await t.w.host.product.captain.proposals.propose(
      t.w.host.product.captain.propose.routine,
      {
        name: "Good Proposed Script",
        brief: "Passes all 3 gates",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script,
          writes: [
            "tasks.comment",
            "tasks.update",
            "conversations.post",
            "artifacts.publish",
            "ai.delegate",
          ],
          tlaSpec: { tla: VALID_WORKFLOW_TLA },
        },
      },
      t.direct,
    );

    let card: ReturnType<typeof captainProposalOf<CaptainRoutineProposal>>;
    await until(() => {
      card = t.w
        .rows(t.direct)
        .map(captainProposalOf<CaptainRoutineProposal>)
        .find((c) => c?.operationId === operation.id);
      return card !== undefined;
    });
    expect(card!.proposal.execution?.mode).toBe("script");
    expect(card!.proposal.dryRunPreview?.proposedWrites).toHaveLength(5);

    const { operation: approved } = (await t.w.client.call(
      "captain",
      "decideOperation",
      { operationId: operation.id, decision: "approve" },
    )) as { operation: CaptainOperationView };
    expect(approved.status).toBe("applied");
    expect(t.w.host.product.routines.store.list()).toHaveLength(1);
  });

  it("allows pure read-only scripted routines without TLA+ spec and supports Captain update_routine", async () => {
    const t = await setupWorld();
    const { routine } = await t.act<"create", { routine: RoutineSummary }>(
      "create",
      {
        name: "Read-only Script",
        brief: "Reports task count without writes, loops, or AI.",
        schedule: DAILY,
        timezone: "UTC",
        execution: {
          mode: "script",
          script: `
import { routine } from "eta:routine";
export async function run() {
  const tasks = await routine.tasks.list();
  return routine.report("Count", "Tasks: " + tasks.length);
}
`,
        },
      },
    );
    expect(routine.execution?.mode).toBe("script");

    await t.watch(routine.id);
    const { run } = await t.act<
      "run",
      { routine: RoutineSummary; run: { id: string } }
    >("run", { routineId: routine.id });
    const finished = await t.ended(routine.id, run.id);
    expect(finished).toMatchObject({
      status: "sent",
      title: "Count",
      report: "Tasks: 0",
    });

    // Updating a scripted routine with an invalid import is rejected by Gate 2 before saving.
    await expect(
      t.act("update", {
        routineId: routine.id,
        execution: {
          mode: "script",
          script: `import fs from "node:fs"; export async function run() { return { status: "no_news" }; }`,
        },
      }),
    ).rejects.toThrow(/forbidden|not allowed/i);

    // Valid update keeps routine working cleanly.
    const { routine: updated } = await t.act<
      "update",
      { routine: RoutineSummary }
    >("update", {
      routineId: routine.id,
      execution: {
        mode: "script",
        script: `import { routine } from "eta:routine"; export async function run() { return routine.noNews(); }`,
      },
    });
    expect(updated.execution?.mode).toBe("script");
  });
});
