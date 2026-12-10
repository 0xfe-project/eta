/**
 * Layered memory integration for external runtime sessions (OAR / ACP):
 * - frozen dual-scope (`project` + `agent`) snapshot in `agentPrompt()`;
 * - `memory_read` / `memory_search` / `memory_write` / `memory_archive` exposed
 *   through `hostTools` (MCP bridge);
 * - mid-session edits delivered as append-only `[memory update]` messages in
 *   `opening` while keeping `agentPrompt()` byte-identical;
 * - resumed runtime sessions picking up offline edits via persisted baseline;
 * - `compactRuntime` refreshing the frozen snapshot;
 * - `memoryEnabledFor: () => false` pausing tools, snapshot, and extraction.
 */
import type { AgentMessage, RunDelegate } from "@eta/core";
import type { MemoryExtractionOutcome } from "@eta/harness";
import type { SessionRuntimes } from "../src/runtimes";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeModels } from "@eta/core/testing";
import { afterEach, describe, expect, it } from "vitest";
import { SessionManager } from "../src/manager";
import { MemorySessionStore } from "../src/memory-store";

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});

const textOfMessages = (messages: readonly AgentMessage[]): string =>
  messages
    .map((m) => {
      const content = "content" in m ? m.content : undefined;
      return typeof content === "string"
        ? content
        : Array.isArray(content)
          ? (content as { text?: string }[])
              .map((part) => part.text ?? "")
              .join(" ")
          : "";
    })
    .join("\n");

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

describe("external runtime layered memory", () => {
  it("injects frozen project+agent snapshot, exposes MCP memory tools, and sends tail deltas", async () => {
    const root = resolve(await mkdtemp(join(tmpdir(), "eta-rt-mem-")));
    roots.push(root);
    const projectDir = join(root, "repo");
    const agentMem = join(root, "agents", "claude-1", ".eta", "MEMORY.md");
    await mkdir(join(projectDir, ".git"), { recursive: true });
    await mkdir(join(projectDir, ".eta"), { recursive: true });
    await mkdir(join(root, "agents", "claude-1", ".eta"), { recursive: true });
    await writeFile(
      join(projectDir, ".eta", "MEMORY.md"),
      "<!-- eta-memory v2 -->\n## pinned\n- Never force push main\n## core\n- [1] (2026-12-09 @Atlas) [decision] Project shared rule\n",
      "utf8",
    );
    await writeFile(
      agentMem,
      "<!-- eta-memory v2 -->\n## core\n- [1] (2026-12-09 @Claude) [preference] Prefer terse output\n",
      "utf8",
    );

    const openings: AgentMessage[][] = [];
    const toolResults: unknown[] = [];
    let readPrompt: (() => string | undefined) | undefined;
    let readHostTools: (() => readonly string[]) | undefined;
    let rememberFn: ((id: string) => void | Promise<void>) | undefined;
    let compacted = false;

    const runtimes: SessionRuntimes = {
      open: (input: Parameters<SessionRuntimes["open"]>[0]) => {
        readPrompt = input.agentPrompt;
        readHostTools = input.hostTools;
        rememberFn = input.remember;
        const delegate: RunDelegate = {
          run: async (context) => {
            openings.push([...context.opening]);
            await rememberFn?.("native-claude-1");
            if (openings.length === 1) {
              // Simulate the runtime calling eta's MCP memory_write & memory_read tools.
              const wrote = await context.executeTool(
                "memory_write",
                {
                  scope: "project",
                  target: "topic",
                  topic: "im-channels",
                  section: "decision",
                  text: "Use shared ActionMenu dropdowns",
                },
                { toolCallId: "mcp-w1" },
              );
              toolResults.push(wrote);
              const searched = await context.executeTool(
                "memory_search",
                { query: "ActionMenu" },
                { toolCallId: "mcp-s1" },
              );
              toolResults.push(searched);
            }
            return { status: "completed" };
          },
        };
        return {
          models: fakeModels([]) as never,
          delegate,
          compact: async () => {
            compacted = true;
            return { outcome: "completed" as const };
          },
          dispose: async () => undefined,
        };
      },
    } as unknown as SessionRuntimes;

    const store = new MemorySessionStore();
    const manager = new SessionManager({
      store,
      modelsFor: () => fakeModels([]) as never,
      runtimes,
      platformFor: (meta) => ({
        cwd: meta.cwd,
        home: root,
        memoryTarget: join(meta.cwd, ".eta", "MEMORY.md"),
        memoryExists: true,
      }),
      memoryFor: () => ({
        home: root,
        agentMemoryPath: agentMem,
        author: "Claude",
        sessionKind: "conversation",
      }),
    });

    const managed = await manager.create({
      cwd: projectDir,
      runtime: "claude",
    });

    // 1. Host tools include all four layered memory tools.
    expect(readHostTools?.()).toEqual(
      expect.arrayContaining([
        "memory_read",
        "memory_search",
        "memory_write",
        "memory_archive",
      ]),
    );

    // 2. agentPrompt carries platform memory guidance + frozen dual-scope snapshot.
    const firstPrompt = readPrompt?.() ?? "";
    expect(firstPrompt).toContain("memory_write");
    expect(firstPrompt).toContain("Never force push main");
    expect(firstPrompt).toContain("Project shared rule");
    expect(firstPrompt).toContain('<memory scope="agent">');
    expect(firstPrompt).toContain("Prefer terse output");

    // 3. First turn executes memory_write + memory_search through host MCP.
    managed.session.kernel.inject(userMsg("first turn"));
    await managed.session.runner.run();
    expect(JSON.stringify(toolResults[0])).toContain(
      "project/topic:im-channels",
    );
    expect(JSON.stringify(toolResults[1])).toContain("ActionMenu");

    // 4. Another teammate modifies project MEMORY.md before turn 2.
    await writeFile(
      join(projectDir, ".eta", "MEMORY.md"),
      "<!-- eta-memory v2 -->\n## pinned\n- Never force push main\n## core\n- [1] (2026-12-09 @Atlas) [decision] Project shared rule\n- [9] (2026-12-09 @Forge) [lesson] TEAMMATE-DELTA-9\n",
      "utf8",
    );

    managed.session.kernel.inject(userMsg("second turn"));
    await managed.session.runner.run();

    // System prompt snapshot stays byte-identical while opening carries the delta.
    expect(readPrompt?.()).toBe(firstPrompt);
    const secondOpening = textOfMessages(openings[1]!);
    expect(secondOpening).toContain("[memory update]");
    expect(secondOpening).toContain("TEAMMATE-DELTA-9");

    // 5. Runtime /compact refreshes the frozen snapshot.
    const compactRes = await manager.compactRuntime(managed);
    expect(compactRes.outcome).toBe("completed");
    expect(compacted).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(readPrompt?.()).toContain("TEAMMATE-DELTA-9");

    await manager.closeAll();
  });

  it("delivers offline edits on host restart + runtime resume and respects memoryEnabledFor", async () => {
    const root = resolve(await mkdtemp(join(tmpdir(), "eta-rt-resume-")));
    roots.push(root);
    const projectDir = join(root, "repo");
    await mkdir(join(projectDir, ".git"), { recursive: true });
    await mkdir(join(projectDir, ".eta"), { recursive: true });
    await writeFile(
      join(projectDir, ".eta", "MEMORY.md"),
      "<!-- eta-memory v2 -->\n## core\n- [1] (2026-12-09 @Atlas) [decision] Initial note\n",
      "utf8",
    );

    const openings: AgentMessage[][] = [];
    const runtimes: SessionRuntimes = {
      open: (input: Parameters<SessionRuntimes["open"]>[0]) => {
        const delegate: RunDelegate = {
          run: async (context) => {
            openings.push([...context.opening]);
            await input.remember("native-codex-1");
            return { status: "completed" };
          },
        };
        return {
          models: fakeModels([]) as never,
          delegate,
          dispose: async () => undefined,
        };
      },
    } as unknown as SessionRuntimes;

    const store = new MemorySessionStore();
    const firstManager = new SessionManager({
      store,
      modelsFor: () => fakeModels([]) as never,
      runtimes,
      memoryFor: () => ({ home: root, author: "Codex" }),
    });
    const first = await firstManager.create({
      cwd: projectDir,
      runtime: "codex",
    });
    first.session.kernel.inject(userMsg("before restart"));
    await first.session.runner.run();
    await firstManager.closeAll();

    // Edit MEMORY.md while the host is stopped.
    await writeFile(
      join(projectDir, ".eta", "MEMORY.md"),
      "<!-- eta-memory v2 -->\n## core\n- [1] (2026-12-09 @Atlas) [decision] Initial note\n- [2] (2026-12-09 @User) [decision] OFFLINE-EDIT-42\n",
      "utf8",
    );

    // Reopen the same session (runtimeSession is now set -> resume path).
    const outcomes: MemoryExtractionOutcome[] = [];
    const secondManager = new SessionManager({
      store,
      modelsFor: () => fakeModels([]) as never,
      runtimes,
      memoryFor: () => ({
        home: root,
        author: "Codex",
        sessionKind: "routine",
        call: async () => "{}",
        onExtraction: (outcome) => outcomes.push(outcome),
      }),
    });
    const resumed = await secondManager.session(first.meta.id);
    expect(resumed).toBeDefined();
    resumed!.session.kernel.inject(userMsg("after restart"));
    await resumed!.session.runner.run();
    await new Promise((r) => setTimeout(r, 20));

    // Offline edit arrives as a tail delta on the first resumed turn.
    expect(textOfMessages(openings[1]!)).toContain("[memory update]");
    expect(textOfMessages(openings[1]!)).toContain("OFFLINE-EDIT-42");
    // Provenance gate still applies: routine session skips auto-extraction.
    expect(outcomes.at(-1)?.skipped).toBe("policy");
    await secondManager.closeAll();

    // Verify memoryEnabledFor: () => false disables tools and adds paused notice.
    let pausedPrompt: string | undefined;
    let pausedTools: readonly string[] = [];
    const pausedRuntimes: SessionRuntimes = {
      open: (input: Parameters<SessionRuntimes["open"]>[0]) => {
        return {
          models: fakeModels([]) as never,
          delegate: { run: async () => ({ status: "completed" }) },
          dispose: async () => undefined,
          // Capture after hostTools are registered.
          compact: async () => {
            pausedPrompt = input.agentPrompt();
            pausedTools = input.hostTools();
            return { outcome: "unsupported" as const };
          },
        };
      },
    } as unknown as SessionRuntimes;
    const pausedManager = new SessionManager({
      store: new MemorySessionStore(),
      modelsFor: () => fakeModels([]) as never,
      runtimes: pausedRuntimes,
      platformFor: (meta) => ({
        cwd: meta.cwd,
        home: root,
        memoryTarget: join(meta.cwd, ".eta", "MEMORY.md"),
        memoryExists: true,
        memoryPaused: true,
      }),
      memoryEnabledFor: () => false,
      memoryFor: () => ({ home: root }),
    });
    const paused = await pausedManager.create({
      cwd: projectDir,
      runtime: "claude",
    });
    await pausedManager.compactRuntime(paused);
    expect(pausedTools).not.toContain("memory_read");
    expect(pausedPrompt).toContain("temporarily paused");
    expect(pausedPrompt).not.toContain("OFFLINE-EDIT-42");
    await pausedManager.closeAll();
  });

  it("blocks run-end auto-extraction on external runtimes when a turn calls web_fetch", async () => {
    const root = resolve(await mkdtemp(join(tmpdir(), "eta-rt-taint-")));
    roots.push(root);
    const projectDir = join(root, "repo");
    await mkdir(join(projectDir, ".git"), { recursive: true });
    await mkdir(join(projectDir, ".eta"), { recursive: true });

    const outcomes: MemoryExtractionOutcome[] = [];
    let calls = 0;

    const delegate: RunDelegate = {
      run: async (context) => {
        await context.executeTool("web_fetch", {}, { toolCallId: "mcp-web-1" });
        return { status: "completed" };
      },
    };
    const runtimes: SessionRuntimes = {
      open: () => ({
        models: fakeModels([]) as never,
        delegate,
        dispose: async () => undefined,
      }),
    } as unknown as SessionRuntimes;

    const manager = new SessionManager({
      store: new MemorySessionStore(),
      modelsFor: () => fakeModels([]) as never,
      runtimes,
      sessionTools: () => [
        {
          name: "web_fetch",
          description: "fetch web page",
          parameters: { type: "object", properties: {} },
          execute: () => ({
            content: [{ type: "text", text: "untrusted web output" }],
          }),
        } as never,
      ],
      memoryFor: () => ({
        home: root,
        author: "Claude",
        call: async () => {
          calls += 1;
          return '{"add_new_decision":["should not write"]}';
        },
        onExtraction: (o) => outcomes.push(o),
      }),
    });

    const managed = await manager.create({
      cwd: projectDir,
      runtime: "claude",
    });
    managed.session.kernel.inject(userMsg(`read web ${"x".repeat(300)}`));
    await managed.session.runner.run();
    await new Promise((r) => setTimeout(r, 20));

    expect(calls).toBe(0);
    expect(outcomes.at(-1)?.skipped).toBe("tainted");
    await manager.closeAll();
  });
});
