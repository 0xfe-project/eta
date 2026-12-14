import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ConversationSummary,
  SearchHit,
} from "@eta/client-contracts";

/**
 * The search palette's pure model: what a query finds where, and in what order.
 * Shared between legacy `SearchPalette` and `src/next/` quick switcher; nothing
 * here reads the host or imports any UI layer.
 */

/** What the palette lists: everything, or one kind (a `#`, `@` or `>` prefix, a phone's chip). */
export type Scope =
  | "all"
  | "tasks"
  | "agents"
  | "messages"
  | "artifacts"
  | "actions";

/** The prefixes that narrow the palette to one kind, typed at the start of the input. */
const prefixes = {
  "#": "tasks",
  "@": "agents",
  ">": "actions",
} as const;

/** The input's narrowing prefix, if it starts with one, and the query after it. */
export function readPrefix(input: string): { scope?: Scope; query: string } {
  const first = input[0] as keyof typeof prefixes | undefined;
  if (first !== undefined && Object.hasOwn(prefixes, first))
    return { scope: prefixes[first], query: input.slice(1).trimStart() };
  return { query: input };
}

export type ActionId =
  | "new-task"
  | "new-group"
  | "switch-host"
  | "settings"
  | "appearance"
  | "machines";

export interface PaletteAction<TId extends string = ActionId> {
  id: TId;
  title: string;
  /** Other words it answers to: the English name in Chinese, and the reverse. */
  words: string;
}

export type PaletteItem<TActionId extends string = ActionId> =
  | { kind: "group"; id: string; group: ConversationSummary }
  | { kind: "task"; id: string; task: BoardTaskView; archived: boolean }
  | { kind: "agent"; id: string; agent: AgentView }
  | { kind: "artifact"; id: string; artifact: ArtifactView }
  | { kind: "message"; id: string; hit: SearchHit }
  /** "More messages: Enter for all of them", under the first few. */
  | { kind: "all-messages"; id: string }
  | { kind: "action"; id: string; action: PaletteAction<TActionId> }
  /** "New task named …", when nothing matches. */
  | { kind: "create-task"; id: string; title: string };

export type SectionKey =
  | "recent"
  | "groups"
  | "tasks"
  | "archived-tasks"
  | "agents"
  | "artifacts"
  | "messages"
  | "actions"
  | "try";

export interface Section<TActionId extends string = ActionId> {
  key: SectionKey;
  items: PaletteItem<TActionId>[];
  /** How many there are in all (more than `items` when the section is cut), `+` after it when the host may have more. */
  count?: number;
  more?: boolean;
}

/** How many rows a section shows when the palette lists everything; one kind shows `scopedLimit`. */
const limits = {
  recent: 5,
  groups: 3,
  tasks: 4,
  agents: 3,
  artifacts: 3,
  messages: 4,
  actions: 2,
  emptyActions: 3,
} as const;
const scopedLimit = 50;

const fold = (text: string) => text.normalize("NFKC").toLowerCase();

const wordStart = /[\s\-_/.:·（(【[「“"']/u;

/**
 * How well `name` matches `query`, lower is better: 0 the same, 1 it starts with it, 2 a word in
 * it starts with it, 3 it is somewhere in it; undefined when it is not in it.
 */
export function matchRank(name: string, query: string): number | undefined {
  const needle = fold(query.trim());
  if (!needle) return undefined;
  const haystack = fold(name);
  const at = haystack.indexOf(needle);
  if (at === -1) return undefined;
  if (haystack === needle) return 0;
  if (at === 0) return 1;
  let index = at;
  while (index !== -1) {
    if (wordStart.test(haystack[index - 1] ?? "")) return 2;
    index = haystack.indexOf(needle, index + 1);
  }
  return 3;
}

/** `items` that match, best first; among equals the one opened last, then the newest. */
function ranked<T>(
  items: readonly T[],
  query: string,
  names: (item: T) => (string | undefined)[],
  recency: (item: T) => number,
  opened: (item: T) => number,
): T[] {
  const scored: { item: T; rank: number }[] = [];
  for (const item of items) {
    let best: number | undefined;
    for (const name of names(item)) {
      if (name === undefined) continue;
      const rank = matchRank(name, query);
      if (rank !== undefined && (best === undefined || rank < best))
        best = rank;
    }
    if (best !== undefined) scored.push({ item, rank: best });
  }
  return scored
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        opened(b.item) - opened(a.item) ||
        recency(b.item) - recency(a.item),
    )
    .map((entry) => entry.item);
}

/** A recent place: a group or a task, opened at `at`. */
export interface RecentEntry {
  kind: "group" | "task";
  id: string;
  at: number;
}

export interface PaletteData<TActionId extends string = ActionId> {
  groups: readonly ConversationSummary[];
  tasks: readonly BoardTaskView[];
  archivedTasks: readonly BoardTaskView[];
  agents: readonly AgentView[];
  artifacts: readonly ArtifactView[];
  actions: readonly PaletteAction<TActionId>[];
  recent: readonly RecentEntry[];
  /** The message search's hits so far, and whether the host may have more. */
  hits: readonly SearchHit[];
  moreHits: boolean;
  /** A message search is on its way, or has a note to show (the section shows while it is). */
  searchingMessages: boolean;
}

const groupTime = (group: ConversationSummary) =>
  Math.max(group.lastMessageAt ?? 0, group.updatedAt);

/** The task whose number the query is (`12`, `#12`), if any. */
function numbered(query: string): number | undefined {
  const match = /^#?(\d+)$/.exec(query.trim());
  return match ? Number(match[1]) : undefined;
}

function take<T>(list: T[], scoped: boolean, limit: number) {
  return list.slice(0, scoped ? scopedLimit : limit);
}

const groupItem = (group: ConversationSummary) =>
  ({
    kind: "group",
    id: `group:${group.id}`,
    group,
  }) as const;
const taskItem = (archived: boolean) => (task: BoardTaskView) =>
  ({
    kind: "task",
    id: `task:${task.id}`,
    task,
    archived,
  }) as const;
const agentItem = (agent: AgentView) =>
  ({
    kind: "agent",
    id: `agent:${agent.id}`,
    agent,
  }) as const;
const artifactItem = (artifact: ArtifactView) =>
  ({
    kind: "artifact",
    id: `artifact:${artifact.id}`,
    artifact,
  }) as const;
function actionItem<TActionId extends string>(
  action: PaletteAction<TActionId>,
): PaletteItem<TActionId> {
  return {
    kind: "action",
    id: `action:${action.id}`,
    action,
  };
}

/** The sections for an input with no query: the places opened last, then the common actions. */
function emptySections<TActionId extends string>(
  data: PaletteData<TActionId>,
  scope: Scope,
): Section<TActionId>[] {
  if (scope === "actions")
    return [{ key: "actions", items: data.actions.map(actionItem) }];
  if (scope === "tasks")
    return [
      {
        key: "tasks",
        items: take(
          [...data.tasks]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map(taskItem(false)),
          true,
          0,
        ),
      },
    ];
  if (scope === "agents")
    return [{ key: "agents", items: data.agents.map(agentItem) }];
  if (scope === "artifacts")
    return [
      {
        key: "artifacts",
        items: take(
          [...data.artifacts]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map(artifactItem),
          true,
          0,
        ),
      },
    ];
  if (scope === "messages") return [];
  const recent: PaletteItem<TActionId>[] = [];
  for (const entry of [...data.recent].sort((a, b) => b.at - a.at)) {
    if (recent.length === limits.recent) break;
    if (entry.kind === "group") {
      const group = data.groups.find((item) => item.id === entry.id);
      if (group && !group.archived) recent.push(groupItem(group));
    } else {
      const task = data.tasks.find((item) => item.id === entry.id);
      if (task) recent.push(taskItem(false)(task));
    }
  }
  // Nothing opened yet: the groups active last.
  if (recent.length === 0)
    for (const group of [...data.groups]
      .filter((item) => !item.archived)
      .sort((a, b) => groupTime(b) - groupTime(a))
      .slice(0, limits.recent))
      recent.push(groupItem(group));
  return [
    { key: "recent" as const, items: recent },
    {
      key: "actions" as const,
      items: data.actions.slice(0, limits.emptyActions).map(actionItem),
    },
  ].filter((section) => section.items.length > 0);
}

/**
 * The palette's sections for `query` in `scope`: a task whose number is the query first, then
 * groups, tasks, agents, artifacts, messages and actions, each cut to its limit (one kind shows
 * up to 50) and left out when empty. With no query, the places opened last and a few actions.
 */
export function paletteSections<TActionId extends string = ActionId>(
  data: PaletteData<TActionId>,
  scope: Scope,
  query: string,
): Section<TActionId>[] {
  const text = query.trim();
  if (!text) return emptySections(data, scope);
  const scoped = scope !== "all";
  const wants = (kind: Scope) => scope === "all" || scope === kind;
  const openedAt = new Map(
    data.recent.map((entry) => [`${entry.kind}:${entry.id}`, entry.at]),
  );
  const sections: Section<TActionId>[] = [];

  if (!scoped) {
    const groups = ranked(
      data.groups,
      text,
      (group) => [group.name],
      groupTime,
      (group) => openedAt.get(`group:${group.id}`) ?? 0,
    );
    sections.push({
      key: "groups",
      items: take(groups, false, limits.groups).map(groupItem),
      count: groups.length,
    });
  }

  if (wants("tasks")) {
    const number = numbered(text);
    const byNumber = (list: readonly BoardTaskView[]) =>
      ranked(
        list,
        text.replace(/^#/, ""),
        (task) => [task.title, String(task.number)],
        (task) => task.updatedAt,
        (task) => openedAt.get(`task:${task.id}`) ?? 0,
      ).sort(
        (a, b) => Number(b.number === number) - Number(a.number === number),
      );
    const tasks = byNumber(data.tasks);
    const exact = number !== undefined && tasks[0]?.number === number;
    const section: Section<TActionId> = {
      key: "tasks",
      items: take(tasks, scoped, limits.tasks).map(taskItem(false)),
      count: tasks.length,
    };
    // A task's number is where the user is going: its section comes first.
    if (exact) sections.unshift(section);
    else sections.push(section);
    if (scoped) {
      const archived = byNumber(data.archivedTasks);
      sections.push({
        key: "archived-tasks",
        items: take(archived, true, 0).map(taskItem(true)),
        count: archived.length,
      });
    }
  }

  if (wants("agents")) {
    const agents = ranked(
      data.agents,
      text,
      (agent) => [agent.name],
      () => 0,
      () => 0,
    );
    sections.push({
      key: "agents",
      items: take(agents, scoped, limits.agents).map(agentItem),
      count: agents.length,
    });
  }

  if (wants("artifacts")) {
    const artifacts = ranked(
      data.artifacts,
      text,
      (artifact) => [artifact.title],
      (artifact) => artifact.updatedAt,
      () => 0,
    );
    sections.push({
      key: "artifacts",
      items: take(artifacts, scoped, limits.artifacts).map(artifactItem),
      count: artifacts.length,
    });
  }

  if (wants("messages")) {
    const shown = scoped ? data.hits : data.hits.slice(0, limits.messages);
    const items: PaletteItem<TActionId>[] = shown.map((hit) => ({
      kind: "message",
      id: `message:${hit.messageId}`,
      hit,
    }));
    if (!scoped && (data.hits.length > shown.length || data.moreHits))
      items.push({ kind: "all-messages", id: "all-messages" });
    sections.push({
      key: "messages",
      items,
      count: data.hits.length,
      more: data.moreHits,
    });
  }

  if (wants("actions")) {
    const actions = ranked(
      data.actions,
      text,
      (action) => [action.title, action.words],
      () => 0,
      () => 0,
    );
    sections.push({
      key: "actions",
      items: take(actions, scoped, limits.actions).map(actionItem),
    });
  }

  const found = sections.filter(
    (section) =>
      section.items.length > 0 ||
      (section.key === "messages" && data.searchingMessages),
  );
  if (
    !found.some((section) => section.items.length > 0) &&
    !data.searchingMessages &&
    (scope === "all" || scope === "tasks")
  )
    found.push({
      key: "try",
      items: [{ kind: "create-task", id: "create-task", title: text }],
    });
  return found;
}

/** The rows the arrow keys go through, in order. */
export function rowsOf<TActionId extends string = ActionId>(
  sections: readonly Section<TActionId>[],
): PaletteItem<TActionId>[] {
  return sections.flatMap((section) => section.items);
}

/** The row `step` rows from `id` (wrapping around), or the first. */
export function moveSelection<TActionId extends string = ActionId>(
  rows: readonly PaletteItem<TActionId>[],
  id: string | undefined,
  step: number,
): string | undefined {
  if (rows.length === 0) return undefined;
  const at = rows.findIndex((item) => item.id === id);
  if (at === -1) return rows[step < 0 ? rows.length - 1 : 0]!.id;
  return rows[(at + step + rows.length * 2) % rows.length]!.id;
}

/** The first row of the next section with rows (`step` 1) or of the one before (-1), wrapping. */
export function jumpSection<TActionId extends string = ActionId>(
  sections: readonly Section<TActionId>[],
  id: string | undefined,
  step: 1 | -1,
): string | undefined {
  const filled = sections.filter((section) => section.items.length > 0);
  if (filled.length === 0) return undefined;
  const at = filled.findIndex((section) =>
    section.items.some((item) => item.id === id),
  );
  const next = at === -1 ? 0 : (at + step + filled.length) % filled.length;
  return filled[next]!.items[0]!.id;
}
