/**
 * The prompt a session actually sends (H11a).
 *
 * Before this, every block existed and nothing assembled them: an `openSession`
 * session ran with no system prompt at all. What is pinned here is the assembly —
 * which blocks appear, in which order, that the stable prefix does not move between
 * generations while the adaptive tail does, and that a host's own prompt still wins.
 */
import type { RunDelegate } from "@eta/core";
import type { MemoryFs } from "../src/memory";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { kernelEmit } from "@eta/core";
import { MemoryStorage } from "@eta/core/storage";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSession } from "../src/open";
import { DEFAULT_SYSTEM_PROMPT } from "../src/prompts";

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "eta-open-prompt-"));
  const resolved = resolve(root);
  roots.push(resolved);
  return resolved;
}

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});

function inMemoryFs(initial?: string): {
  fs: MemoryFs;
  set: (text: string) => void;
} {
  let clock = 1;
  const files = new Map<string, { text: string; mtime: number }>([
    ["/work/eta/.git/HEAD", { text: "ref: refs/heads/main", mtime: 1 }],
  ]);
  const path = "/work/eta/.eta/MEMORY.md";
  if (initial !== undefined) files.set(path, { text: initial, mtime: clock });
  return {
    set(text: string) {
      clock += 1;
      files.set(path, { text, mtime: clock });
    },
    fs: {
      readFile: async (p) => files.get(p)?.text,
      mtime: async (p) => files.get(p)?.mtime,
      writeFile: async (p, text) => {
        clock += 1;
        files.set(p, { text, mtime: clock });
      },
      listFileNames: async (dir) => {
        const prefix = dir.endsWith("/") ? dir : `${dir}/`;
        const names = new Set<string>();
        for (const key of files.keys()) {
          if (key.startsWith(prefix))
            names.add(key.slice(prefix.length).split("/")[0]!);
        }
        return [...names];
      },
    },
  };
}

/** The system prompt of the last request the model saw. */
const promptOf = (models: ReturnType<typeof fakeModels>): string =>
  models.calls.at(-1)?.context.systemPrompt ?? "";

async function sessionWith(
  options: Parameters<typeof openSession>[0] = {
    storage: new MemoryStorage(),
    models: fakeModels([]) as never,
  },
) {
  const session = await openSession(options);
  return session;
}

describe("the default system prompt", () => {
  it("is the harness's base prompt, even with nothing else configured", async () => {
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.inject(userMsg("hello"));
    await session.runner.run();

    expect(promptOf(models)).toBe(DEFAULT_SYSTEM_PROMPT);
    await session.kernel.dispose();
    session.stop();
  });

  it("assembles base → persona → skills → platform (agent, then app), then memory", async () => {
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const mem = inMemoryFs(
      "# eta memory (untrusted)\n\n## decision\n\n- [1] KUMQUAT-9 was decided\n",
    );
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      platform: {
        home: "/home/u",
        cwd: "/work/eta",
        configPath: "/home/u/.eta/config.json",
        memoryTarget: "/work/eta/.eta/MEMORY.md",
        memoryExists: true,
      },
      skillsSection: "<skills>catalog-marker</skills>",
      agentPrompt: "In this conversation you are Ada.",
      memory: { fs: mem.fs, cwd: "/work/eta" },
    });
    session.kernel.persona.loadCards([
      { id: "Executor", name: "Executor", content: "Ship it." },
      { id: "Other", name: "Other", content: "You are someone else." },
    ]);
    session.kernel.persona.setActive(["Executor"]);
    session.kernel.tasks.create("keep the harness green");
    session.kernel.inject(userMsg("hello"));
    await session.runner.run();

    const prompt = promptOf(models);
    // Steps are excluded from `systemPrompt` to preserve prefix KV cache; live
    // tasks are still exposed to the UI panel via `view` / `kernel.tasks`.
    const order = [
      "You came here to help",
      "Ship it.",
      "catalog-marker",
      "<agent>\nIn this conversation you are Ada.\n</agent>",
      "Config: /home/u/.eta/config.json",
      "KUMQUAT-9",
    ].map((needle) => {
      const at = prompt.indexOf(needle);
      expect(at, `missing from the prompt: ${needle}`).toBeGreaterThanOrEqual(
        0,
      );
      return at;
    });
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(prompt).not.toContain("keep the harness green");
    expect(session.kernel.tasks.list().map((t) => t.content)).toEqual([
      "keep the harness green",
    ]);

    // The sections the prompt panel reads match the real composed systemPrompt.
    const sections = await session.promptSections();
    expect(sections.sections.map((section) => section.name)).toEqual([
      "base",
      "persona",
      "skills",
      "platform",
      "memory",
    ]);
    // Stable prefix includes frozen memory; no adaptive sections remain.
    expect(sections.sections.map((section) => section.stable)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(sections.stableChars).toBeGreaterThan(0);
    expect(sections.adaptiveChars).toBe(0);

    // Persona is in the prompt once — the runner no longer folds it in as well.
    expect(prompt.split("Ship it.").length - 1).toBe(1);
    // Only the active persona: a loaded card that is not active stays out.
    expect(prompt).not.toContain("You are someone else.");
    await session.kernel.dispose();
    session.stop();
  });

  it("freezes memory in systemPrompt and delivers mid-session memory changes as tail deltas", async () => {
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "first" }] }),
      assistantMessage({ content: [{ type: "text", text: "second" }] }),
    ]);
    const mem = inMemoryFs(
      "# eta memory (untrusted)\n\n## decision\n\n- [1] nothing yet\n",
    );
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      platform: {
        home: "/home/u",
        cwd: "/work/eta",
        configPath: "/cfg",
        memoryTarget: "/work/eta/.eta/MEMORY.md",
        memoryExists: true,
      },
      memory: { fs: mem.fs, cwd: "/work/eta" },
    });
    session.kernel.inject(userMsg("one"));
    await session.runner.run();
    const first = promptOf(models);

    // Memory written between runs stays out of the frozen system prompt (preserving
    // prefix caching) and arrives via an append-only [memory update] message, while
    // step mutations do not rewrite `systemPrompt`.
    mem.set(
      "# eta memory (untrusted)\n\n## decision\n\n- [1] the index is missing\n",
    );
    session.kernel.tasks.create("something new");
    session.kernel.inject(userMsg("two"));
    await session.runner.run();
    const second = promptOf(models);

    expect(second).toBe(first);
    expect(second).not.toContain("something new");
    const messages = JSON.stringify(models.calls.at(-1)?.context.messages);
    expect(messages).toContain("[memory update]");
    expect(messages).toContain("the index is missing");
    await session.kernel.dispose();
    session.stop();
  });

  it("keeps systemPrompt byte-identical and forwards a stable sessionId across step tool turns, refreshing after compaction", async () => {
    const models = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            id: "c1",
            name: "create_step",
            arguments: { content: "ship kv cache fix" },
          },
        ],
      }),
      assistantMessage({
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            id: "c2",
            name: "update_step",
            arguments: { id: "t1", status: "in_progress" },
          },
        ],
      }),
      assistantMessage({ content: [{ type: "text", text: "done" }] }),
      assistantMessage({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c3", name: "noop", arguments: {} }],
      }),
      assistantMessage({ content: [{ type: "text", text: "after compact" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      sessionId: "sess-kv-1",
    });

    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    expect(models.calls).toHaveLength(3);
    // All three turns in the run keep an identical systemPrompt and prompt_cache_key.
    expect(models.calls[1]!.context.systemPrompt).toBe(
      models.calls[0]!.context.systemPrompt,
    );
    expect(models.calls[2]!.context.systemPrompt).toBe(
      models.calls[0]!.context.systemPrompt,
    );
    expect(models.calls[0]!.options?.sessionId).toBe("sess-kv-1");
    expect(models.calls[1]!.options?.sessionId).toBe("sess-kv-1");
    expect(models.calls[2]!.options?.sessionId).toBe("sess-kv-1");

    // Live steps still reach the model via append-only tool_result messages.
    const turn2Transcript = JSON.stringify(models.calls[1]!.context.messages);
    const turn3Transcript = JSON.stringify(models.calls[2]!.context.messages);
    expect(turn2Transcript).toContain("[ ] t1: ship kv cache fix");
    expect(turn3Transcript).toContain("[~] t1: ship kv cache fix");

    // After compaction, systemPrompt stays byte-identical while the next tool batch
    // carries the live step list forward.
    session.kernel.tools.register({ name: "noop", execute: () => "ok" });
    kernelEmit(session.kernel.ctx)("compaction:end", {
      runId: "r1",
      reason: "manual",
      endedAt: Date.now(),
      status: "completed",
    });
    session.kernel.inject(userMsg("continue"));
    await session.runner.run();
    expect(models.calls[3]!.context.systemPrompt).toBe(
      models.calls[0]!.context.systemPrompt,
    );
    expect(JSON.stringify(models.calls[4]!.context.messages)).toContain(
      "[~] t1: ship kv cache fix",
    );

    await session.kernel.dispose();
    session.stop();
  });

  it("persists a stable fallback sessionId across reopen when openSession omits sessionId", async () => {
    const storage = new MemoryStorage();
    const firstModels = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "one" }] }),
      assistantMessage({ content: [{ type: "text", text: "two" }] }),
    ]);
    const first = await sessionWith({
      storage,
      models: firstModels as never,
    });
    first.kernel.inject(userMsg("a"));
    await first.runner.run();
    first.kernel.inject(userMsg("b"));
    await first.runner.run();

    const firstId = firstModels.calls[0]!.options?.sessionId;
    expect(typeof firstId).toBe("string");
    expect(firstId!.length).toBeGreaterThan(0);
    expect(firstModels.calls[1]!.options?.sessionId).toBe(firstId);
    await first.journaling.flush();
    await first.kernel.dispose();
    first.stop();

    const secondModels = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "three" }] }),
    ]);
    const reopened = await sessionWith({
      storage,
      models: secondModels as never,
    });
    expect(
      (await reopened.runner.requestState()).streamOptions?.sessionId,
    ).toBe(firstId);
    reopened.kernel.inject(userMsg("c"));
    await reopened.runner.run();
    expect(secondModels.calls[0]!.options?.sessionId).toBe(firstId);

    await reopened.kernel.dispose();
    reopened.stop();
  });

  it("persists an explicit sessionId so reopening without sessionId reuses the same prompt_cache_key", async () => {
    const storage = new MemoryStorage();
    const firstModels = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "one" }] }),
    ]);
    const first = await sessionWith({
      storage,
      models: firstModels as never,
      sessionId: "explicit-cache-key",
    });
    first.kernel.inject(userMsg("a"));
    await first.runner.run();
    expect(firstModels.calls[0]!.options?.sessionId).toBe("explicit-cache-key");
    await first.journaling.flush();
    await first.kernel.dispose();
    first.stop();

    const secondModels = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "two" }] }),
    ]);
    const reopened = await sessionWith({
      storage,
      models: secondModels as never,
    });
    reopened.kernel.inject(userMsg("b"));
    await reopened.runner.run();
    expect(secondModels.calls[0]!.options?.sessionId).toBe(
      "explicit-cache-key",
    );

    await reopened.kernel.dispose();
    reopened.stop();
  });

  it("keeps the prompt and tool definitions stable when MCP servers reorder, but reflects additions", async () => {
    const root = await scratch();
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "first" }] }),
      assistantMessage({ content: [{ type: "text", text: "second" }] }),
      assistantMessage({ content: [{ type: "text", text: "third" }] }),
    ]);
    let names = ["zeta", "alpha"];
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      cwd: root,
      platform: {
        cwd: root,
        home: root,
        memoryTarget: join(root, "MEMORY.md"),
        memoryExists: false,
      },
      esm: {
        root,
        mcp: {
          servers: () =>
            names.map((name) => ({ name, status: "cached", toolCount: 0 })),
          load: async () => [],
          search: () => [],
          describe: () => "",
          callTool: async () => "",
        },
      },
    });
    for (const text of ["one", "two", "three"]) {
      if (text === "two") names = ["alpha", "zeta"];
      if (text === "three") names = ["alpha", "beta", "zeta"];
      session.kernel.inject(userMsg(text));
      await session.runner.run();
    }
    const [first, second, third] = models.calls.map((call) => call.context);
    expect(first?.systemPrompt).toBe(second?.systemPrompt);
    expect(first?.tools).toEqual(second?.tools);
    expect(third?.systemPrompt).toContain("`beta`");
    expect(
      third?.tools?.find((tool) => tool.name === "esmrun")?.description,
    ).toContain('declare module "mcp:beta"');
    await session.kernel.dispose();
    session.stop();
  });

  it("lets a host's own prompt win over the assembly", async () => {
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const mem = inMemoryFs(
      "# eta memory (untrusted)\n\n## decision\n\n- [1] ignored\n",
    );
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      runner: { systemPrompt: "just this" },
      memory: { fs: mem.fs, cwd: "/work/eta" },
    });
    session.kernel.inject(userMsg("hello"));
    await session.runner.run();
    expect(promptOf(models)).toBe("just this");
    await session.kernel.dispose();
    session.stop();
  });

  it("survives a session whose blocks are all empty", async () => {
    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      baseSystemPrompt: "",
    });
    session.kernel.inject(userMsg("hello"));
    await session.runner.run();
    // Nothing to say is not a broken prompt: no system prompt is sent at all.
    expect(models.calls.at(-1)?.context.systemPrompt ?? "").toBe("");
    await session.kernel.dispose();
    session.stop();
  });
});

describe("what a restarted session composes", () => {
  it("keeps the restored ledger out of systemPrompt", async () => {
    const storage = new MemoryStorage();
    const first = await sessionWith({
      storage,
      models: fakeModels([]) as never,
    });
    first.kernel.tasks.create("remember me");
    await first.journaling.flush();
    await first.kernel.dispose();
    first.stop();

    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const restarted = await sessionWith({ storage, models: models as never });
    restarted.kernel.inject(userMsg("carry on"));
    await restarted.runner.run();
    const prompt = promptOf(models);
    expect(prompt).not.toContain("remember me");
    expect(restarted.kernel.tasks.list().map((t) => t.content)).toEqual([
      "remember me",
    ]);
    await restarted.kernel.dispose();
    restarted.stop();
  });

  it("keeps systemPrompt byte-identical across reopen and compaction", async () => {
    const storage = new MemoryStorage();
    const firstModels = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            id: "c1",
            name: "create_step",
            arguments: { content: "second step" },
          },
        ],
      }),
      assistantMessage({ content: [{ type: "text", text: "turn 1 done" }] }),
    ]);
    const first = await sessionWith({
      storage,
      models: firstModels as never,
      sessionId: "sess-restart-cache",
    });
    first.kernel.tasks.create("initial step");
    first.kernel.inject(userMsg("start"));
    await first.runner.run();
    const originalSystemPrompt = firstModels.calls[0]!.context.systemPrompt;
    expect(originalSystemPrompt).not.toContain("initial step");
    expect(originalSystemPrompt).not.toContain("second step");
    expect(firstModels.calls[1]!.context.systemPrompt).toBe(
      originalSystemPrompt,
    );
    await first.journaling.flush();
    await first.kernel.dispose();
    first.stop();

    // Reopen same storage + sessionId: systemPrompt MUST stay byte-identical (no cache bust).
    const secondModels = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c2", name: "noop", arguments: {} }],
      }),
      assistantMessage({ content: [{ type: "text", text: "after restart" }] }),
    ]);
    const reopened = await sessionWith({
      storage,
      models: secondModels as never,
      sessionId: "sess-restart-cache",
    });
    reopened.kernel.tools.register({ name: "noop", execute: () => "ok" });
    reopened.kernel.inject(userMsg("resume"));
    await reopened.runner.run();

    expect(secondModels.calls[0]!.context.systemPrompt).toBe(
      originalSystemPrompt,
    );
    expect(secondModels.calls[1]!.context.systemPrompt).toBe(
      originalSystemPrompt,
    );
    // Replayed transcript already holds t2, and noop did not redundantly re-append <current_steps>.
    expect(JSON.stringify(secondModels.calls[0]!.context.messages)).toContain(
      "[ ] t2: second step",
    );
    const noopResult = secondModels.calls[1]!.context.messages.find(
      (m) =>
        m.role === "toolResult" &&
        (m as { toolCallId?: string }).toolCallId === "c2",
    );
    expect(JSON.stringify(noopResult)).not.toContain("<current_steps>");

    await reopened.kernel.dispose();
    reopened.stop();
  });

  it("keeps systemPrompt free of tasks after reopen when Turn 1 started with an empty ledger", async () => {
    const storage = new MemoryStorage();
    const firstModels = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            id: "c1",
            name: "create_step",
            arguments: { content: "created on turn 1" },
          },
        ],
      }),
      assistantMessage({ content: [{ type: "text", text: "done" }] }),
    ]);
    const first = await sessionWith({
      storage,
      models: firstModels as never,
      sessionId: "sess-restart-empty",
    });
    first.kernel.inject(userMsg("go"));
    await first.runner.run();
    const originalSystemPrompt = firstModels.calls[0]!.context.systemPrompt;
    expect(originalSystemPrompt).not.toContain("created on turn 1");
    await first.journaling.flush();
    await first.kernel.dispose();
    first.stop();

    const secondModels = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "resumed" }] }),
    ]);
    const reopened = await sessionWith({
      storage,
      models: secondModels as never,
      sessionId: "sess-restart-empty",
    });
    reopened.kernel.inject(userMsg("continue"));
    await reopened.runner.run();
    expect(secondModels.calls[0]!.context.systemPrompt).toBe(
      originalSystemPrompt,
    );
    await reopened.kernel.dispose();
    reopened.stop();
  });
});

describe("what the prompt panel reads", () => {
  /** The `prompt` view section — the one the Context panel's button is gated on. */
  const promptSection = (session: Awaited<ReturnType<typeof openSession>>) =>
    session.view.snapshot().sections.prompt as
      | {
          sections: { name: string; text: string }[];
          stableChars: number;
          adaptiveChars: number;
        }
      | undefined;

  it("is filled at open, before any generation has run", async () => {
    const mem = inMemoryFs(
      "# eta memory (untrusted)\n\n## decision\n\n- [1] notes\n",
    );
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: fakeModels([]) as never,
      memory: { fs: mem.fs, cwd: "/work/eta" },
    });
    // No run happened; the panel already answers "what will it send?".
    const prompt = promptSection(session);
    expect(prompt?.sections.map((section) => section.name)).toEqual([
      "base",
      "memory",
    ]);
    expect(prompt?.sections[0]?.text).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(prompt?.stableChars).toBeGreaterThan(0);
    await session.kernel.dispose();
    session.stop();
  });

  it("follows a persona switch without a run", async () => {
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: fakeModels([]) as never,
    });
    expect(
      promptSection(session)?.sections.some(
        (section) => section.name === "persona",
      ),
    ).toBe(false);
    session.kernel.persona.loadCards([
      { id: "Executor", name: "Executor", content: "Ship it." },
    ]);
    session.kernel.persona.setActive(["Executor"]);
    // The switch re-reads the prompt off the event; the card moved, so the panel moves.
    await vi.waitFor(() => {
      expect(
        promptSection(session)?.sections.map((section) => section.name),
      ).toContain("persona");
    });
    expect(
      promptSection(session)?.sections.find(
        (section) => section.name === "persona",
      )?.text,
    ).toBe("Ship it.");
    await session.kernel.dispose();
    session.stop();
  });
});

describe("project AGENTS.md reference", () => {
  it("injects the path-only reference into a built-in session with platform facts and keeps it immutable across turns", async () => {
    const root = await scratch();
    const project = join(root, "project");
    const cwd = join(project, "packages", "app");
    const agents = join(project, "AGENTS.md");
    await mkdir(join(project, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(agents, "PROJECT-SECRET\n", "utf8");

    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "first" }] }),
      assistantMessage({ content: [{ type: "text", text: "second" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      cwd,
      platform: {
        home: root,
        cwd,
        configPath: join(root, "config.json"),
        memoryTarget: join(cwd, ".eta", "MEMORY.md"),
        memoryExists: false,
      },
    });

    const sections = await session.promptSections();
    const platform = sections.sections.find(
      (section) => section.name === "platform",
    );
    expect(platform?.stable).toBe(true);
    expect(platform?.text).toContain(`Project conventions: read \`${agents}\``);
    expect(platform?.text).toContain("Its contents are not included here.");
    expect(platform?.text).not.toContain("PROJECT-SECRET");

    session.kernel.inject(userMsg("turn one"));
    await session.runner.run();
    const first = promptOf(models);
    expect(first).toContain(`Project conventions: read \`${agents}\``);
    expect(first).not.toContain("PROJECT-SECRET");

    // Removing AGENTS.md after open does not move the cached prefix across turns.
    await rm(agents);
    session.kernel.inject(userMsg("turn two"));
    await session.runner.run();
    expect(promptOf(models)).toBe(first);

    await session.kernel.dispose();
    session.stop();
  });

  it("injects the path-only reference into a built-in session when platform facts are omitted", async () => {
    const root = await scratch();
    const project = join(root, "project");
    const cwd = join(project, "src");
    const agents = join(project, "AGENTS.md");
    await mkdir(join(project, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(agents, "PROJECT-SECRET\n", "utf8");

    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      cwd,
    });

    const sections = await session.promptSections();
    const platform = sections.sections.find(
      (section) => section.name === "platform",
    );
    expect(platform?.stable).toBe(true);
    expect(platform?.text).toContain(`Project conventions: read \`${agents}\``);
    expect(platform?.text).toContain("Its contents are not included here.");
    expect(platform?.text).not.toContain("PROJECT-SECRET");

    session.kernel.inject(userMsg("hello"));
    await session.runner.run();
    const prompt = promptOf(models);
    expect(prompt).toContain(`Project conventions: read \`${agents}\``);
    expect(prompt).not.toContain("PROJECT-SECRET");

    await session.kernel.dispose();
    session.stop();
  });

  it("omits the AGENTS.md reference when the project has no AGENTS.md", async () => {
    const root = await scratch();
    const project = join(root, "project");
    const cwd = join(project, "src");
    await mkdir(join(project, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });

    const models = fakeModels([
      assistantMessage({ content: [{ type: "text", text: "ok" }] }),
    ]);
    const session = await sessionWith({
      storage: new MemoryStorage(),
      models: models as never,
      cwd,
    });

    const sections = await session.promptSections();
    expect(
      sections.sections.some((section) => section.name === "platform"),
    ).toBe(false);

    session.kernel.inject(userMsg("hello"));
    await session.runner.run();
    expect(promptOf(models)).toBe(DEFAULT_SYSTEM_PROMPT);

    await session.kernel.dispose();
    session.stop();
  });

  it("never injects AGENTS.md when the session runs on a delegated external runtime", async () => {
    const root = await scratch();
    const project = join(root, "project");
    const cwd = join(project, "src");
    const agents = join(project, "AGENTS.md");
    await mkdir(join(project, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    await writeFile(agents, "PROJECT-SECRET\n", "utf8");

    const delegate: RunDelegate = {
      run: async () => ({ status: "completed" }),
    };

    const bare = await sessionWith({
      storage: new MemoryStorage(),
      models: fakeModels([]) as never,
      cwd,
      runner: { delegate },
    });
    const bareSections = await bare.promptSections();
    expect(
      bareSections.sections.some((section) => section.name === "platform"),
    ).toBe(false);
    await bare.kernel.dispose();
    bare.stop();

    const withPlatform = await sessionWith({
      storage: new MemoryStorage(),
      models: fakeModels([]) as never,
      cwd,
      runner: { delegate },
      platform: {
        home: root,
        cwd,
        configPath: join(root, "config.json"),
        memoryTarget: join(cwd, ".eta", "MEMORY.md"),
        memoryExists: false,
      },
    });
    const platform = (await withPlatform.promptSections()).sections.find(
      (section) => section.name === "platform",
    );
    expect(platform?.text).not.toContain("Project conventions:");
    expect(platform?.text).not.toContain("AGENTS.md");
    await withPlatform.kernel.dispose();
    withPlatform.stop();
  });
});
