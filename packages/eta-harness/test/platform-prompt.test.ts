/**
 * The platform briefing (ported from eta-agent's `test/platform-prompt.test.ts`).
 *
 * The briefing is what makes an agent able to change its own setup instead of
 * asking where things go, so what it must contain is the *paths and rules*: the
 * config it may read but not leak, the persona card convention, and — because the
 * action differs — the memory line for a project that already has a note and one
 * that does not.
 */
import { describe, expect, it } from "vitest";
import {
  renderPlatformBlock,
  renderRuntimePlatformBlock,
} from "../src/prompts/platform";

const base = {
  cwd: "/work/0xts",
  home: "/home/lemon",
  configPath: "/home/lemon/.eta/config.json",
  memoryTarget: "/work/0xts/.eta/MEMORY.md",
};

describe("the platform briefing", () => {
  it("tells the agent where the app keeps its own files", () => {
    const text = renderPlatformBlock({
      ...base,
      sessionDir: "/home/lemon/.eta/sessions/eta-1",
      memoryExists: false,
    });
    expect(text.startsWith("<platform>")).toBe(true);
    expect(text.endsWith("</platform>")).toBe(true);
    expect(text).toContain("/home/lemon/.eta/config.json");
    // Headers and keys are the parts the agent is likely to need, and the ones
    // it must not paste back.
    expect(text).toContain("`headers`");
    expect(text).toContain("secrets");
    expect(text).toContain("/home/lemon/.eta/sessions/eta-1");
    // The journal is the app's format: an agent that understood it might edit it.
    expect(text).toContain("journal.jsonl");
    expect(text).toContain("hand-editing it is not a supported operation");
  });

  it("leaves the config line out on a machine with no config of its own (a daemon)", () => {
    const { configPath: _, ...daemon } = base;
    const text = renderPlatformBlock({
      ...daemon,
      sessionDir: "/home/lemon/.eta-daemon/sessions/eta-1",
      memoryExists: false,
      realm: true,
    });
    expect(text).not.toContain("Config:");
    expect(text).toContain("/home/lemon/.eta-daemon/sessions/eta-1");
    expect(text).toContain("`esmrun`");
  });

  it("says how a persona card is written, and that it needs no restart", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: true });
    expect(text).toContain("<id>.persona.md");
    expect(text).toContain("/home/lemon/.eta/persona");
    expect(text).toContain("/work/0xts/.eta/persona");
    expect(text).toContain("without a restart");
  });

  it("points at the memory file when the project already has one", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: true });
    expect(text).toContain("/work/0xts/.eta/MEMORY.md");
    expect(text).toContain("frozen snapshot");
    expect(text).toContain("memory_read");
    expect(text).toContain("memory_write");
    expect(text).not.toContain("nothing has been remembered");
  });

  it("tells the agent how layered memory works when the project has none", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: false });
    expect(text).toContain("nothing has been remembered");
    expect(text).toContain("memory_write");
    expect(text).toContain("MEMORY.md");
    // The rule, not just the instruction: the nearest one up the tree is loaded.
    expect(text).toContain("nearest .eta/MEMORY.md up the tree");
  });

  it("points at the project's AGENTS.md without injecting it", () => {
    const text = renderPlatformBlock({
      ...base,
      agentsFile: "/work/0xts/AGENTS.md",
      memoryExists: true,
    });
    expect(text).toContain(
      "\n\nProject conventions: read `/work/0xts/AGENTS.md` before starting work and whenever it is relevant. Its contents are not included here.\n\n",
    );
  });

  it("leaves the AGENTS.md reference out when there is no file", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: true });
    expect(text).not.toContain("Project conventions:");
    expect(text).not.toContain("AGENTS.md");
  });

  it("leaves the session directory out when nothing is persisted", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: true });
    expect(text).not.toContain("journal.jsonl");
  });

  it("does not unconditionally advertise web_search in the realm briefing", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      realm: true,
      tools: ["esmrun", "draft_task", "mention", "publish_artifact"],
    });
    expect(text).toContain(
      "so a workflow can call `mention` or `publish_artifact` from code",
    );
    expect(text).not.toContain("web_search");
  });
});

describe("the board rules an eta session reads", () => {
  it("shares the direct work, proposal and creation rules across conversation runtimes", () => {
    const tools = ["draft_task", "create_task"];
    for (const text of [
      renderPlatformBlock({ ...base, memoryExists: true, tools }),
      renderRuntimePlatformBlock({ tools }),
    ]) {
      expect(text).toContain(
        "work directly in this conversation and workspace",
      );
      expect(text).toContain("edits, builds, tests and multiple tool calls");
      expect(text).toContain("one draft covering all phases");
      expect(text).toContain("Do not edit files or create tasks in that turn");
      expect(text).toContain(
        "use `create_task` directly without a draft or further confirmation",
      );
      expect(text).toContain("Infer a missing title");
      expect(text).toContain("status: backlog");
      expect(text).not.toContain("draft first");
    }
  });

  it("does not advertise creation to a member who can only propose tasks", () => {
    const tools = ["draft_task"];
    for (const text of [
      renderPlatformBlock({ ...base, memoryExists: true, tools }),
      renderRuntimePlatformBlock({ tools }),
    ]) {
      expect(text).toContain("Use `draft_task`");
      expect(text).not.toMatch(/create_task|update_task|comment_task/);
    }
  });

  it("omits board-tool guidance when tools omit board tools (e.g. Captain)", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      realm: true,
      tools: [
        "esmrun",
        "control_task",
        "dispatch_task",
        "mention",
        "web_search",
      ],
    });
    expect(text).toContain("`create_step`");
    expect(text).not.toContain("A step and a task are two different things");
    for (const token of [
      "work directly in this conversation",
      "draft_task",
      "create_task",
      "update_task",
      "comment_task",
      "finish_task",
      "wake: false",
      "round-robining",
      "isolated session and worktree",
    ])
      expect(text).not.toContain(token);
  });

  it("gates board-tool guidance to the conversation board tools actually present", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      tools: ["draft_task", "create_task", "update_task", "comment_task"],
    });
    expect(text).toContain(
      "- A task lives on the board beyond this conversation and runs in its own session. `create_task` puts one there; `update_task` and `comment_task` act on it.\n",
    );
    expect(text).toContain("`draft_task`");
    expect(text).toContain("`wake: false`");
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).toContain("capability, specialty, and model fit");
    expect(text).toContain("not by load-balancing, round-robining");
    expect(text).toContain(
      "Serial dependency chains and stacked PRs should normally stay with a single best-fit owner",
    );
    expect(text).not.toContain("finish_task");
  });

  it("omits draft_task and create_task instructions in a task-run toolset", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      realm: true,
      tools: ["esmrun", "update_task", "comment_task", "finish_task"],
    });
    expect(text).toContain(
      "- A task lives on the board beyond this conversation and runs in its own session. `update_task`, `comment_task` and `finish_task` act on it.\n",
    );
    expect(text).toContain("`wake: false`");
    expect(text).not.toContain("work directly in this conversation");
    expect(text).not.toContain("draft_task");
    expect(text).not.toContain("create_task");
    expect(text).not.toContain("round-robining");
  });

  it("includes parallel per-agent assignee guidance in a task-run toolset with create_subtask", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      tools: ["update_task", "comment_task", "finish_task", "create_subtask"],
    });
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).toContain("not by load-balancing, round-robining");
    expect(text).toContain(
      "Serial dependency chains and stacked PRs should normally stay with a single best-fit owner",
    );
    expect(text).not.toContain("draft_task");
    expect(text).not.toContain("create_task");
  });

  it("omits the wake: false commenting note when comment_task is absent", () => {
    const text = renderPlatformBlock({
      ...base,
      memoryExists: true,
      tools: ["draft_task", "create_task"],
    });
    expect(text).toContain("`create_task` puts one there.\n");
    expect(text).toContain("`draft_task`");
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).not.toContain("comment_task");
    expect(text).not.toContain("update_task");
    expect(text).not.toContain("finish_task");
    expect(text).not.toContain("wake: false");
  });

  it("includes parallel per-agent assignee guidance when tools are omitted", () => {
    const text = renderPlatformBlock({ ...base, memoryExists: true });
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).toContain("capability, specialty, and model fit");
    expect(text).toContain("avoiding an agent that already has a running task");
    expect(text).toContain(
      "Serial dependency chains and stacked PRs should normally stay with a single best-fit owner",
    );
  });
});

describe("the runtime briefing", () => {
  const paths = {
    configPath: base.configPath,
    sessionDir: "/home/lemon/.eta/sessions/eta-1",
  };

  it("explains how a conversation member can find the board tools and choose an assignee", () => {
    const text = renderRuntimePlatformBlock({
      ...paths,
      tools: ["draft_task", "comment_task"],
    });
    expect(text.startsWith("<platform>")).toBe(true);
    expect(text.endsWith("</platform>")).toBe(true);
    expect(text).toContain(base.configPath);
    expect(text).toContain(paths.sessionDir);
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).toContain("capability, specialty, and model fit");
    expect(text).toContain("not by load-balancing, round-robining");
    expect(text).toContain(
      "Serial dependency chains and stacked PRs should normally stay with a single best-fit owner",
    );
    expect(text).toContain("mcp__eta__draft_task");
  });

  it("says nothing of steps, memory, personas or loops", () => {
    const text = renderRuntimePlatformBlock({
      configPath: base.configPath,
      tools: ["draft_task", "comment_task"],
    });
    for (const word of ["step", "memory", "persona", "loop"])
      expect(text.toLowerCase()).not.toContain(word);
  });

  it("tells a session that is working on a task that it needs no draft", () => {
    const text = renderRuntimePlatformBlock({
      ...paths,
      tools: ["comment_task", "finish_task"],
    });
    expect(text).toContain("This session is one of those");
    expect(text).not.toContain("draft_task");
    expect(text).not.toContain("create_task");
    expect(text).not.toContain("round-robining");
  });

  it("includes parallel per-agent assignee guidance for a task session with create_subtask", () => {
    const text = renderRuntimePlatformBlock({
      ...paths,
      tools: ["comment_task", "finish_task", "create_subtask"],
    });
    expect(text).toContain("This session is one of those");
    expect(text).toContain("isolated session and worktree");
    expect(text).toContain(
      "a single agent can run multiple tasks concurrently in parallel",
    );
    expect(text).toContain("not by load-balancing, round-robining");
    expect(text).not.toContain("draft_task");
    expect(text).not.toContain("create_task");
  });

  it("leaves the board out of a session that has no board tools", () => {
    const text = renderRuntimePlatformBlock({
      ...paths,
      tools: ["web_search"],
    });
    expect(text).toContain(base.configPath);
    expect(text).not.toContain("board");
    expect(text).not.toContain("round-robining");
  });

  it("does not include AGENTS.md or project conventions", () => {
    const text = renderRuntimePlatformBlock({
      ...paths,
      tools: ["draft_task", "comment_task"],
    });
    expect(text).not.toContain("Project conventions:");
    expect(text).not.toContain("AGENTS.md");
  });

  it("renders nothing when it has nothing to say", () => {
    expect(renderRuntimePlatformBlock({ tools: [] })).toBe("");
  });
});

describe("host-supplied platform facts", () => {
  it("uses the supplied remote home verbatim without substituting the process home", () => {
    const text = renderPlatformBlock({
      ...base,
      home: "/remote/home",
      cwd: "/remote/work",
      memoryTarget: "/remote/work/.eta/MEMORY.md",
      memoryExists: false,
    });
    expect(text).toContain("/remote/home/.eta/persona");
    expect(text).toContain("/remote/work/.eta/persona");
    expect(text).toContain("/remote/work/.eta/MEMORY.md");
    expect(text).not.toContain(`${base.home}/.eta/persona`);
    expect(text).toContain(base.configPath);
  });
});

describe("the artifact paragraph", () => {
  const eta = { ...base, memoryExists: true };
  const runtime = { configPath: base.configPath };
  const decide =
    "Anything that needs the user's decision or answer is also in the reply itself: each open question, its options and your recommendation.";

  it("tells an eta session with publish_artifact to report in an artifact and decide in the reply", () => {
    const text = renderPlatformBlock({
      ...eta,
      tools: ["publish_artifact", "draft_task"],
    });
    expect(text).toContain("Artifacts are how you report:");
    expect(text).toContain(decide);
    expect(text).toContain("`artifactId`, never a second artifact");
    expect(text).not.toContain("finish_task` summary");
  });

  it("tells a runtime session with publish_artifact the same, in the same words", () => {
    const text = renderRuntimePlatformBlock({
      ...runtime,
      tools: ["publish_artifact", "draft_task"],
    });
    expect(text).toContain("Artifacts are how you report:");
    expect(text).toContain(decide);
    expect(text.endsWith("</platform>")).toBe(true);
  });

  it("puts the decisions of a task in the finish_task summary", () => {
    for (const text of [
      renderPlatformBlock({
        ...eta,
        tools: ["publish_artifact", "finish_task"],
      }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["publish_artifact", "comment_task", "finish_task"],
      }),
    ])
      expect(text).toContain(
        "the report is an artifact on the task, and the `finish_task` summary carries the decisions",
      );
  });

  it("is left out of a session without publish_artifact", () => {
    for (const text of [
      renderPlatformBlock(eta),
      renderPlatformBlock({ ...eta, tools: ["draft_task", "finish_task"] }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["draft_task", "finish_task"],
      }),
    ]) {
      expect(text).not.toContain("artifact");
      expect(text).not.toContain("publish_artifact");
    }
  });

  it("is enough on its own for a runtime session to get a block", () => {
    const text = renderRuntimePlatformBlock({ tools: ["publish_artifact"] });
    expect(text.startsWith("<platform>")).toBe(true);
    expect(text).toContain("Artifacts are how you report:");
  });
});

describe("the wait_external paragraph", () => {
  const eta = { ...base, memoryExists: true };
  const runtime = { configPath: base.configPath };

  it("tells both eta and runtime sessions with wait_external to release the slot instead of polling", () => {
    for (const text of [
      renderPlatformBlock({
        ...eta,
        tools: ["wait_external", "finish_task"],
      }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["comment_task", "finish_task", "wait_external"],
      }),
    ]) {
      expect(text).toContain("Waiting on external state (`wait_external`):");
      expect(text).toContain("mcp__eta__wait_external");
      expect(text).toContain("gh run watch");
      expect(text).toContain("gh pr checks --watch");
      expect(text).toContain("`schedule`/timer");
      expect(text).toContain("`summary`");
      expect(text).toContain("`watch`");
      expect(text).toContain("without calling `finish_task`");
      expect(text).toContain("not an external wait");
    }
  });

  it("is left out of sessions without wait_for or wait_external", () => {
    for (const text of [
      renderPlatformBlock(eta),
      renderPlatformBlock({ ...eta, tools: ["draft_task", "finish_task"] }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["draft_task", "comment_task"],
      }),
    ]) {
      expect(text).not.toContain("wait_for");
      expect(text).not.toContain("wait_external");
      expect(text).not.toContain("Waiting on external state");
      expect(text).not.toContain("Waiting on time, external state, or events");
    }
  });

  it("is enough on its own for a runtime session to get a block", () => {
    const taskText = renderRuntimePlatformBlock({ tools: ["wait_external"] });
    expect(taskText.startsWith("<platform>")).toBe(true);
    expect(taskText.endsWith("</platform>")).toBe(true);
    expect(taskText).toContain("Waiting on external state (`wait_external`):");

    const chatText = renderRuntimePlatformBlock({ tools: ["wait_for"] });
    expect(chatText.startsWith("<platform>")).toBe(true);
    expect(chatText.endsWith("</platform>")).toBe(true);
    expect(chatText).toContain(
      "Waiting on time, external state, or events (`wait_for`):",
    );
  });

  it("renders non-blocking conversation wait_for guidance with three primitives and draft_routine boundary", () => {
    for (const text of [
      renderPlatformBlock({
        ...eta,
        tools: ["wait_for", "list_watches", "cancel_watch"],
      }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: [
          "draft_task",
          "draft_routine",
          "wait_for",
          "list_watches",
          "cancel_watch",
        ],
      }),
    ]) {
      expect(text).toContain(
        "Waiting on time, external state, or events (`wait_for`):",
      );
      expect(text).toContain("mcp__eta__wait_for");
      expect(text).toContain("non-blocking");
      expect(text).toContain("timer");
      expect(text).toContain("delaySeconds");
      expect(text).toContain("wakeAt");
      expect(text).toContain("declarative");
      expect(text).toContain("esm");
      expect(text).toContain("event");
      expect(text).toContain("task_status");
      expect(text).toContain("reply");
      expect(text).toContain("draft_routine");
      expect(text).toContain("one-shot");
      expect(text).toContain("recurring");
      expect(text).toContain("dedupeKey");
      expect(text).toContain("notifyOnTimeout");
      expect(text).toContain("list_watches");
      expect(text).toContain("cancel_watch");
      expect(text).not.toContain("wait_external");
      expect(text).not.toContain("without calling `finish_task`");
    }
  });
});

describe("the Eta Platform section", () => {
  const eta = { ...base, memoryExists: true };
  const runtime = { configPath: base.configPath };
  const etaPlatform = {
    baseline: [
      "Always active in Eta sessions; read detailed skill files on demand.",
    ],
    skills: [
      {
        name: "artifact-report",
        description: "Read only when creating an HTML report artifact.",
        location: "/override/skills/artifact-report/SKILL.md",
      },
    ],
  };

  it("renders concise baseline rules and dynamic skill manifest in both eta and runtime prompts without body bloat", () => {
    for (const text of [
      renderPlatformBlock({ ...eta, etaPlatform }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["publish_artifact"],
        etaPlatform,
      }),
    ]) {
      expect(text).toContain("Eta Platform (built-in plugin `eta-platform`):");
      expect(text).toContain(
        "- Always active in Eta sessions; read detailed skill files on demand.",
      );
      expect(text).toContain("`artifact-report`");
      expect(text).toContain("/override/skills/artifact-report/SKILL.md");
      expect(text).toContain(
        "Read only when creating an HTML report artifact.",
      );
      expect(text).not.toContain("grid-template-columns");
      expect(text.endsWith("</platform>")).toBe(true);
    }
  });

  it("omits location when absent (e.g. remote daemon) and omits section when etaPlatform is empty or absent", () => {
    const remoteText = renderRuntimePlatformBlock({
      tools: [],
      etaPlatform: {
        baseline: ["Baseline rule."],
        skills: [
          {
            name: "artifact-report",
            description: "Report formatting rules.",
          },
        ],
      },
    });
    expect(remoteText.startsWith("<platform>")).toBe(true);
    expect(remoteText).toContain(
      "- `artifact-report`: Report formatting rules.",
    );
    expect(remoteText).not.toContain("(`");

    expect(renderPlatformBlock(eta)).not.toContain("Eta Platform");
    expect(renderRuntimePlatformBlock({ tools: [] })).toBe("");
    expect(
      renderRuntimePlatformBlock({
        tools: [],
        etaPlatform: { baseline: ["   "], skills: [] },
      }),
    ).toBe("");
  });
});

describe("native Markdown UI blocks guidance", () => {
  const eta = { ...base, memoryExists: true };
  const runtime = { configPath: base.configPath };

  it("documents plot, diff, metrics/cards, and :::tabs in both eta and runtime blocks", () => {
    for (const text of [
      renderPlatformBlock({
        ...eta,
        tools: ["show_html", "publish_artifact"],
      }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["show_html", "publish_artifact"],
      }),
    ]) {
      expect(text).toContain("Native UI blocks in Markdown");
      expect(text).toContain('```plot type="bar|line|area|pie|donut"');
      expect(text).toContain('```diff path="src/app.ts" collapsed');
      expect(text).toContain("```metrics columns=3");
      expect(text).toContain("```cards");
      expect(text).toContain(":::tabs");
      expect(text).toContain(":::tab[Label]");
      expect(text).toContain("`show_html`");
      expect(text).toContain("`publish_artifact`");
      expect(text).not.toContain("show_widget");
    }
  });

  it("gates show_html and publish_artifact mentions on tools present", () => {
    const bare = renderRuntimePlatformBlock({
      ...runtime,
      tools: ["web_search"],
    });
    expect(bare).toContain("Native UI blocks in Markdown");
    expect(bare).not.toContain("show_html");
    expect(bare).not.toContain("publish_artifact");
    expect(bare).not.toContain("artifact");

    const showHtmlOnly = renderRuntimePlatformBlock({ tools: ["show_html"] });
    expect(showHtmlOnly.startsWith("<platform>")).toBe(true);
    expect(showHtmlOnly).toContain("`show_html`");
    expect(showHtmlOnly).not.toContain("publish_artifact");
  });
});

describe("group mention guidance", () => {
  const eta = { ...base, memoryExists: true };
  const runtime = { configPath: base.configPath };

  it("explains in both eta and external-runtime prompts that plain-text @Name does not wake anyone and to call mention", () => {
    for (const text of [
      renderPlatformBlock({ ...eta, tools: ["mention", "draft_task"] }),
      renderRuntimePlatformBlock({
        ...runtime,
        tools: ["mention", "draft_task"],
      }),
    ]) {
      expect(text).toContain(
        "Writing `@Name` in plain reply text does not wake anyone",
      );
      expect(text).toContain("`mention`");
      expect(text).toContain('{ agents: ["Name"], message }');
    }

    const runtimeOnly = renderRuntimePlatformBlock({ tools: ["mention"] });
    expect(runtimeOnly.startsWith("<platform>")).toBe(true);
    expect(runtimeOnly).toContain("mcp__eta__mention");
    expect(runtimeOnly).toContain("lazy-loaded");
  });

  it("omits mention guidance in external-runtime sessions that do not have the mention tool", () => {
    const taskSession = renderRuntimePlatformBlock({
      ...runtime,
      tools: ["comment_task", "finish_task"],
    });
    expect(taskSession).not.toContain("Waking other group members");
    expect(taskSession).not.toContain("mcp__eta__mention");
  });
});
