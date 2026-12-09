/**
 * The host's tools in a session an external runtime answers in.
 *
 * The runtime has its own files, shell and memory, so the session gets none of eta's. But the
 * host's own tools (publish_artifact, which packs a directory) still run on eta's side, through
 * the delegate's `executeTool`, and they find the session's directory through their own cwd.
 * What these pin: such a tool is reachable from the runtime, handed the call it asked for, and
 * the session still has no read/write/edit/bash.
 */
import type { KernelTool, RunDelegate, ToolCallInfo } from "@eta/core";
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

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function until(
  predicate: () => boolean,
  timeoutMs = 3_000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs)
      throw new Error("timed out waiting for the run");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A host tool that records the call it was given. */
function probe(seen: unknown[]): KernelTool {
  return {
    name: "probe",
    description: "the probe tool",
    parameters: { type: "object", properties: {} },
    execute: (_args: unknown, call: ToolCallInfo) => {
      seen.push(call);
      return { content: [{ type: "text", text: "probed" }] };
    },
  } as KernelTool;
}

/** A runtime whose every run calls the host's `probe` tool once, as an MCP call would. */
function runtimes(): { runtimes: SessionRuntimes; results: unknown[] } {
  const results: unknown[] = [];
  const delegate: RunDelegate = {
    run: async (context) => {
      results.push(
        await context.executeTool("probe", {}, { toolCallId: "mcp-1" }),
      );
      return { status: "completed" };
    },
  };
  return {
    runtimes: {
      open: () => ({
        models: fakeModels([]) as never,
        delegate,
        dispose: async () => undefined,
      }),
    } as unknown as SessionRuntimes,
    results,
  };
}

describe("a session on an external runtime", () => {
  it.each(["claude", "codex"] as const)(
    "does not inject AGENTS.md or project conventions into %s runtime prompts",
    async (runtime) => {
      const root = resolve(
        await mkdtemp(join(tmpdir(), "eta-runtime-agents-")),
      );
      roots.push(root);
      const project = join(root, "project");
      const cwd = join(project, "src");
      const agents = join(project, "AGENTS.md");
      const configPath = join(root, "config.json");
      await mkdir(join(project, ".git"), { recursive: true });
      await mkdir(cwd, { recursive: true });
      await writeFile(agents, "PROJECT-SECRET\n", "utf8");

      const prompts: (string | undefined)[] = [];
      const hosted: SessionRuntimes = {
        open: (input) => {
          prompts.push(input.agentPrompt());
          return {
            models: fakeModels([]) as never,
            delegate: {
              run: async () => ({ status: "completed" }),
            } as RunDelegate,
            dispose: async () => undefined,
          };
        },
      };

      // With host platform facts: runtime platform block is rendered, without AGENTS.md.
      const withPlatform = new SessionManager({
        store: new MemorySessionStore(),
        modelsFor: () => fakeModels([]) as never,
        runtimes: hosted,
        platformFor: (meta) => ({
          configDir: join(root, ".eta"),
          personaDirs: [join(root, ".eta", "persona")],
          cwd: meta.cwd,
          configPath,
          sessionDir: join(root, "sessions", meta.id),
          memoryTarget: join(meta.cwd, ".eta", "MEMORY.md"),
          memoryExists: false,
        }),
      });
      const withFacts = await withPlatform.create({ cwd, runtime });
      const withFactsPrompt = prompts.at(-1);
      expect(withFactsPrompt).toContain("<platform>");
      expect(withFactsPrompt).toContain(configPath);
      expect(withFactsPrompt).not.toContain("Project conventions");
      expect(withFactsPrompt).not.toContain("AGENTS.md");
      expect(withFactsPrompt).not.toContain("PROJECT-SECRET");
      const withFactsSections = await withFacts.session.promptSections();
      expect(
        withFactsSections.sections.map((section) => section.text).join("\n"),
      ).not.toContain("AGENTS.md");
      await withPlatform.closeAll();

      // Without platform facts: nothing is injected into agentPrompt() either.
      const bare = new SessionManager({
        store: new MemorySessionStore(),
        modelsFor: () => fakeModels([]) as never,
        runtimes: hosted,
      });
      const withoutFacts = await bare.create({ cwd, runtime });
      const barePrompt = prompts.at(-1);
      expect(barePrompt).toBeUndefined();
      const bareSections = await withoutFacts.session.promptSections();
      expect(
        bareSections.sections.map((section) => section.text).join("\n"),
      ).not.toContain("AGENTS.md");
      await bare.closeAll();
    },
  );

  it("runs the host's tools, and installs none of eta's file tools", async () => {
    const seen: unknown[] = [];
    const { runtimes: hosted, results } = runtimes();
    const sessions = new SessionManager({
      store: new MemorySessionStore(),
      modelsFor: () => fakeModels([]) as never,
      sessionTools: () => [probe(seen)],
      runtimes: hosted,
    });
    const { session } = await sessions.create({
      cwd: "/work",
      runtime: "claude",
    });
    for (const name of ["read", "write", "edit", "bash"])
      expect(session.kernel.tools.get(name)).toBeUndefined();
    expect(session.kernel.tools.get("probe")).toBeDefined();

    session.kernel.inject(userMsg("publish it"));
    await until(() => results.length === 1);
    await until(() => !session.runner.running);
    session.kernel.inject(userMsg("again"));
    await until(() => results.length === 2);

    expect(seen).toHaveLength(2);
    expect(JSON.stringify(results[0])).toContain("probed");
    await sessions.closeAll();
  });

  it("without a host tool table, the session has neither eta's tools nor the host's", async () => {
    const { runtimes: hosted, results } = runtimes();
    const sessions = new SessionManager({
      store: new MemorySessionStore(),
      modelsFor: () => fakeModels([]) as never,
      runtimes: hosted,
    });
    const { session } = await sessions.create({
      cwd: "/work",
      runtime: "claude",
    });
    expect(session.kernel.tools.get("bash")).toBeUndefined();
    expect(session.kernel.tools.get("probe")).toBeUndefined();
    session.kernel.inject(userMsg("publish it"));
    await until(() => results.length === 1);
    // The runtime called a tool nobody registered: it is told so, and the session carries on.
    expect(JSON.stringify(results[0])).toContain("unknown tool");
    await sessions.closeAll();
  });
});
