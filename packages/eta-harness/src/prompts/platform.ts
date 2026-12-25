export interface EtaPlatformSkillManifestEntry {
  /** Stable skill name (e.g. `artifact-report`). */
  name: string;
  /** Concise trigger/purpose description of when to read the skill. */
  description: string;
  /** Resolved `SKILL.md` path on the session's machine, when readable directly on disk. */
  location?: string | undefined;
}

export interface EtaPlatformPromptInfo {
  /** Concise baseline rules from the built-in `Eta Platform` plugin. */
  baseline?: readonly string[] | undefined;
  /** Dynamic package manifest of skills provided by `Eta Platform` (with active overrides applied). */
  skills?: readonly EtaPlatformSkillManifestEntry[] | undefined;
}

export interface PlatformPromptInfo {
  /** The session's working directory — the project the agent is acting on. */
  cwd: string;
  /** Host-owned persona directory home; supplied explicitly, including for remote sessions. */
  home: string;
  /**
   * The eta config file the GUI edits: providers, models, headers. Absent on a daemon, whose
   * providers are the primary's: the line is left out.
   */
  configPath?: string | undefined;
  /** The session's own directory, when the session is persisted. */
  sessionDir?: string;
  /** The project's `AGENTS.md`, when it exists; its contents are never injected. */
  agentsFile?: string | undefined;
  /** Where a note for this project would be written. */
  memoryTarget: string;
  /** Whether anything has been remembered for this project yet. */
  memoryExists: boolean;
  /** Captain temporarily disabled recall, capture and explicit memory tools for this scope. */
  memoryPaused?: boolean;
  /** Whether the session has a realm (`esmrun`); the realm part of the briefing is only written then. */
  realm?: boolean;
  /** Configured MCP server names, for the realm MCP prompt section. When absent or empty, the section is omitted. */
  mcpServers?: readonly string[];
  /**
   * The tools the model is given in this session, by name. When provided, board-tool guidance
   * (`draft_task`, `create_task`, `create_subtask`, `update_task`, `comment_task`, `finish_task`,
   * and the `comment_task` `wake: false` note) is gated on the tools present, while omitting `tools`
   * preserves all board guidance for backward compatibility. The paragraphs on artifacts and
   * `wait_for` / `wait_external` are only written when `publish_artifact` / `wait_for` /
   * `wait_external` are among them; absent means none.
   */
  tools?: readonly string[];
  /** Concise baseline rules and dynamic skill manifest from built-in `Eta Platform`. */
  etaPlatform?: EtaPlatformPromptInfo | undefined;
}

/** What a session on an external runtime is told about the app; see `renderRuntimePlatformBlock`. */
export interface RuntimePlatformPromptInfo {
  /** The eta config file, when this machine has one: a remote machine's is the primary's. */
  configPath?: string | undefined;
  /** The session's own directory, when the session is persisted. */
  sessionDir?: string | undefined;
  /** The tools the host gave this session, by name: what the board's rules are about. */
  tools: readonly string[];
  /** Project memory file path when memory is wired into this runtime session. */
  memoryTarget?: string | undefined;
  /** Captain temporarily disabled memory recall, capture, and tools for this scope. */
  memoryPaused?: boolean | undefined;
  /** Concise baseline rules and dynamic skill manifest from built-in `Eta Platform`. */
  etaPlatform?: EtaPlatformPromptInfo | undefined;
}

const configLine = (configPath: string): string =>
  `Config: ${configPath} — the model providers: id, baseUrl, apiKey, the model list, and any per-provider \`headers\`. The GUI writes this file as well. Its apiKeys are secrets: consult them when a request needs debugging, never paste them back.`;

const sessionLine = (sessionDir: string): string =>
  `This session's history: ${sessionDir} — \`meta.json\` (persona, cwd, title, model), \`journal.jsonl\` (every accepted change, append-only), \`dev.jsonl\` (what the app logged for itself). The journal is an internal format: the app rewrites it from the state it produced once it outgrows that state, so hand-editing it is not a supported operation.`;

/** Path-only pointer to the project's `AGENTS.md`; its contents are never injected. */
export function renderAgentsReference(agentsFile: string): string {
  return `Project conventions: read \`${agentsFile}\` before starting work and whenever it is relevant. Its contents are not included here.`;
}

const BOARD_TASK =
  "A task lives on the board. It outlives the conversation, the user can see it and confirm it, and it runs in a session of its own.";

/** The rule that sends work to the board. `steps` is whether this session has a step list too. */
const draftRule = (steps: boolean): string =>
  `Work that changes files, runs a build or tests, needs the user to accept a result, or takes more than a couple of tool rounds is not chat work${steps ? ", and it is not a step either" : ""}. Propose it with \`draft_task\` and let the user confirm it. \`create_task\` is not a shortcut around that${steps ? ", and neither is a step list" : ""}: draft first, then create.`;

const STEP_LINE =
  "A step is one line of the plan this session keeps for itself: what you are doing now and in what order. `create_step`, `list_steps`, `get_step`, `update_step` and `delete_step` work on it. Nobody else sees it, nothing runs it, and it ends with the session.";

const TASK_ASSIGNEE_RULE =
  "Each task runs in its own isolated session and worktree, so a single agent can run multiple tasks concurrently in parallel. Choose `assignee` by capability, specialty, and model fit — not by load-balancing, round-robining, or avoiding an agent that already has a running task. Serial dependency chains and stacked PRs should normally stay with a single best-fit owner.";

function formatToolList(names: readonly string[]): string {
  const quoted = names.map((name) => `\`${name}\``);
  if (quoted.length <= 1) return quoted[0] ?? "";
  return `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}

/**
 * Board-tool guidance for `renderPlatformBlock`. When `tools` is omitted, every board line is
 * included for backward compatibility; when `tools` is supplied, each line is gated on the board
 * tools actually present in the session so sessions like Captain are not told to call tools they
 * do not have.
 */
function platformBoardLines(tools?: readonly string[]): string[] {
  const hasDraft = tools === undefined || tools.includes("draft_task");
  const hasCreate = tools === undefined || tools.includes("create_task");
  const hasCreateSubtask =
    tools !== undefined && tools.includes("create_subtask");
  const hasComment = tools === undefined || tools.includes("comment_task");
  const actTools = (
    ["update_task", "comment_task", "finish_task"] as const
  ).filter((name) => tools === undefined || tools.includes(name));
  if (!hasDraft && !hasCreate && !hasCreateSubtask && actTools.length === 0)
    return [];
  const lines: string[] = [];
  if (hasCreate && actTools.length > 0)
    lines.push(
      `- ${BOARD_TASK} \`create_task\` puts one there; ${formatToolList(actTools)} ${actTools.length === 1 ? "acts" : "act"} on it.`,
    );
  else if (hasCreate)
    lines.push(`- ${BOARD_TASK} \`create_task\` puts one there.`);
  else if (actTools.length > 0)
    lines.push(
      `- ${BOARD_TASK} ${formatToolList(actTools)} ${actTools.length === 1 ? "acts" : "act"} on it.`,
    );
  else lines.push(`- ${BOARD_TASK}`);
  lines.push(
    "- When the user explicitly asks for the work to be done here in the conversation, do it here instead of on the board: edit files, run builds and tests without a task.",
  );
  if (hasDraft)
    lines.push(
      hasCreate
        ? `- ${draftRule(true)}`
        : "- Work that changes files, runs a build or tests, needs the user to accept a result, or takes more than a couple of tool rounds is not chat work, and it is not a step either. Propose it with `draft_task` and let the user confirm it.",
    );
  if (hasDraft || hasCreate) {
    lines.push(
      "- A task runs in a fresh session that cannot see this conversation. Write its goal and acceptance for a reader who knows nothing else, put what is already settled in `decided`, and always give `base`: the branch, commit or `#N` its worktree starts from. Give `assignee` when the work is for another member of this group (never Captain); then that agent runs it, not you.",
    );
    lines.push(
      "- In a group, you may draft or create tasks for yourself or assign them to another member of the same group (never Captain). Captain dispatches tracked board tasks through its own tool; when Captain speaks in a group chat, respond or coordinate as asked.",
    );
  }
  if (hasDraft || hasCreate || hasCreateSubtask) {
    lines.push(`- ${TASK_ASSIGNEE_RULE}`);
  }
  if (hasComment)
    lines.push(
      "- Group vs. task boundary: discussions, decisions, and acceptance reviews stay in the group; execution logs and work output stay on the task. When commenting on a task from the group, pass `wake: false` (or say it in the group instead) for approvals, acknowledgements, or notes — leave `wake` unset only when you want the executor woken for rework.",
    );
  return lines;
}

/**
 * Concise syntax guidance for native NSH Markdown UI blocks (`plot`, `diff`, `metrics`/`cards`,
 * `:::tabs`), keeping `show_html` and `publish_artifact` mentions gated on the session's tools so
 * bare toolsets stay faithful to what they actually have.
 */
function markdownBlockLines(tools?: readonly string[]): string[] {
  const hasShowHtml = tools?.includes("show_html") ?? false;
  const hasPublishArtifact = tools?.includes("publish_artifact") ?? false;
  const fallbackNames = [
    ...(hasShowHtml ? ["`show_html`"] : []),
    ...(hasPublishArtifact ? ["`publish_artifact`"] : []),
  ];
  const fallback =
    fallbackNames.length > 0
      ? ` Reserve ${fallbackNames.join(" / ")} for bespoke HTML/SVG canvases or full pages.`
      : "";
  return [
    "Native UI blocks in Markdown (preferred over raw HTML/tables when they fit):",
    '- Chart: ```` ```plot type="bar|line|area|pie|donut" title="…" subtitle="…" unit="…" stacked ```` with JSON row objects e.g. `[{"day":"Mon","api":120,"worker":45}]`, `{ labels, series }`, or CSV/TSV rows.',
    '- Diff: ```` ```diff path="src/app.ts" collapsed ```` with unified diff hunks: `---`/`+++`, `@@ -a,b +c,d @@`, `+`/`-`/context lines.',
    '- Metrics / cards: ```` ```metrics columns=3 title="…" ```` or ```` ```cards ```` with a JSON array of `{ label, value, delta?, tone?, detail?, prompt? }` — `tone`: `positive|negative|warning|info|neutral`; `prompt` adds a draft follow-up button.',
    `- Tabs: \`:::tabs\` wrapping \`:::tab[Label]\` … \`:::\` containers supporting nested Markdown, tables, \`plot\`, and \`diff\` blocks.${fallback}`,
  ];
}

/**
 * How eta expects artifacts to be used: the report goes in the artifact, the decision stays in
 * the reply. Written only for a session that has `publish_artifact`; the task line only for one
 * that has `finish_task`. The end of `publish_artifact`'s own description says the same, in short:
 * a runtime that loads tool descriptions on demand rarely sees that one, so this is the one that
 * carries the rule.
 */
function artifactLines(tools: readonly string[]): string[] {
  if (!tools.includes("publish_artifact")) return [];
  return [
    "Artifacts are how you report:",
    "- Anything long goes in an artifact with `publish_artifact`, not in the chat: a report, a review, an investigation, a comparison, a table, screenshots, a design. The chat is a narrow column, and a long reply buries what matters.",
    "- Anything that needs the user's decision or answer is also in the reply itself: each open question, its options and your recommendation. The user must be able to decide without opening the artifact; making them open artifacts to find what is being asked is exactly what to avoid.",
    "- The reply that goes with an artifact: one line on what the artifact is, then the decisions or questions, then only what the artifact does not carry (what failed, what to watch). Do not repeat the artifact's content.",
    "- A revision is a new version of the same artifact: publish again with its `artifactId`, never a second artifact.",
    ...(tools.includes("finish_task")
      ? [
          "- On a task the same holds: the report is an artifact on the task, and the `finish_task` summary carries the decisions.",
        ]
      : []),
  ];
}

/**
 * How eta expects a session to wait on time, external state, or internal events:
 * `wait_for` in conversations (non-blocking) or `wait_external` in tasks (releases the active
 * slot) instead of polling in a shell or holding a runtime timer. Written only when `wait_for`
 * or `wait_external` is among the session's tools; external runtimes that lazy-load MCP tool
 * schemas never see the tool description unless they open it, so this carries the rule.
 */
function waitLines(tools: readonly string[]): string[] {
  if (tools.includes("wait_for")) {
    return [
      "Waiting on time, external state, or events (`wait_for`):",
      "- In a conversation, `wait_for` (possibly prefixed like `mcp__eta__wait_for`; inspect its schema if lazy-loaded) starts a **non-blocking** one-shot background wait and returns immediately so the conversation carries on normally.",
      "- Supports three general wait primitives in `watch`: time via `timer` (`delaySeconds` or `wakeAt`), external state polling via `declarative` or `esm` (GitHub PRs, HTTP checks), and internal Eta `event` triggers (`task_status`, `reply`).",
      "- `wait_for` vs `draft_routine`: use `wait_for` for a one-shot non-blocking wait that wakes you back in this conversation; use `draft_routine` for recurring scheduled or persistent trigger-driven Automations.",
      "- Do NOT hold a slot with `gh run watch`, `gh pr checks --watch`, `sleep`, shell polling loops, or runtime-local `schedule`/timer tools.",
      "- Pass `summary`, `watch`, optional `dedupeKey` (to atomically replace an older watch on the same target), and optional `notifyOnTimeout` (default `false`: silent expiry; timers always wake when due). Only you are woken privately with `handoff` and `lastResult` when it triggers. Use `list_watches` and `cancel_watch` to inspect or stop active watches (such as `[active watches ...]`).",
    ];
  }
  if (!tools.includes("wait_external")) return [];
  return [
    "Waiting on external state (`wait_external`):",
    "- When waiting on anything outside the task — a PR's CI checks, a deploy, an external API/service state, or a board/group `reply`, `task_status`, or `subtasks_done` event — call `wait_external` (possibly prefixed like `mcp__eta__wait_external`; inspect its schema if lazy-loaded) to release your active slot. The host watches/polls for you and wakes this same session and workspace when it settles.",
    "- Do NOT hold a slot with `gh run watch`, `gh pr checks --watch`, `sleep`, shell polling loops, or runtime-local `schedule`/timer tools for external waits.",
    "- Pass `summary` (one-line description of what you wait for) and `watch` (`declarative` poll, `esm`, or `event` mode — check the tool schema for exact fields), then end your turn without calling `finish_task`; the task stays `in_progress` and wakes automatically. Background shell work you started yourself (e.g., a build or test run) is not an external wait: end your turn and the runtime wakes you when it finishes.",
  ];
}

function etaPlatformLines(
  etaPlatform?: EtaPlatformPromptInfo,
  tools?: readonly string[],
): string[] {
  if (etaPlatform === undefined) return [];
  const baseline = (etaPlatform.baseline ?? [])
    .map((rule) => rule.trim())
    .filter((rule) => rule.length > 0);
  const skills = etaPlatform.skills ?? [];
  if (baseline.length === 0 && skills.length === 0) return [];
  const viaEtaPlugin = tools?.includes("eta_plugin") === true;
  const lines: string[] = ["Eta Platform (built-in plugin `eta-platform`):"];
  for (const rule of baseline) {
    lines.push(rule.startsWith("- ") ? rule : `- ${rule}`);
  }
  if (skills.length > 0) {
    lines.push(
      viaEtaPlugin
        ? "- Package skills (read the full `SKILL.md` on demand via `eta_plugin` `read_skill` when a task matches):"
        : "- Package skills (read the full `SKILL.md` on demand when a task matches):",
    );
    for (const skill of skills) {
      const where =
        !viaEtaPlugin &&
        skill.location !== undefined &&
        skill.location.trim().length > 0
          ? ` (\`${skill.location}\`)`
          : "";
      lines.push(`  - \`${skill.name}\`${where}: ${skill.description}`);
    }
  }
  return lines;
}

/**
 * The platform briefing (verbatim port of eta-agent's
 * `eta-server/src/platform-prompt.ts`): what the app around this agent is made
 * of and where its files live, so the agent can change its own setup — write a
 * persona card, take a project note — instead of asking a human where things go.
 *
 * The split of responsibilities, spelled out because it is easy to get wrong:
 * the *words* are here, in the harness, with every other model-visible string
 * (core owns none); the *paths* are the caller's, because only the app knows
 * where its config, session directories and project memory actually are. So this
 * renders a block from facts, and whoever assembles a session supplies the facts
 * — the server, once it exists.
 *
 * It is stable for a session — the paths do not move — so it sits with the blocks a
 * provider cache keeps, and it is written in terms of this session's real paths, because
 * "create .eta/MEMORY.md" is only useful next to a directory the agent is standing in.
 *
 * One paragraph names `draft_task` and `create_task`: those are the eta deployment's board
 * tools, and the sentence is written for a deployment that has them. A session without a
 * board simply never sees those tools, and the base prompt already tells a model to use the
 * tools it has. A session on an external runtime is told something else:
 * `renderRuntimePlatformBlock`.
 */
export function renderPlatformBlock(info: PlatformPromptInfo): string {
  const home = info.home;
  const cwd = info.cwd;
  const lines: string[] = [
    "<platform>",
    "eta is the app running this session. Its own files are readable, and the ones that describe you are yours to change:",
    "",
    ...(info.configPath === undefined ? [] : [configLine(info.configPath)]),
  ];
  if (info.sessionDir !== undefined) lines.push(sessionLine(info.sessionDir));
  lines.push(
    `Personas are markdown cards. Write \`<id>.persona.md\` into ${home}/.eta/persona (every session) or ${cwd}/.eta/persona (this project only): the file name is the persona id and the body is what gets injected as the persona block. Saving the file is enough — persona directories are re-read while the app runs, so a new card is pickable without a restart.`,
  );
  if (info.agentsFile !== undefined)
    lines.push("", renderAgentsReference(info.agentsFile));
  lines.push("");
  lines.push(
    info.memoryPaused === true
      ? `Long-term memory is temporarily paused for this conversation or task. Do not call memory tools, and do not write ${info.memoryTarget}; the host will not recall or capture memory for this scope until the user resumes it.`
      : info.memoryExists
        ? `Memory is layered per project (${info.memoryTarget} holds hot pinned rules, core notes, and an index to memory/topics/*.md and memory/journal/*.md), plus an optional agent-private layer. Your session receives a frozen snapshot at start plus end-of-turn [memory update] deltas when teammates write new notes. Use \`memory_read\` / \`memory_search\` to inspect indexed topics, journals, or omitted older notes, \`memory_write\` to save concise notes (<= 400 chars; pass \`supersedes\` to replace outdated ones), and \`memory_archive\` to soft-delete stale entries.`
        : `Memory is layered per project (${info.memoryTarget} holds hot rules and an index to memory/topics/*.md and memory/journal/*.md), and nothing has been remembered here yet. The app treats the nearest .eta/MEMORY.md up the tree from ${cwd} as that project's memory; use \`memory_write\` to record durable project decisions, subsystem topic notes, or agent-private preferences.`,
  );
  if (info.memoryPaused !== true)
    lines.push(
      "What belongs in memory: durable decisions (core/topics), constraints nobody wrote down, expensive codebase lessons, and short-lived task/PR status in journal. What does not: facts easily re-derived from code or git history. Never modify human-authored `## pinned` lines.",
    );
  const board = platformBoardLines(info.tools);
  lines.push("");
  if (board.length > 0) {
    lines.push(
      "A step and a task are two different things, and they are easy to confuse:",
    );
    lines.push(`- ${STEP_LINE}`);
    lines.push(...board);
  } else {
    lines.push(STEP_LINE);
  }
  lines.push("");
  lines.push("Working with others in a conversation:");
  lines.push(
    "- `conversation_info` says who is here and which project directory this conversation works in. Settled project and team decisions live in layered memory (`memory_read`, `memory_search`, `memory_write`).",
  );
  lines.push(
    "- `mention` wakes the members you name and posts your message where they see it. You do not wait for them; they answer in the conversation. Wake-ups are limited: mention someone only when they have to act or know something, and say exactly what (the file, the decision, the question).",
  );
  lines.push(
    "- Do not do work assigned to another member, and do not redo a review someone else owns. If you disagree with a decision, say so once with the reason, then follow what was decided.",
  );
  lines.push("");
  lines.push(
    "Loops and schedules run in the app rather than in a shell you hold open: a loop you created fires on its own clock and returns to this session as an injected message, so a run ending is not the loop ending.",
  );
  const artifacts = artifactLines(info.tools ?? []);
  if (artifacts.length > 0) lines.push("", ...artifacts);
  lines.push("", ...markdownBlockLines(info.tools));
  const wait = waitLines(info.tools ?? []);
  if (wait.length > 0) lines.push("", ...wait);
  const etaPlatform = etaPlatformLines(info.etaPlatform, info.tools);
  if (etaPlatform.length > 0) lines.push("", ...etaPlatform);
  if (info.realm === true) lines.push("", ...realmLines(info.mcpServers ?? []));
  lines.push("</platform>");
  return lines.join("\n");
}

/**
 * The platform briefing for a session an external runtime answers in (Claude Code, Codex, ...).
 *
 * `renderPlatformBlock` describes eta's own loop, and most of that is false here: the runtime has
 * no steps, its memory and its loops are its own, and a persona card does not reach it. What is
 * still true is the app's files and the board, so that is what this says, in the same words.
 *
 * What it says about the board follows from the session's tools rather than from what kind of
 * session it is, because the tools are what a host on any machine knows: a member of a
 * conversation has `draft_task`, and a session working on a task has `comment_task` and no
 * `draft_task`, so nothing there sends it off to draft the work it was given. A session with
 * neither hears nothing about the board. With nothing to say this renders nothing.
 */
export function renderRuntimePlatformBlock(
  info: RuntimePlatformPromptInfo,
): string {
  const paths = [
    ...(info.configPath === undefined ? [] : [configLine(info.configPath)]),
    ...(info.sessionDir === undefined ? [] : [sessionLine(info.sessionDir)]),
  ];
  const board = info.tools.includes("draft_task")
    ? [
        `- ${BOARD_TASK} \`create_task\` puts one there; \`update_task\` and \`comment_task\` act on it.`,
        `- ${draftRule(false)} The file and shell tools your runtime gives you do not change that: being able to make the edit yourself is no reason to make it in chat. Reading, looking things up, explaining and checking a command or two stay in chat. When the user explicitly asks for the work to be done here in the conversation, do it here instead of on the board: edit files, run builds and tests without a task.`,
        `- ${TASK_ASSIGNEE_RULE}`,
        "- Group vs. task boundary: discussions, decisions, and acceptance reviews stay in the group; execution logs and work output stay on the task. When commenting on a task via `comment_task`, pass `wake: false` (or say it in the group) for approvals or acknowledgements — leave `wake` unset only when asking the executor for rework.",
        "- These tools are eta's, served to your runtime over MCP. It may list them under a prefix (`mcp__eta__draft_task`) or load them on demand, so look them up before you decide you do not have them.",
      ]
    : info.tools.includes("comment_task")
      ? [
          `- ${BOARD_TASK} This session is one of those: do what it was given here, and report on the task. It needs no draft.`,
          ...(info.tools.includes("create_subtask")
            ? [`- ${TASK_ASSIGNEE_RULE}`]
            : []),
        ]
      : [];
  const artifacts = artifactLines(info.tools);
  const wait = waitLines(info.tools);
  const etaPlatform = etaPlatformLines(info.etaPlatform, info.tools);
  const memory =
    info.memoryPaused === true
      ? [
          `- Long-term memory is temporarily paused for this conversation or task. Do not call eta memory tools${info.memoryTarget === undefined ? "" : ` or write ${info.memoryTarget}`}; the host will not recall or capture memory for this scope until the user resumes it.`,
        ]
      : info.tools.includes("memory_read")
        ? [
            `- Shared team and project memory is managed by eta${info.memoryTarget === undefined ? "" : ` (${info.memoryTarget}, with indexed memory/topics/*.md and memory/journal/*.md)`} plus an optional agent-private layer. Your initial frozen snapshot is provided below, and teammate updates arrive as \`[memory update]\` messages.`,
            "- Use eta's MCP memory tools (`memory_read`, `memory_search`, `memory_write`, `memory_archive`; possibly prefixed like `mcp__eta__memory_read`) to read indexed topics/journals, search older notes, or save concise shared rules (<= 400 chars; pass `supersedes` to replace outdated ones). Store all shared team/project decisions via `memory_write` rather than hiding them only in your runtime's private local memory, and never modify human-authored `## pinned` rules.",
          ]
        : [];
  const hasContent =
    paths.length > 0 ||
    board.length > 0 ||
    artifacts.length > 0 ||
    wait.length > 0 ||
    etaPlatform.length > 0 ||
    memory.length > 0 ||
    info.tools.includes("show_html");
  if (!hasContent) return "";
  const markdownBlocks = markdownBlockLines(info.tools);
  return [
    "<platform>",
    "eta is the app running this session, on top of your runtime.",
    ...(paths.length === 0
      ? []
      : ["", "Its own files are readable:", "", ...paths]),
    ...(board.length === 0 ? [] : ["", ...board]),
    ...(artifacts.length === 0 ? [] : ["", ...artifacts]),
    "",
    ...markdownBlocks,
    ...(wait.length === 0 ? [] : ["", ...wait]),
    ...(etaPlatform.length === 0 ? [] : ["", ...etaPlatform]),
    ...(memory.length === 0 ? [] : ["", ...memory]),
    "</platform>",
  ].join("\n");
}

/**
 * The agent block: who this agent is in the deployment around it — its name, its
 * place in a conversation or task, the instructions it was given. The text is the
 * app's (only it knows its agents); the harness only frames it, and puts it in the
 * platform section rather than the base prompt, so the base reads the same for
 * every agent and nothing in it names one. Empty text renders nothing.
 */
export function renderAgentBlock(text: string): string {
  const body = text.trim();
  return body.length === 0 ? "" : `<agent>\n${body}\n</agent>`;
}

export interface RealmExample {
  /** What the snippet shows, one line. */
  title: string;
  /** The scripts, one per `esmrun` call, in order. */
  scripts: string[];
}

// The examples are scripts as text: their `${...}` is the realm's template, not ours.
/* eslint-disable no-template-curly-in-string */
export const REALM_EXAMPLES: RealmExample[] = [
  {
    title:
      "`$` quotes every interpolation (arrays become several arguments), so build commands from values, never by string concatenation",
    scripts: [
      [
        'const name = "my notes; rm -rf ~";',
        'await $`touch ${name}`.timeout("5s");',
        'const listed = (await $`ls`.timeout("5s")).lines();',
        'const args = ["-n", "1"];',
        'const head = (await $`git log ${args} --format=%s`.timeout("10s").nothrow()).exitCode;',
        "({ listed, head });",
      ].join("\n"),
    ],
  },
  {
    title:
      "Every command gets a timeout that fits it; `.timeout()` kills one that hangs. A failing command throws; `.nothrow()` returns it instead. `Promise.all` runs commands side by side, `.pipe()` chains them, `$({ input })` feeds stdin",
    scripts: [
      [
        'let slow = "finished";',
        'try { await $`sleep 999`.timeout("1s"); } catch (e) { slow = `killed: ${e.signal ?? e.exitCode}`; }',
        'const missing = await $`ls /no/such/dir`.timeout("5s").nothrow();',
        'const [one, two] = await Promise.all([$`echo one`.timeout("5s"), $`echo two`.timeout("5s")]);',
        'const sorted = (await $`printf "b\\na\\n"`.timeout("5s").pipe($`sort`.timeout("5s"))).lines();',
        'const parsed = (await $({ input: \'{"ok":true}\' })`cat`.timeout("5s")).json();',
        "({ slow, missing: [missing.exitCode, missing.stderr.trim()], both: [one.stdout.trim(), two.stdout.trim()], sorted, parsed });",
      ].join("\n"),
    ],
  },
  {
    title:
      "Files: search/view/edit first; node:fs/promises when you need more. Relative paths are the session cwd",
    scripts: [
      [
        'import { writeFile } from "node:fs/promises";',
        'await writeFile("app.ts", "const port = 3000; // TODO read from config\\n");',
        'const [hit] = await search("TODO", { glob: "*.ts" });',
        'await edit(hit.file, "const port = 3000;", "const port = Number(config.port);");',
        "await view(hit.file, { start: hit.line, limit: 3 });",
      ].join("\n"),
    ],
  },
  {
    title:
      "Top-level const does not reach the next call; eta.state does, with any value (a client, a function, a Map)",
    scripts: [
      [
        'import eta from "eta";',
        'eta.state.seen = new Set(["a.ts"]);',
        'eta.state.slug = (s) => s.toLowerCase().replace(/\\W+/g, "-");',
        "eta.state.seen.size;",
      ].join("\n"),
      [
        'import eta from "eta";',
        'eta.state.seen.add("b.ts");',
        '[eta.state.seen.size, eta.state.slug("Hello World")];',
      ].join("\n"),
    ],
  },
  {
    title:
      "eta.ask runs a nested turn of you, with your tools and the history so far; Promise.all fans out (5 at a time) and you merge the answers in code",
    scripts: [
      [
        'import eta from "eta";',
        'const areas = ["the parser", "the type checker"];',
        "const answers = await Promise.all(areas.map((a) => eta.ask(`Find the riskiest bug in ${a}. One line.`)));",
        'answers.map((r) => `${r.status}: ${r.text.split("\\n").at(-1)}`);',
      ].join("\n"),
    ],
  },
  {
    title:
      "eta.platform.<tool> is every tool you have, callable from code; eta.platform.llm is a bare model call with no tools and no history",
    scripts: [
      [
        'import eta from "eta";',
        'const summary = await eta.platform.llm({ system: "Answer in five words.", prompt: "What does a linker do?" });',
        "summary;",
      ].join("\n"),
    ],
  },
];

/**
 * The MCP example, shown only when servers are configured. It is apart from
 * `REALM_EXAMPLES` because it needs an MCP sink to run; its test supplies one.
 */
export const MCP_EXAMPLE: RealmExample = {
  title:
    "MCP: find the tool from cached metadata, read its types, then import the server and call it with one argument object",
  scripts: [
    [
      'import eta from "eta";',
      'const [hit] = eta.mcp.search("read file");',
      "eta.mcp.describe(hit.server);",
    ].join("\n"),
    [
      'import fs from "mcp:fs";',
      'await fs.read_file({ path: "README.md" });',
    ].join("\n"),
  ],
};
/* eslint-enable no-template-curly-in-string */

/** The realm part of the platform briefing: how to work in `esmrun`, then the examples. */
function realmLines(mcpServers: readonly string[]): string[] {
  return [
    "You act through code. `esmrun` runs JavaScript in a realm that belongs to this session; its description carries the realm's declarations. The realm is a full JS runtime with top-level await, so when the work is more than one call, write the loop, the retry or the fan-out in code and make one call, not a tool call per step.",
    "",
    "How a script behaves:",
    "- The last expression is the result. Do not `export default` it.",
    "- Each call is its own module. Top-level `const`/`let` are gone in the next call; put what the next call needs on `eta.state`, never on `globalThis`.",
    '- A bare import (`import x from "some-package"`) installs that package from npm on first use. Before writing a helper, check whether a package already does it: a driver, a parser, a browser, an SDK.',
    "- For files use `search`, `view` and `edit`. Do not reach for `$` with cat/sed/grep to read or change a file.",
    "",
    "Shell (`$`, zx):",
    '- Every command gets a time limit that makes sense for it: `.timeout("5s")` for a quick lookup, minutes for a build or a test run. The only exception is a service you mean to leave running (a dev server, a watcher); start that without awaiting it and keep the handle on `eta.state` so you can `.kill()` it later.',
    "- `$` is not intercepted: what you run is what happens. Destructive commands are yours to judge.",
    "",
    "Yourself, from code:",
    "- `eta.ask(prompt)` is a nested turn of this same model instance, you, with your tools and the session history so far. Concurrent calls (`Promise.all`) run in parallel, 5 at a time, and do not see each other; merge their answers in code.",
    "- `eta.platform.llm({ prompt, system? })` is the same model instance called bare: no tools, no history. Use it for a cheap transform (summarize, classify, extract) inside a loop.",
    "- `eta.platform.<tool>` is every tool you have as a function, so a workflow can call `draft_task`, `mention` or `publish_artifact` from code.",
    "",
    "Making tools:",
    '- When you write the same code a second time, make it a capability with `esmrunandkeep`: it saves the module, runs it once, and keeps it only if that run succeeds. Afterwards it is `import f from "eta:<name>"`. `list_capabilities` shows what exists in this session, the project and globally; look there before building.',
    "- A capability is the plugin system: wrap a package or an API in one, and every later session can call it. Keep only what you will call again; one-off work stays in esmrun.",
    ...(mcpServers.length === 0 ? [] : ["", ...mcpLines(mcpServers)]),
    "",
    renderExamples(mcpServers.length > 0),
  ];
}

/** The MCP part of the realm briefing; only written when servers are configured. */
function mcpLines(mcpServers: readonly string[]): string[] {
  return [
    `MCP servers on this machine: ${mcpServers.map((name) => `\`${name}\``).join(", ")}. Their tools are reached from code, not as tools of yours:`,
    "- `eta.mcp.servers()`, `eta.mcp.search(query)` and `eta.mcp.describe(server)` read cached metadata and never start a server. `describe` returns the server's tools as a d.ts with input and output types; read it before the first call.",
    '- `import gh from "mcp:<server>"` connects the server and gives every tool as an async function that takes one argument object; tools named like identifiers are also named exports. A call resolves to the structured result, else the text; a tool error rejects.',
    "- Each call is an effect named `mcp.<server>.<tool>` and may need the user's approval, like any other host call.",
  ];
}

/** The examples as they appear in the prompt. */
function renderExamples(mcp: boolean): string {
  return [...REALM_EXAMPLES, ...(mcp ? [MCP_EXAMPLE] : [])]
    .map(
      (example) =>
        `${example.title}:\n${example.scripts.map((s) => `\`\`\`js\n${s}\n\`\`\``).join("\nnext call:\n")}`,
    )
    .join("\n\n");
}
