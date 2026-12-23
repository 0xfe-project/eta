import type {
  BoardTaskDetail,
  BoardTaskView,
  CaptainOperationView,
  InboxResponse,
  InteractionView,
  MessageView,
  RoutineSchedule,
  RoutineSummary,
  RoutineTrigger,
  TaskActivityView,
  TaskMoveAnswer,
  TaskPullRequestView,
  TaskRunChoices,
} from "@eta/client-contracts";
import { uiText } from "../i18n";
import { draftData, routineDraftData, taskExecutorId } from "./chat-helpers";
import {
  formatTriggerConfigSummary,
  scheduleFor,
  scheduleLabel,
  triggerModeLabel,
  triggerTargetLabel,
} from "./routines/schedule";
import { taskNeedsUserAttention } from "./task-facts";

export type InboxFilterGroup = "all" | "question" | "task" | "other";

type InboxVariant =
  | "question"
  | "review"
  | "blocked"
  | "draft"
  | "routine_draft"
  | "proposal"
  | "routine";

interface InboxItemBase {
  id: string;
  group: Exclude<InboxFilterGroup, "all">;
  variant: InboxVariant;
  timestamp: number;
  agentId: string | null;
  conversationId: string | null;
  taskId: string | null;
  routineId: string | null;
}

interface QuestionInboxItem extends InboxItemBase {
  group: "question";
  variant: "question";
  interaction: InteractionView;
}

interface ReviewInboxItem extends InboxItemBase {
  group: "task";
  variant: "review";
  task: BoardTaskView;
}

interface BlockedInboxItem extends InboxItemBase {
  group: "task";
  variant: "blocked";
  task: BoardTaskView;
}

interface DraftInboxItem extends InboxItemBase {
  group: "task";
  variant: "draft";
  message: MessageView;
}

interface RoutineDraftInboxItem extends InboxItemBase {
  group: "other";
  variant: "routine_draft";
  message: MessageView;
}

interface ProposalInboxItem extends InboxItemBase {
  group: "other";
  variant: "proposal";
  operation: CaptainOperationView;
}

interface RoutineInboxItem extends InboxItemBase {
  group: "other";
  variant: "routine";
  routine: RoutineSummary;
}

export type NextInboxItem =
  | QuestionInboxItem
  | ReviewInboxItem
  | BlockedInboxItem
  | DraftInboxItem
  | RoutineDraftInboxItem
  | ProposalInboxItem
  | RoutineInboxItem;

/** A GitHub pull request link extracted from task comments or summaries. */
export interface InboxPullRequestLink {
  url: string;
  number: number;
}

/** Known localized i18n keys for Captain proposal fields. */
type ProposalFieldKey =
  | "agent"
  | "proposalMemory"
  | "proposalContent"
  | "proposalDirectory"
  | "proposalMembers"
  | "proposalSteward"
  | "proposalPurpose"
  | "proposalPersona"
  | "proposalModel"
  | "proposalThinkingLevel"
  | "proposalRuntime"
  | "proposalWhen"
  | "proposalSchedule"
  | "proposalTrigger"
  | "proposalTimezone"
  | "proposalBrief";

export interface ProposalFieldRow {
  /** Localized i18n key when the field is a known Captain proposal field. */
  key: ProposalFieldKey | null;
  /** Raw payload key for unknown/generic operation kinds. */
  rawKey?: string;
  value: string;
  mono?: boolean;
}

export type ProposalKindKey =
  | "proposalNewGroup"
  | "proposalNewAgent"
  | "proposalNewRoutine"
  | "proposalDeleteAgent"
  | "proposalDeleteMemory"
  | "proposalSetPrompt";

const pullPattern = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/(\d+)/g;

const richPullPattern =
  /https:\/\/(?:github\.com|[\w.-]+\.ghe\.com|git\.[\w.-]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/#][^\s)>\]"'`]*)?/g;

const singlePullPattern =
  /^https:\/\/(?:github\.com|[\w.-]+\.ghe\.com|git\.[\w.-]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/#][^\s)>\]"'`]*)?$/;

export interface ParsedPullRequestUrl {
  /** Canonical PR URL without subpath/anchor fragments. */
  url: string;
  /** `owner/name`. */
  repo: string;
  number: number;
}

/** Parses a GitHub or GitHub Enterprise pull request URL into canonical `{ url, repo, number }`. */
export function parsePullRequestUrl(raw: string): ParsedPullRequestUrl | null {
  const trimmed = raw.trim();
  const match = singlePullPattern.exec(trimmed);
  if (!match) return null;
  const repo = match[1]!;
  const number = Number(match[2]);
  if (!Number.isFinite(number) || number <= 0) return null;
  const originMatch = /^https:\/\/[^/]+/.exec(trimmed);
  const origin = originMatch ? originMatch[0] : "https://github.com";
  return {
    url: `${origin}/${repo}/pull/${number}`,
    repo,
    number,
  };
}

/** Formats `#number` for same-repo PRs or `repo#number` for cross-repo PRs. */
export function formatPrShortRef(
  pr: { repo: string; number: number; isCrossRepo?: boolean },
  primaryRepo?: string,
): string {
  const cross =
    pr.isCrossRepo ??
    Boolean(primaryRepo && pr.repo.toLowerCase() !== primaryRepo.toLowerCase());
  if (!cross) return `#${pr.number}`;
  return `${pr.repo}#${pr.number}`;
}

function collectPullUrls(
  texts: readonly (string | null | undefined)[],
): ParsedPullRequestUrl[] {
  const seen = new Map<string, ParsedPullRequestUrl>();
  for (const text of texts) {
    for (const match of (text ?? "").matchAll(richPullPattern)) {
      const parsed = parsePullRequestUrl(match[0]);
      if (!parsed) continue;
      const key = `${parsed.repo.toLowerCase()}#${parsed.number}`;
      if (!seen.has(key)) seen.set(key, parsed);
    }
  }
  return [...seen.values()];
}

/**
 * Separates structured deliverable PRs from historical/superseded PR links:
 * 1. Host-supplied `detail.pullRequests` (bound to `workspace.branch` / `github_pr` probe) lead.
 * 2. PR URLs in the executor's `finish_task` summary merge in as fallback deliverables (older hosts).
 * 3. PR URLs appearing only in `description` or earlier comments stay in `referenced` and are
 *    never promoted to top-level Deliverables.
 */
export function extractTaskPulls(input: {
  detail?: BoardTaskDetail;
  summary?: string | null;
  description?: string | null;
  comments?: readonly (string | null | undefined)[];
  primaryRepo?: string;
}): {
  deliverables: TaskPullRequestView[];
  referenced: TaskPullRequestView[];
} {
  const deliverables: TaskPullRequestView[] = [];
  const deliverableKeys = new Set<string>();

  for (const pr of input.detail?.pullRequests ?? []) {
    const key = `${pr.repo.toLowerCase()}#${pr.number}`;
    if (deliverableKeys.has(key)) continue;
    deliverableKeys.add(key);
    deliverables.push({ ...pr });
  }

  for (const parsed of collectPullUrls([input.summary])) {
    const key = `${parsed.repo.toLowerCase()}#${parsed.number}`;
    if (deliverableKeys.has(key)) continue;
    deliverableKeys.add(key);
    deliverables.push({
      url: parsed.url,
      repo: parsed.repo,
      number: parsed.number,
      state: "open",
      source: "summary",
    });
  }

  const primaryRepo =
    input.primaryRepo ??
    (deliverables.length > 0 ? deliverables[0]!.repo : undefined);

  const annotate = (pr: TaskPullRequestView): TaskPullRequestView => ({
    ...pr,
    isCrossRepo:
      pr.isCrossRepo ??
      Boolean(
        primaryRepo && pr.repo.toLowerCase() !== primaryRepo.toLowerCase(),
      ),
  });

  const referenced: TaskPullRequestView[] = [];
  const referencedKeys = new Set<string>();
  for (const parsed of collectPullUrls([
    input.description,
    ...(input.comments ?? []),
  ])) {
    const key = `${parsed.repo.toLowerCase()}#${parsed.number}`;
    if (deliverableKeys.has(key) || referencedKeys.has(key)) continue;
    referencedKeys.add(key);
    referenced.push(
      annotate({
        url: parsed.url,
        repo: parsed.repo,
        number: parsed.number,
        state: "open",
        source: "summary",
      }),
    );
  }

  return {
    deliverables: deliverables.map(annotate),
    referenced,
  };
}

/** The newest report (`sent`) or failure (`failed`) a routine has for the user. */
export function latestAttentionRun(
  routine: RoutineSummary,
): RoutineSummary["runs"][number] | undefined {
  return routine.runs.find(
    (run) => run.status === "sent" || run.status === "failed",
  );
}

/** Recent `sent` or `failed` runs of a routine, newest first. */
export function recentAttentionRuns(
  routine: RoutineSummary,
  limit = 3,
): RoutineSummary["runs"][number][] {
  return routine.runs
    .filter((run) => run.status === "sent" || run.status === "failed")
    .slice(0, limit);
}

/**
 * Aggregates all pending sources (agent questions, in-review tasks, blocked tasks, pending task
 * drafts, pending Captain proposals, and routines with unseen failures/reports) into a single
 * newest-first list for the desktop Inbox page & sidebar badge.
 */
export function buildInboxItems(sources: {
  pending: readonly InteractionView[];
  tasks: readonly BoardTaskView[];
  drafts?: readonly MessageView[];
  routineDrafts?: readonly MessageView[];
  operations: readonly CaptainOperationView[];
  routines: readonly RoutineSummary[];
}): NextInboxItem[] {
  const items: NextInboxItem[] = [];

  for (const interaction of sources.pending) {
    if (interaction.status !== "pending") continue;
    items.push({
      id: `q:${interaction.id}`,
      group: "question",
      variant: "question",
      timestamp: interaction.updatedAt || interaction.createdAt,
      agentId: interaction.agentId,
      conversationId: interaction.conversationId,
      taskId: interaction.taskId ?? null,
      routineId: null,
      interaction,
    });
  }

  for (const task of sources.tasks) {
    if (!taskNeedsUserAttention(task)) continue;
    const variant = task.status === "blocked" ? "blocked" : "review";
    items.push({
      id: `t:${task.id}`,
      group: "task",
      variant,
      timestamp: task.updatedAt || task.createdAt,
      agentId: taskExecutorId(task),
      conversationId: task.conversationId,
      taskId: task.id,
      routineId: null,
      task,
    });
  }

  for (const draft of sources.drafts ?? []) {
    if (draft.kind !== "task_draft" || draftData(draft).discarded === true) {
      continue;
    }
    items.push({
      id: `d:${draft.id}`,
      group: "task",
      variant: "draft",
      timestamp: draft.updatedAt || draft.createdAt,
      agentId: draftData(draft).assignee ?? draft.agentId,
      conversationId: draft.conversationId,
      taskId: null,
      routineId: null,
      message: draft,
    });
  }

  for (const draft of sources.routineDrafts ?? []) {
    if (
      draft.kind !== "routine_draft" ||
      routineDraftData(draft).discarded === true
    ) {
      continue;
    }
    items.push({
      id: `rd:${draft.id}`,
      group: "other",
      variant: "routine_draft",
      timestamp: draft.updatedAt || draft.createdAt,
      agentId: draft.agentId,
      conversationId: draft.conversationId,
      taskId: null,
      routineId: null,
      message: draft,
    });
  }

  for (const operation of sources.operations) {
    if (!operation.requiresApproval || operation.status !== "pending") continue;
    const origin =
      typeof operation.payload.originConversationId === "string"
        ? operation.payload.originConversationId
        : null;
    items.push({
      id: `p:${operation.id}`,
      group: "other",
      variant: "proposal",
      timestamp: operation.updatedAt || operation.createdAt,
      agentId: null,
      conversationId: origin,
      taskId: null,
      routineId: null,
      operation,
    });
  }

  for (const routine of sources.routines) {
    if (!routine.unseenFailures && !routine.unseenReports) continue;
    const latestRun = latestAttentionRun(routine);
    items.push({
      id: `r:${routine.id}`,
      group: "other",
      variant: "routine",
      timestamp:
        latestRun?.finishedAt ?? latestRun?.startedAt ?? routine.updatedAt,
      agentId: null,
      conversationId: null,
      taskId: null,
      routineId: routine.id,
      routine,
    });
  }

  items.sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
  return items;
}

/** The host sections the pending list is built from, as every client surface sees them. */
export interface InboxHost {
  pending: () => InteractionView[];
  tasks: () => BoardTaskView[];
  list: <T>(target: string, key?: string) => T[];
}

/**
 * The one inbox list behind both the Pending page and every Pending badge. Do not count the
 * `inbox` section directly: it also carries settled questions, and it knows nothing about the
 * tasks, drafts, proposals, or routine reports that wait in the same list.
 */
export function inboxItemsFromHost(host: InboxHost): NextInboxItem[] {
  return buildInboxItems({
    pending: host.pending(),
    tasks: host.tasks(),
    drafts: host.list<MessageView>("tasks", "drafts"),
    routineDrafts: host.list<MessageView>("routines", "drafts"),
    operations: host.list<CaptainOperationView>("captain", "operations"),
    routines: host.list<RoutineSummary>("routines"),
  });
}

/** Filters inbox items by category tab (`all`, `question`, `task`, `other`). */
export function filterInboxItems(
  items: readonly NextInboxItem[],
  filter: InboxFilterGroup,
): NextInboxItem[] {
  if (filter === "all") return [...items];
  return items.filter((item) => item.group === filter);
}

/** Counts inbox items per filter group (`all`, `question`, `task`, `other`). */
export function countInboxGroups(
  items: readonly NextInboxItem[],
): Record<InboxFilterGroup, number> {
  const counts: Record<InboxFilterGroup, number> = {
    all: items.length,
    question: 0,
    task: 0,
    other: 0,
  };
  for (const item of items) {
    counts[item.group] += 1;
  }
  return counts;
}

/**
 * Resolves which inbox item should be selected, preserving in-place selection
 * when the previously selected item is resolved and disappears from the list.
 */
export function resolveInboxSelection(
  list: readonly NextInboxItem[],
  selectedId: string,
  lastIndex: number,
): { selected: NextInboxItem | undefined; nextIndex: number } {
  if (!list.length) return { selected: undefined, nextIndex: 0 };
  if (selectedId) {
    const exactIndex = list.findIndex((item) => item.id === selectedId);
    if (exactIndex >= 0) {
      return { selected: list[exactIndex], nextIndex: exactIndex };
    }
    const fallbackIndex = Math.max(0, Math.min(lastIndex, list.length - 1));
    return { selected: list[fallbackIndex], nextIndex: fallbackIndex };
  }
  return { selected: list[0], nextIndex: 0 };
}

/**
 * Toggles an option in a question's selection list.
 * Supports unselecting in single-choice mode so users can switch to a freeform answer.
 */
export function toggleQuestionOption(
  current: readonly string[],
  option: string,
  multi: boolean,
): string[] {
  if (current.includes(option)) {
    return current.filter((item) => item !== option);
  }
  return multi ? [...current, option] : [option];
}

/**
 * Builds the `InboxResponse` payload for an agent question:
 * - If one or more options are selected, sends `selection` with optional `comment`.
 * - Otherwise, if freeform text is non-empty, sends `freeform`.
 * - Returns `null` when neither options nor freeform text are provided.
 */
export function buildQuestionResponse(
  selections: readonly string[],
  freeformText: string,
): InboxResponse | null {
  const trimmed = freeformText.trim();
  if (selections.length > 0) {
    return {
      kind: "selection",
      selections: [...selections],
      comment: trimmed || undefined,
    };
  }
  if (trimmed) {
    return { kind: "freeform", text: trimmed };
  }
  return null;
}

/**
 * Finds the executor's `finish_task` summary comment: the executor's last comment
 * before the latest status move into `task.status` (or its newest comment when no
 * such move is on the timeline).
 */
export function extractTaskSummaryComment(
  activity: readonly TaskActivityView[],
  task: BoardTaskView,
): TaskActivityView | undefined {
  const executorId = taskExecutorId(task);
  let movedIndex = -1;
  for (let i = activity.length - 1; i >= 0; i -= 1) {
    const entry = activity[i]!;
    if (entry.kind === "status" && entry.data.to === task.status) {
      movedIndex = i;
      break;
    }
  }
  const isExecutorComment = (entry: TaskActivityView) =>
    entry.kind === "comment" &&
    entry.actor.kind === "agent" &&
    (executorId === null || entry.actor.agentId === executorId) &&
    !!entry.body?.trim();

  if (movedIndex >= 0) {
    for (let i = movedIndex - 1; i >= 0; i -= 1) {
      if (isExecutorComment(activity[i]!)) return activity[i];
    }
  }
  for (let i = activity.length - 1; i >= 0; i -= 1) {
    if (isExecutorComment(activity[i]!)) return activity[i];
  }
  return undefined;
}

/** Recent comments and artifact publications on a task, excluding the summary comment. */
export function extractRecentTaskActivity(
  activity: readonly TaskActivityView[],
  summaryId?: string,
  limit = 3,
): TaskActivityView[] {
  return activity
    .filter(
      (entry) =>
        (entry.kind === "comment" || entry.kind === "artifact") &&
        entry.id !== summaryId,
    )
    .slice(-limit);
}

/** GitHub pull requests named in a task's words, deduplicated in order of first mention. */
export function extractPullRequests(
  texts: readonly (string | null | undefined)[],
): InboxPullRequestLink[] {
  const seen = new Map<string, number>();
  for (const text of texts) {
    for (const match of (text ?? "").matchAll(pullPattern)) {
      const url = match[0];
      if (!seen.has(url)) seen.set(url, Number(match[1]));
    }
  }
  return [...seen].map(([url, number]) => ({ url, number }));
}

/** Whether a blocked task is waiting on a cancelled prerequisite task. */
export function isTaskWaitingOnCancelled(task: BoardTaskView): boolean {
  if (task.status !== "blocked") return false;
  const fromDeps = (task.dependsOn ?? []).some(
    (edge) => edge.status === "cancelled" || edge.state === "cancelled",
  );
  if (fromDeps) return true;
  return (task.waitingOn ?? []).some((edge) => edge.state === "cancelled");
}

/** Human-readable display title for a Captain operation proposal. */
export function proposalDisplayTitle(op: CaptainOperationView): string {
  const raw = op.payload.name ?? op.payload.title;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  // What is about to be allowed reaches one agent, or all of them.
  if (op.kind === "set_prompt" && op.payload.kind === "base")
    return uiText("proposalSetBasePrompt");
  if (op.kind === "set_prompt" && op.payload.kind === "persona")
    return uiText("proposalSetPersona");
  return proposalKindName(op.kind);
}

/** What a proposal asks for, in the user's language where the kind is known. */
export function proposalKindName(kind: string): string {
  const key = proposalKindKey(kind);
  return key ? uiText(key) : kind.replaceAll("_", " ");
}

/** Whether approving a proposal makes something: the others change or delete what there is. */
export const proposalCreates = (kind: string) => kind.startsWith("create_");

/** Maps known Captain proposal kinds to their localized i18n key. */
export function proposalKindKey(kind: string): ProposalKindKey | null {
  switch (kind) {
    case "create_group":
      return "proposalNewGroup";
    case "create_agent":
      return "proposalNewAgent";
    case "create_routine":
      return "proposalNewRoutine";
    case "delete_agent":
      return "proposalDeleteAgent";
    case "delete_memory":
      return "proposalDeleteMemory";
    case "set_prompt":
      return "proposalSetPrompt";
    default:
      return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRoutineSchedule(value: unknown): RoutineSchedule | null {
  if (!isPlainRecord(value) || typeof value.kind !== "string") return null;
  switch (value.kind) {
    case "daily":
      return typeof value.time === "string"
        ? { kind: "daily", time: value.time }
        : null;
    case "weekly":
      return typeof value.time === "string" && Array.isArray(value.days)
        ? {
            kind: "weekly",
            time: value.time,
            days: value.days.filter(
              (day): day is number => typeof day === "number",
            ),
          }
        : null;
    case "hourly":
      return typeof value.every === "number"
        ? ({ kind: "hourly", every: value.every } as RoutineSchedule)
        : null;
    case "cron":
      return typeof value.cron === "string"
        ? { kind: "cron", cron: value.cron }
        : null;
    default:
      return null;
  }
}

function asRoutineTrigger(value: unknown): RoutineTrigger | null {
  if (!isPlainRecord(value)) return null;
  if (
    typeof value.provider !== "string" ||
    typeof value.source !== "string" ||
    typeof value.trigger !== "string"
  ) {
    return null;
  }
  return {
    provider: value.provider,
    source: value.source,
    trigger: value.trigger,
    accountId: typeof value.accountId === "string" ? value.accountId : null,
    config: isPlainRecord(value.config) ? value.config : undefined,
    mode: value.mode === "webhook" || value.mode === "poll" ? value.mode : null,
    pollingIntervalMinutes:
      typeof value.pollingIntervalMinutes === "number"
        ? value.pollingIntervalMinutes
        : null,
  };
}

function formatProposalTrigger(trigger: RoutineTrigger): string {
  const parts = [triggerTargetLabel(trigger)];
  const mode = triggerModeLabel(trigger.mode, trigger.pollingIntervalMinutes);
  if (mode) parts.push(mode);
  if (trigger.accountId) parts.push(trigger.accountId);
  const configSummary = formatTriggerConfigSummary(trigger.config);
  if (configSummary) parts.push(configSummary);
  return parts.join(" · ");
}

/**
 * Extracts structured, human-readable fields for a Captain proposal (`create_group`,
 * `create_agent`, `create_routine`, `delete_agent`, `delete_memory`, `set_prompt`), resolving agent IDs and formatting schedules/triggers.
 * Falls back to filtered payload rows for unknown operation kinds.
 */
export function extractProposalFields(
  op: CaptainOperationView,
  resolveAgentName: (id: string) => string | undefined,
): ProposalFieldRow[] {
  const payload = op.payload;
  const str = (key: string) =>
    typeof payload[key] === "string" ? (payload[key] as string).trim() : "";
  const names = (ids: unknown) =>
    Array.isArray(ids)
      ? ids
          .map((id) => resolveAgentName(String(id)) ?? String(id))
          .filter(Boolean)
          .join(", ")
      : "";

  const pushKnown = (
    rows: ProposalFieldRow[],
    key: ProposalFieldKey,
    value: string,
    mono?: boolean,
  ) => {
    if (value.trim()) rows.push({ key, value: value.trim(), mono });
  };

  const rows: ProposalFieldRow[] = [];
  switch (op.kind) {
    case "create_group":
      pushKnown(
        rows,
        "proposalDirectory",
        str("path") || str("projectName"),
        true,
      );
      pushKnown(rows, "proposalMembers", names(payload.memberIds));
      pushKnown(
        rows,
        "proposalSteward",
        payload.stewardId ? names([payload.stewardId]) : "",
      );
      return rows;
    case "create_agent": {
      pushKnown(rows, "proposalPurpose", str("purpose"));
      const runtime = str("runtime");
      if (!runtime || runtime === "eta") {
        pushKnown(rows, "proposalPersona", str("persona"));
      }
      pushKnown(rows, "proposalModel", str("model"), true);
      pushKnown(rows, "proposalThinkingLevel", str("thinkingLevel"), true);
      pushKnown(rows, "proposalRuntime", runtime, true);
      return rows;
    }
    case "create_routine": {
      const schedule = asRoutineSchedule(payload.schedule);
      const trigger = asRoutineTrigger(payload.trigger);
      const timezone = str("timezone");
      const scheduleValue = schedule
        ? timezone
          ? scheduleFor(schedule, timezone)
          : scheduleLabel(schedule)
        : "";
      const triggerValue = trigger ? formatProposalTrigger(trigger) : "";
      const whenText =
        str("scheduleText") ||
        [scheduleValue, triggerValue].filter(Boolean).join(" + ");
      pushKnown(rows, "proposalWhen", whenText);
      if (scheduleValue && scheduleValue !== whenText) {
        pushKnown(rows, "proposalSchedule", scheduleValue);
      }
      if (triggerValue && triggerValue !== whenText) {
        pushKnown(rows, "proposalTrigger", triggerValue);
      }
      pushKnown(rows, "proposalTimezone", timezone, true);
      pushKnown(rows, "proposalBrief", str("brief"));
      return rows;
    }
    case "delete_agent":
      pushKnown(rows, "agent", names([payload.agentId]));
      return rows;
    case "delete_memory":
      pushKnown(rows, "agent", names([payload.agentId]));
      pushKnown(rows, "proposalMemory", str("memoryId"), true);
      return rows;
    case "set_prompt":
      // The base instructions are everyone's, whichever agent the request names.
      pushKnown(
        rows,
        "agent",
        payload.kind === "base"
          ? uiText("proposalEveryAgent")
          : names([payload.subjectId]),
      );
      pushKnown(rows, "proposalContent", str("content"));
      return rows;
    default: {
      for (const [k, v] of Object.entries(payload)) {
        if (
          v === null ||
          v === undefined ||
          k === "originConversationId" ||
          k === "messageId" ||
          k === "description" ||
          k === "reason" ||
          k === "name" ||
          k === "title"
        ) {
          continue;
        }
        const val = Array.isArray(v)
          ? v.join(", ")
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
        if (!val.trim()) continue;
        rows.push({
          key: null,
          rawKey: k,
          value: val,
          mono: k === "path" || k === "dir" || k === "projectPath",
        });
      }
      return rows.slice(0, 6);
    }
  }
}

/** Whether moving a task requires user confirmation before proceeding. */
export function taskMoveNeedsConfirm(answer: TaskMoveAnswer): boolean {
  return answer.ambiguous || answer.stopsRuns;
}

/** Pure choice descriptor for ambiguous task status moves. */
export interface TaskMoveOption {
  key: "start" | "only" | "keep" | "stop";
  continuesRun?: boolean;
  choices: TaskRunChoices;
}

/** Computes selectable options from a host `tasks.moveAnswer` response. */
export function taskMoveOptions(answer: TaskMoveAnswer): TaskMoveOption[] {
  const { choices, causes } = answer;
  if (choices.includes("start")) {
    return [
      {
        key: "start",
        continuesRun: causes.includes("run_would_continue"),
        choices: { start: true },
      },
      { key: "only", choices: {} },
    ];
  }
  if (choices.includes("stopRun")) {
    return [
      { key: "keep", choices: {} },
      { key: "stop", choices: { stopRun: true } },
    ];
  }
  return [];
}

/** Deep-link target preserving both the Automation routine and failing/selected run ID. */
export interface RoutineDeepLink {
  routineId: string;
  runId?: string;
}

/** Resolves the routine & run anchor for an Inbox routine-attention item. */
export function resolveRoutineDeepLink(
  item: NextInboxItem | undefined,
): RoutineDeepLink | null {
  if (!item || item.variant !== "routine") return null;
  const latest = latestAttentionRun(item.routine);
  return {
    routineId: item.routine.id,
    runId: latest?.id,
  };
}

/** Moves the active Inbox selection forward or backward within the visible filtered list. */
export function stepInboxSelection(
  items: readonly NextInboxItem[],
  currentId: string | undefined,
  delta: -1 | 1,
): string | undefined {
  if (items.length === 0) return undefined;
  const idx = currentId ? items.findIndex((item) => item.id === currentId) : -1;
  if (idx < 0) {
    return (delta > 0 ? items[0] : items[items.length - 1])?.id;
  }
  const nextIdx = Math.max(0, Math.min(items.length - 1, idx + delta));
  return items[nextIdx]?.id;
}
