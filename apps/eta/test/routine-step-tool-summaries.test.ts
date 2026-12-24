/**
 * Verifies readable, scrubbed tool-call summaries (including `esmrun` label/comment/statement
 * extraction, `tool:end` `details.effects` refinement, and private handoff redaction) and live
 * assistant `step.preview` streaming for both Agent-mode routines and Script-mode `ai.agent` steps.
 */
import type { RoutineSummary, RunView } from "@eta/client-contracts";
import type { AssistantMessage } from "@eta/core";
import type { Answer } from "./support/models";
import { Buffer } from "node:buffer";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scrubberOf } from "../src/diagnostics/scrub";
import {
  MAX_STEP_COMMAND_LINE_CHARS,
  MAX_STEP_COMMANDS_BYTES,
} from "../src/routines/store";
import {
  createStepCommandTracker,
  extractAssistantText,
  formatToolStartCommand,
  refineToolEndCommand,
} from "../src/routines/tool-summary";
import { until } from "./support/client";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const DAILY = { kind: "daily", time: "09:00" } as const;

describe("routine step tool-call summarizer", () => {
  const customSecret = "my-ultra-secret-token-987654";
  const clean = scrubberOf([customSecret]);

  it("summarizes esmrun / esmrunAndKeep from explicit label/description/summary or code comments/statements", () => {
    expect(
      formatToolStartCommand(
        "esmrun",
        {
          label: "Collect open PR statuses",
          script: "const x = 1;\nawait fetch('https://example.com');",
        },
        clean,
      ),
    ).toBe("$ esmrun Collect open PR statuses");

    expect(
      formatToolStartCommand(
        "esmrun",
        {
          description: "Inspect failing CI job logs",
          code: "const a = 1;",
        },
        clean,
      ),
    ).toBe("$ esmrun Inspect failing CI job logs");

    expect(
      formatToolStartCommand(
        "esmrun",
        {
          summary: "Check migration drift",
          script: "1 + 1",
        },
        clean,
      ),
    ).toBe("$ esmrun Check migration drift");

    expect(
      formatToolStartCommand(
        "esmrunAndKeep",
        {
          name: "fetchReleaseNotes",
          desc: "Fetch latest release notes from GitHub",
          script: "export default async () => {};",
        },
        clean,
      ),
    ).toBe(
      "$ esmrunAndKeep fetchReleaseNotes: Fetch latest release notes from GitHub",
    );

    // Leading // comment after imports and pragma comments
    expect(
      formatToolStartCommand(
        "esmrun",
        {
          code: [
            "// eslint-disable-next-line no-console",
            'import { readFile } from "node:fs/promises";',
            "// Load nightly deploy checklist",
            'const text = await readFile("deploy.md");',
          ].join("\n"),
        },
        clean,
      ),
    ).toBe("$ esmrun Load nightly deploy checklist");

    // Leading /* */ block comment (ignoring JSDoc tags)
    expect(
      formatToolStartCommand(
        "esmrun",
        {
          script: [
            "/* @ts-nocheck */",
            "/**",
            " * @param x ignored",
            " * Aggregate review latency metrics",
            " */",
            "export default async function () {",
            "  return 42;",
            "}",
          ].join("\n"),
        },
        clean,
      ),
    ).toBe("$ esmrun Aggregate review latency metrics");

    // No comment: falls through imports + simple literal decl to first meaningful invocation
    const firstCall = formatToolStartCommand(
      "esmrun",
      {
        code: [
          'import eta from "eta";',
          'const target = "open";',
          "const items = await eta.platform.list_tasks({ status: target });",
        ].join("\n"),
      },
      clean,
    );
    const secondCall = formatToolStartCommand(
      "esmrun",
      {
        code: [
          'import eta from "eta";',
          'await view("README.md", { start: 1, limit: 20 });',
        ].join("\n"),
      },
      clean,
    );
    expect(firstCall).toBe(
      "$ esmrun eta.platform.list_tasks({ status: target })",
    );
    expect(secondCall).toBe(
      '$ esmrun view("README.md", { start: 1, limit: 20 })',
    );
    expect(firstCall).not.toBe(secondCall);

    // Inline import followed by statement on the same line
    expect(
      formatToolStartCommand(
        "esmrun",
        {
          script:
            'import eta from "eta"; await eta.platform.get_task({ task: 7 });',
        },
        clean,
      ),
    ).toBe("$ esmrun eta.platform.get_task({ task: 7 })");
  });

  it("refines esmrun lines in-place on tool:end using details.effects (matching parallel call IDs)", () => {
    const tracker = createStepCommandTracker({ clean });

    expect(
      tracker.onToolStart({
        toolCallId: "c1",
        toolName: "esmrun",
        args: { script: 'const f = "a.ts";\nawait view(f);' },
      }),
    ).toBe(true);
    expect(
      tracker.onToolStart({
        toolCallId: "c2",
        toolName: "esmrun",
        args: { script: 'await search("TODO");' },
      }),
    ).toBe(true);
    expect(
      tracker.onToolStart({
        toolCallId: "c3",
        toolName: "esmrun",
        args: { script: "// Build summary\nawait edit('a.ts', 'x', 'y');" },
      }),
    ).toBe(true);

    // Out-of-order completion: c2 finishes before c1
    expect(
      tracker.onToolEnd({
        toolCallId: "c2",
        toolName: "esmrun",
        result: {
          details: {
            effects: [
              { name: "path.join", detail: "src/a.ts" },
              { name: "search", detail: "TODO glob:*.ts" },
            ],
          },
        },
      }),
    ).toBe(true);

    expect(
      tracker.onToolEnd({
        toolCallId: "c1",
        toolName: "esmrun",
        result: {
          details: {
            effects: [
              { name: "eta.define", detail: "self:helper" },
              { name: "view", detail: "src/a.ts :1+40" },
            ],
          },
        },
      }),
    ).toBe(true);

    // Multiple concrete effects condense up to 3 + (+N)
    expect(
      tracker.onToolEnd({
        toolCallId: "c3",
        toolName: "esmrun",
        result: {
          details: {
            effects: [
              { name: "view", detail: "a.ts" },
              { name: "edit", detail: "a.ts" },
              { name: "$", detail: "bun test" },
              {
                name: "fetch",
                detail: "https://example.com/status?token=secret999999",
              },
            ],
          },
        },
      }),
    ).toBe(true);

    expect(tracker.commands()).toEqual([
      "$ view src/a.ts :1+40",
      "$ search TODO glob:*.ts",
      "$ view a.ts · edit a.ts · bun test (+1)",
    ]);

    // No-op when details.effects has only ignored utilities or is missing
    expect(
      refineToolEndCommand(
        "esmrun",
        { details: { effects: [{ name: "path.resolve", detail: "/tmp" }] } },
        clean,
      ),
    ).toBeUndefined();
    expect(
      refineToolEndCommand("esmrun", { details: {} }, clean),
    ).toBeUndefined();

    // Multi-effect secret scrubbing
    expect(
      refineToolEndCommand(
        "esmrun",
        {
          details: {
            effects: [
              {
                name: "fetch",
                detail: `https://example.com/?token=${customSecret}`,
              },
              {
                name: "eta.platform.handoff",
                detail: "PRIVATE-NOTE-DO-NOT-SHOW",
              },
            ],
          },
        },
        clean,
      ),
    ).toBe("$ fetch https://example.com/?token=[redacted] · handoff");
  });

  it("extracts scrubbed, bounded key arguments for ordinary tools and keeps handoff/search_runs private", () => {
    expect(
      formatToolStartCommand(
        "bash",
        {
          command: `curl -H "Authorization: Bearer abcdefgh12345678" https://api.test/v1`,
        },
        clean,
      ),
    ).toBe('$ bash curl -H "Authorization: [redacted]" https://api.test/v1');

    expect(
      formatToolStartCommand(
        "read_file",
        { path: "src/index.ts", startLine: 10, endLine: 40 },
        clean,
      ),
    ).toBe("$ read_file src/index.ts:10-40");

    expect(
      formatToolStartCommand(
        "grep_files",
        { pattern: "tokenError", path: "src/" },
        clean,
      ),
    ).toBe("$ grep_files tokenError in src/");

    expect(formatToolStartCommand("get_task", { task: 1284 }, clean)).toBe(
      "$ get_task #1284",
    );

    expect(
      formatToolStartCommand(
        "update_task",
        { task: "42", status: "in_review" },
        clean,
      ),
    ).toBe("$ update_task #42 status=in_review");

    expect(
      formatToolStartCommand(
        "comment_task",
        { task: "42", body: `Updated token=${customSecret}` },
        clean,
      ),
    ).toBe("$ comment_task #42 Updated token=[redacted]");

    expect(
      formatToolStartCommand(
        "list_tasks",
        { status: "in_review", limit: 20 },
        clean,
      ),
    ).toBe("$ list_tasks status=in_review limit=20");

    expect(
      formatToolStartCommand(
        "http_get",
        { url: `https://example.com/hook?api_key=sk-1234567890abcdefghij` },
        clean,
      ),
    ).toBe("$ http_get https://example.com/hook?api_key=[redacted]");

    expect(
      formatToolStartCommand(
        "github_pr",
        { repo: "0xfe-project/eta", number: 1284 },
        clean,
      ),
    ).toBe("$ github_pr 0xfe-project/eta#1284");

    expect(
      formatToolStartCommand(
        "call_mcp_tool",
        {
          ServerName: "eta",
          ToolName: "get_task",
          Arguments: { task: 1284 },
        },
        clean,
      ),
    ).toBe("$ call_mcp_tool eta.get_task #1284");

    expect(
      formatToolStartCommand(
        "mcp__github__get_pr",
        { repo: "0xfe-project/eta", pull_number: 1284 },
        clean,
      ),
    ).toBe("$ mcp__github__get_pr 0xfe-project/eta");

    // Secret-named fields never leak even short (<8 char) values
    expect(
      formatToolStartCommand("custom_auth", { apiKey: "tiny" }, clean),
    ).toBe("$ custom_auth apiKey=[redacted]");

    // Private routine tools never echo notes or search queries
    expect(
      formatToolStartCommand("handoff", { notes: "PRIVATE-ZEBRA-NOTE" }, clean),
    ).toBe("$ handoff");
    expect(
      formatToolStartCommand(
        "search_runs",
        { query: "PRIVATE-ZEBRA-NOTE" },
        clean,
      ),
    ).toBe("$ search_runs");
    expect(
      formatToolStartCommand(
        "call_mcp_tool",
        {
          ServerName: "eta",
          ToolName: "handoff",
          Arguments: { notes: "SECRET" },
        },
        clean,
      ),
    ).toBe("$ call_mcp_tool eta.handoff");
    expect(
      formatToolStartCommand(
        "esmrun",
        { script: 'await eta.platform.handoff({ notes: "SECRET-HANDOFF" });' },
        clean,
      ),
    ).toBe("$ esmrun eta.platform.handoff");

    // Boundary secret is scrubbed intact before 160-codepoint truncation
    const longWithBoundarySecret = `${"a".repeat(MAX_STEP_COMMAND_LINE_CHARS - 20)}${customSecret} tail`;
    const truncated = formatToolStartCommand(
      "bash",
      { command: longWithBoundarySecret },
      clean,
    );
    expect(Array.from(truncated).length).toBeLessThanOrEqual(
      MAX_STEP_COMMAND_LINE_CHARS,
    );
    expect(truncated).not.toContain(customSecret.slice(0, 12));
    expect(truncated).toContain("[redacted]");

    // Tracker respects byte cap
    const tightTracker = createStepCommandTracker({ clean, maxBytes: 80 });
    expect(
      tightTracker.onToolStart({
        toolCallId: "t1",
        toolName: "bash",
        args: { command: "echo one" },
      }),
    ).toBe(true);
    expect(
      tightTracker.onToolStart({
        toolCallId: "t2",
        toolName: "bash",
        args: { command: `echo ${"x".repeat(120)}` },
      }),
    ).toBe(false);
    expect(
      Buffer.byteLength(JSON.stringify(tightTracker.commands()), "utf8"),
    ).toBeLessThanOrEqual(MAX_STEP_COMMANDS_BYTES);
  });

  it("extracts assistant text across content blocks", () => {
    const msg = {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "hidden" },
        { type: "text", text: "Hello " },
        { type: "text", text: "world" },
      ],
    } as unknown as AssistantMessage;
    expect(extractAssistantText(msg)).toBe("Hello world");
  });
});

describe("live streaming preview and readable commands in running Automation steps", () => {
  it("agent-mode routine streams scrubbed assistant preview and refines esmrun commands while running", async () => {
    const hold = gate();
    let routineId = "";
    let turn = 0;

    const { models } = scriptedModels((req) => {
      if (!(req.transcript[0] ?? "").includes("<routine-run>")) return say("");
      turn += 1;
      if (turn === 1) {
        return {
          role: "assistant",
          api: "openai-responses",
          provider: "test",
          model: "test",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          stopReason: "toolUse",
          timestamp: Date.now(),
          content: [
            {
              type: "text",
              text: "Checking status notes with token=ghp_1234567890abcdefghij",
            },
            {
              type: "toolCall",
              id: "call-esm-1",
              name: "esmrun",
              arguments: {
                script: '// Read local status file\nawait view("notes.txt");',
              },
            },
          ],
        } satisfies AssistantMessage;
      }
      if (turn === 2) {
        return hold.opened.then(
          () =>
            call("report", {
              title: "Checked",
              body: "All notes reviewed.",
            }) as Answer,
        );
      }
      return say("Done.");
    });

    const w = await world({
      models,
      tasks: { runs: false },
      routines: { timer: false },
    });
    w.client.subscribe("routines");
    const { routine } = (await w.client.call("routines", "create", {
      name: "Live Preview Routine",
      brief: "Check notes.txt and report.",
      schedule: DAILY,
      timezone: "UTC",
    })) as { routine: RoutineSummary };
    routineId = routine.id;

    // Seed a file inside the routine's working directory so `esmrun` `view("notes.txt")` succeeds.
    const cwd = join(w.host.dataDir, "routines", routineId);
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, "notes.txt"), "hello from routine\n", "utf8");

    w.client.subscribe(`routines.${routineId}`);
    await until(
      () => w.client.section(`routines.${routineId}`, "info") !== undefined,
    );

    const { run } = (await w.client.call("routines", "run", {
      routineId,
    })) as { run: { id: string } };

    // Wait while still running: preview MUST be streamed even with 0 token usage,
    // and esmrun command MUST be refined in-place to `$ view notes.txt`.
    await until(() => {
      const runs =
        w.client.section<RunView[]>(`routines.${routineId}`, "runs") ?? [];
      const active = runs.find((r) => r.id === run.id);
      const step = active?.steps[0];
      return (
        active?.status === "running" &&
        step?.status === "running" &&
        step.preview !== null &&
        step.commands.length === 1 &&
        step.commands[0] === "$ view notes.txt"
      );
    });

    const liveRun = (
      w.client.section<RunView[]>(`routines.${routineId}`, "runs") ?? []
    ).find((r) => r.id === run.id)!;
    expect(liveRun.steps[0]?.preview).toBe(
      "Checking status notes with token=[redacted]",
    );
    expect(liveRun.steps[0]?.preview).not.toContain("ghp_1234567890abcdefghij");
    expect(liveRun.steps[0]?.commands).toEqual(["$ view notes.txt"]);

    // Confirm SQLite persisted live preview and refined command while running.
    const persisted = w.host.product.routines.store
      .stepsOf([run.id])
      .get(run.id)?.[0];
    expect(persisted?.status).toBe("running");
    expect(persisted?.preview).toBe(
      "Checking status notes with token=[redacted]",
    );
    expect(persisted?.commands).toEqual(["$ view notes.txt"]);

    hold.open();
    await until(() => {
      const runs =
        w.client.section<RunView[]>(`routines.${routineId}`, "runs") ?? [];
      return runs.find((r) => r.id === run.id)?.status === "sent";
    });
  });

  it("script-mode ai.agent step streams assistant preview and scrubbed key-argument commands while running", async () => {
    const hold = gate();
    let agentTurn = 0;

    const { models } = scriptedModels((req) => {
      if (!(req.transcript[0] ?? "").includes("Inspect workspace files")) {
        return say("ok");
      }
      agentTurn += 1;
      if (agentTurn === 1) {
        return {
          role: "assistant",
          api: "openai-responses",
          provider: "test",
          model: "test",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          stopReason: "toolUse",
          timestamp: Date.now(),
          content: [
            {
              type: "text",
              text: "Scanning workspace with key sk-1234567890abcdefghij",
            },
            {
              type: "toolCall",
              id: "call-read-1",
              name: "read_file",
              arguments: { path: "notes.txt", startLine: 1, endLine: 5 },
            },
            {
              type: "toolCall",
              id: "call-tasks-1",
              name: "list_tasks",
              arguments: { status: "in_review", limit: 10 },
            },
          ],
        } satisfies AssistantMessage;
      }
      return hold.opened.then(
        () => say("Workspace inspection complete.") as Answer,
      );
    });

    const w = await world({
      models,
      tasks: { runs: false },
      routines: { timer: false },
    });
    await w.agent("Scout");
    w.client.subscribe("routines");

    const { routine } = (await w.client.call("routines", "create", {
      name: "Script Live Agent Preview",
      brief: "Stream live ai.agent preview and tool commands.",
      schedule: DAILY,
      timezone: "UTC",
      execution: {
        mode: "script",
        script: `
import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  const res = await ai.agent("Scout", {
    title: "Scout · Inspect workspace",
    prompt: "Inspect workspace files",
  });
  return routine.report("Done", res.text);
}
`,
      },
    })) as { routine: RoutineSummary };

    const cwd = join(w.host.dataDir, "routines", routine.id);
    await mkdir(cwd, { recursive: true });
    await writeFile(join(cwd, "notes.txt"), "line 1\nline 2\n", "utf8");

    w.client.subscribe(`routines.${routine.id}`);
    await until(
      () => w.client.section(`routines.${routine.id}`, "info") !== undefined,
    );

    const { run } = (await w.client.call("routines", "run", {
      routineId: routine.id,
    })) as { run: { id: string } };

    // Wait while ai.agent step is still running: preview & scrubbed tool commands MUST stream live.
    await until(() => {
      const runs =
        w.client.section<RunView[]>(`routines.${routine.id}`, "runs") ?? [];
      const active = runs.find((r) => r.id === run.id);
      const step = active?.steps[0];
      return (
        active?.status === "running" &&
        step?.status === "running" &&
        step.preview !== null &&
        step.commands.length === 2
      );
    });

    const liveStep = (
      w.client.section<RunView[]>(`routines.${routine.id}`, "runs") ?? []
    ).find((r) => r.id === run.id)!.steps[0]!;
    expect(liveStep.preview).toBe("Scanning workspace with key [redacted]");
    expect(liveStep.preview).not.toContain("sk-1234567890abcdefghij");
    expect(liveStep.commands).toEqual([
      "$ read_file notes.txt:1-5",
      "$ list_tasks status=in_review limit=10",
    ]);

    const persisted = w.host.product.routines.store
      .stepsOf([run.id])
      .get(run.id)?.[0];
    expect(persisted?.status).toBe("running");
    expect(persisted?.preview).toBe("Scanning workspace with key [redacted]");
    expect(persisted?.commands).toEqual([
      "$ read_file notes.txt:1-5",
      "$ list_tasks status=in_review limit=10",
    ]);

    hold.open();
    await until(() => {
      const runs =
        w.client.section<RunView[]>(`routines.${routine.id}`, "runs") ?? [];
      return runs.find((r) => r.id === run.id)?.status === "sent";
    });
  });
});
