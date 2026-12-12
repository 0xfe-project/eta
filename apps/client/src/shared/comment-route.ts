/**
 * Whom a comment being written would wake, said under the comment box before it is sent (#790).
 * The rule is the host's (`tasks.commentRoute`): asked again whenever what decides it changes (the
 * draft's @mentions, the note toggle, the task's status and executor). A run of the executor that
 * is going reads every comment on the task, woken or not, so that is said too.
 */
import type {
  AgentView,
  BoardTaskDetail,
  ProjectView,
  TaskActivityView,
  TaskCommentRoute,
} from "@eta/client-contracts";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import { effect, signal } from "nsh";
import { uiText } from "../i18n";
import { agentAllowedInProject } from "../services/agent-machine";
import { useHost } from "../services/host";
import { isActiveRunStatus } from "./task-runs";

/** Where a task's comment draft is kept: its document, and beside it its finished uploads. */
export const commentDraftKey = (origin: string | undefined, taskId: string) =>
  `eta.task-comment.v1.${JSON.stringify([origin, taskId])}`;

export const commentFilesKey = (origin: string | undefined, taskId: string) =>
  `eta.task-comment-files.v1.${JSON.stringify([origin, taskId])}`;

export interface TaskMentionMember {
  id: string;
  name: string;
  busy: boolean;
}

/**
 * The task's own agents first (its executor, who ran in it, who spoke on it), then the others,
 * disambiguated with `mentionLabel`.
 */
export function taskMentionMembers(params: {
  task: BoardTaskDetail | undefined;
  activity: readonly TaskActivityView[];
  agents: readonly AgentView[];
  projects: readonly ProjectView[];
  conversation: { projectId?: string | null } | undefined;
}): TaskMentionMember[] {
  const { task, activity, agents, projects, conversation } = params;
  const projectId = task?.projectId ?? conversation?.projectId;
  const project = projectId
    ? projects.find((entry) => entry.id === projectId)
    : undefined;
  const own = new Set<string>();
  if (task?.assigneeAgentId) own.add(task.assigneeAgentId);
  for (const run of task?.runs ?? []) if (run.agentId) own.add(run.agentId);
  for (const entry of activity)
    if (entry.actor.agentId) own.add(entry.actor.agentId);
  const allowed = agents.filter((agent) =>
    agentAllowedInProject(agent, project),
  );
  const ordered = [
    ...allowed.filter((agent) => own.has(agent.id)),
    ...allowed.filter((agent) => !own.has(agent.id)),
  ].map((agent) => ({ id: agent.id, name: agent.name, busy: false }));
  return ordered.map((member) => ({
    ...member,
    name: mentionLabel(member, ordered),
  }));
}

/**
 * Finds an active `@query` at the end of `text` (at start or after whitespace) for mention
 * autocomplete, returning `{ start, query }` or `undefined`.
 */
export function activeMentionQuery(
  text: string,
): { start: number; query: string } | undefined {
  const match = text.match(/(?:^|\s)@([^\s@]*)$/);
  if (!match) return undefined;
  const full = match[0];
  const atOffset = full.lastIndexOf("@");
  const start = (match.index ?? 0) + atOffset;
  return { start, query: match[1] ?? "" };
}

/** Replaces the active `@query` at `start` with `@name `. */
export function applyMentionSelection(
  text: string,
  start: number,
  name: string,
): string {
  return `${text.slice(0, start)}@${name} `;
}

/** Extracts mentioned agent IDs from `text` by matching `@Name` tokens against `members`. */
export function extractMentionsFromText(
  text: string,
  members: readonly TaskMentionMember[],
): string[] {
  if (!text.includes("@") || members.length === 0) return [];
  const sorted = [...members].sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "@") continue;
    if (i > 0 && !/\s/.test(text[i - 1]!)) continue;
    const rest = text.slice(i + 1);
    const matched = sorted.find((m) => {
      if (!rest.startsWith(m.name)) return false;
      const after = rest[m.name.length];
      return after === undefined || /[\s.,!?;:)\]]/.test(after);
    });
    if (matched && !seen.has(matched.id)) {
      seen.add(matched.id);
      found.push(matched.id);
    }
  }
  return found;
}

/** Formats the wake-routing preview line under a task comment box. */
export function commentRouteLine(
  route: TaskCommentRoute | undefined,
  opts: {
    running: boolean;
    executorName: string | undefined;
    agentName: (agentId: string) => string | undefined;
  },
): string {
  if (!route) return "";
  const name = (agentId: string) =>
    opts.agentName(agentId) ?? uiText("theExecutor");
  const into = opts.running
    ? uiText("commentIntoTurn", {
        agent: opts.executorName ?? uiText("theExecutor"),
      })
    : "";
  let wakes: string;
  if (route.reason === "executor") {
    // A running executor is not woken: it reads the comment in the turn it is in.
    wakes = into
      ? ""
      : uiText("commentWakesExecutor", {
          agent: name(route.recipients[0]!.agentId),
        });
  } else if (route.reason === "mention") {
    wakes = uiText("commentWakesMentioned", {
      agents: route.recipients
        .map((recipient) => name(recipient.agentId))
        .join(uiText("listSeparator")),
    });
  } else {
    wakes = uiText(
      route.quiet === "wake_off"
        ? "commentQuietNote"
        : route.quiet === "not_worked"
          ? "commentQuietNotWorked"
          : route.quiet === "no_executor"
            ? "commentQuietNoExecutor"
            : "commentWakesNobody",
    );
  }
  return [wakes, into].filter(Boolean).join(" · ");
}

export interface CommentRouteSource {
  id: () => string;
  task: () => BoardTaskDetail | undefined;
  executorName: () => string | undefined;
}

export function useCommentRoute(
  source: CommentRouteSource,
  mentions: () => readonly string[],
  note: () => boolean,
) {
  const host = useHost();
  const route = signal<TaskCommentRoute | undefined>(undefined);
  let asked = 0;
  let last = "";
  effect(() => {
    const task = source.task();
    const taskId = source.id();
    if (!task || !host.can("tasks.commentRoute")) return;
    const wanted = {
      taskId,
      mentions: [...mentions()],
      wake: note() ? (false as const) : undefined,
    };
    // What the answer depends on: asked again only when one of these changes.
    const key = JSON.stringify([
      taskId,
      wanted.mentions,
      note(),
      task.status,
      task.assigneeAgentId,
      task.subtasks?.total ?? 0,
    ]);
    if (key === last) return;
    last = key;
    const mine = ++asked;
    host
      .call<{ route: TaskCommentRoute }>("tasks", "commentRoute", wanted)
      .then(
        (answer) => {
          if (mine === asked) route.set(answer.route);
        },
        () => {
          if (mine === asked) route.set(undefined);
        },
      );
  });
  /** The executor's run that is going, which reads the comment in its turn. */
  const running = () =>
    source
      .task()
      ?.runs.some(
        (run) => run.agentId === null && isActiveRunStatus(run.status),
      ) ?? false;
  /** The line under the box, or "" until the host has answered. */
  const line = () =>
    commentRouteLine(route(), {
      running: running(),
      executorName: source.executorName(),
      agentName: (agentId) => host.agent(agentId)?.name,
    });
  return { route, line, running };
}
