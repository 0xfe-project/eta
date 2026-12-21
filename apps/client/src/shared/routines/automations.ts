import type {
  ConversationSummary,
  FeedbackView,
  HourlyStep,
  MessageView,
  RoutineDraftData,
  RoutineInfo,
  RoutineModeBadge,
  RoutineResults,
  RoutineSchedule,
  RoutinesStatus,
  RoutineSummary,
  RoutineTrigger,
  RoutineTriggerMode,
  RoutineTriggerView,
  RunListing,
  RunStatus,
  RunView,
  TriggerCatalogItem,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import type { TriggerConfigField } from "./trigger-config";
import { formatLocale, localizedText, uiText } from "../../i18n";
import {
  clockDistance,
  clockTime,
  feedTime,
  runAgo,
  scheduleLabel,
  shortDate,
} from "./schedule";
import {
  buildTriggerConfigPayload,
  validateTriggerField,
} from "./trigger-config";
import { providerText, sourceText, triggerNameText } from "./trigger-text";

export type RoutineTriggerKind = "schedule" | "trigger" | "both";
export type HealthBarState = "ok" | "fail" | "skip" | "running";

export interface PartitionedRoutines {
  attention: RoutineSummary[];
  active: RoutineSummary[];
  paused: RoutineSummary[];
}

export interface TriggerSourceOption {
  provider: string;
  source: string;
  label: string;
}

export interface TriggerAccountOption {
  id: string;
  label: string;
}

/** Setting key used by `captain.setSetting` to enable Captain's routine supervisor. */
export const CAPTAIN_SUPERVISOR_SETTING_KEY = "supervisorEnabled";

const MAX_TRIGGER_POLL_MINUTES = 7 * 24 * 60;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const HEALTH_WINDOW = 7;

/** Split routines into Needs Attention (enabled + unseen report/failure), Active, and Paused. */
export function partitionRoutines(
  routines: readonly RoutineSummary[],
): PartitionedRoutines {
  const attention: RoutineSummary[] = [];
  const active: RoutineSummary[] = [];
  const paused: RoutineSummary[] = [];
  for (const item of routines) {
    if (item.enabled) {
      active.push(item);
      if (item.unseenReports > 0 || item.unseenFailures > 0) {
        attention.push(item);
      }
    } else {
      paused.push(item);
    }
  }
  return { attention, active, paused };
}

/** Whether a routine's latest attention state is a failure rather than a normal unread report. */
export function routineHasFailure(routine: RoutineSummary): boolean {
  if (routine.unseenFailures > 0) return true;
  const latest = routine.runs[0];
  return latest?.status === "failed";
}

/** Whether a routine is currently executing (either locally dispatched or active on host). */
export function routineIsRunning(
  routine: Pick<RoutineSummary, "id" | "runs">,
  localRunningIds?: Readonly<Record<string, boolean>>,
): boolean {
  return Boolean(
    localRunningIds?.[routine.id] ||
      routine.runs.some((run) => run.status === "running"),
  );
}

/** Whether an enabled routine's event trigger is currently in an error state. */
export function routineTriggerHasError(
  routine: Pick<RoutineInfo, "enabled" | "trigger">,
): boolean {
  return Boolean(routine.enabled && routine.trigger?.status === "error");
}

/** Tone of a duty roster row's next-run status line: red only for a live trigger error. */
export type RoutineNextStatusTone = "red" | "muted";

/**
 * A duty roster row's status line for an enabled routine: the next scheduled run ("in 5
 * minutes"), or, for a schedule-less event trigger, its live state (error, disabled, its last
 * event, or listening). The caller shows nothing for paused routines.
 */
export function routineNextStatus(
  routine: Pick<RoutineInfo, "enabled" | "nextRunAt" | "schedule" | "trigger">,
): { text: string; tone: RoutineNextStatusTone } | null {
  if (!routine.enabled) return null;
  if (routine.nextRunAt) {
    return {
      text: uiText("nextWithCount", {
        clockDistance: clockDistance(routine.nextRunAt),
      }),
      tone: "muted",
    };
  }
  const trigger = routine.trigger ?? null;
  if (routine.schedule === null && trigger) {
    if (trigger.status === "error") {
      return { text: uiText("triggerErrorSummary"), tone: "red" };
    }
    if (trigger.status === "disabled") {
      return { text: uiText("triggerStatusDisabled"), tone: "muted" };
    }
    if (trigger.lastEventAt) {
      return {
        text: uiText("triggerLastEvent", {
          ago: runAgo(trigger.lastEventAt),
        }),
        tone: "muted",
      };
    }
    return { text: uiText("triggerListeningShort"), tone: "muted" };
  }
  return { text: uiText("noUpcomingRun"), tone: "muted" };
}

/**
 * One routine row's trigger observation caption: what the provider has seen, per its kind —
 * a web monitor's checks and changes, a file watch's paths and events, others' checks and
 * events. Empty while the trigger has nothing to say yet.
 */
export function routineTriggerObservation(trigger: RoutineTriggerView): string {
  const checked = () =>
    trigger.lastCheckedAt != null
      ? uiText("triggerLastCheckedAt", {
          time: feedTime(trigger.lastCheckedAt),
        })
      : null;
  const event = (changed: boolean) =>
    trigger.lastEventAt
      ? uiText(changed ? "triggerLastChangeAt" : "triggerLastEventAt", {
          time: feedTime(trigger.lastEventAt),
        })
      : uiText(changed ? "triggerNoChangesYet" : "triggerNoEventsYet");
  const watched = () =>
    trigger.watchedCount != null
      ? trigger.watchedCount === 1
        ? uiText("triggerWatchedPathsCount", { count: 1 })
        : uiText("triggerWatchedPathsCountPlural", {
            count: trigger.watchedCount,
          })
      : uiText("triggerNotWatching");
  if (trigger.provider === "web-monitor") {
    return [checked(), event(true)].filter(Boolean).join(" · ");
  }
  if (trigger.provider === "file-watch") {
    return [watched(), event(false)].filter(Boolean).join(" · ");
  }
  return [checked(), event(false)].filter(Boolean).join(" · ");
}

/** Human-readable explanation text for why Captain cannot currently run routines. */
export function captainOffReasonText(status?: RoutinesStatus | null): string {
  if (status?.reason === "no_model") {
    return uiText("captainHasNoModelChooseOne");
  }
  if (status?.reason === "supervisor_off") {
    return uiText("captainSupervisorOff");
  }
  return uiText("turnOnCaptainToResumeRoutines");
}

/** Compact human-readable schedule/trigger label for the duty roster column. */
export function routineScheduleSummary(
  routine: Pick<RoutineInfo, "schedule" | "trigger">,
): string {
  const hasSchedule = routine.schedule !== null;
  const trigger = routine.trigger ?? null;
  if (hasSchedule && trigger) {
    return `${scheduleLabel(routine.schedule)} · ${localizedText("Event", "事件")}`;
  }
  if (hasSchedule) {
    return scheduleLabel(routine.schedule);
  }
  if (trigger) {
    const prov = providerText(trigger.provider, trigger.provider);
    const src = sourceText(trigger.provider, trigger.source, trigger.source);
    const name = triggerNameText(
      trigger.provider,
      trigger.trigger,
      trigger.trigger,
    );
    return src && src !== prov ? `${src} · ${name}` : `${prov} · ${name}`;
  }
  return localizedText("Manual", "手动");
}

/** Convert up to 7 recent runs (newest-first input) into 7 oldest-to-newest health bars. */
export function routineHealthBars(
  runs: readonly Pick<RunListing, "status">[],
): HealthBarState[] {
  const recent = runs
    .slice(0, HEALTH_WINDOW)
    .reverse()
    .map((run): HealthBarState => {
      switch (run.status) {
        case "sent":
        case "no_news":
          return "ok";
        case "failed":
          return "fail";
        case "running":
          return "running";
        case "skipped":
        default:
          return "skip";
      }
    });
  return Array.from(
    { length: HEALTH_WINDOW },
    (_, index) => recent[index - (HEALTH_WINDOW - recent.length)] ?? "skip",
  );
}

/** Compact timestamp matching v73: "刚刚", "今天 09:00", "昨天 09:00", "2 天前", or short date. */
export function formatRunStamp(at: number, now = Date.now()): string {
  const diff = now - at;
  if (diff >= 0 && diff < MINUTE_MS) {
    return localizedText("Just now", "刚刚");
  }
  const target = new Date(at);
  const current = new Date(now);
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const startOfCurrent = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfCurrent - startOfTarget) / DAY_MS);

  if (dayDiff === 0) {
    return `${localizedText("Today", "今天")} ${clockTime(at)}`;
  }
  if (dayDiff === 1) {
    return `${localizedText("Yesterday", "昨天")} ${clockTime(at)}`;
  }
  if (dayDiff > 1 && dayDiff < 7) {
    return formatLocale() === "zh-CN" ? `${dayDiff} 天前` : `${dayDiff}d ago`;
  }
  if (dayDiff >= 7 && dayDiff < 30) {
    const weeks = Math.floor(dayDiff / 7);
    return formatLocale() === "zh-CN" ? `${weeks} 周前` : `${weeks}w ago`;
  }
  if (diff < HOUR_MS && diff >= 0) {
    const mins = Math.max(1, Math.floor(diff / MINUTE_MS));
    return formatLocale() === "zh-CN" ? `${mins} 分钟前` : `${mins}m ago`;
  }
  return shortDate(at);
}

/** Compact duration string for the run history selector ("38s", "1m 12s", "420ms"). */
export function formatRunDuration(
  run: Pick<RunListing, "startedAt" | "finishedAt" | "status">,
): string | undefined {
  if (
    run.finishedAt === null ||
    run.finishedAt < run.startedAt ||
    run.status === "skipped" ||
    run.status === "running"
  ) {
    return undefined;
  }
  const ms = run.finishedAt - run.startedAt;
  const seconds = Math.floor(ms / 1000);
  if (seconds < 1) return `${ms}ms`;
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return `${seconds}s`;
  const rem = seconds % 60;
  return rem > 0 ? `${minutes}m ${rem}s` : `${minutes}m`;
}

/** The report markdown without a leading heading that only repeats `run.title`. */
export function reportBody(run: Pick<RunView, "title" | "report">): string {
  const report = run.report ?? "";
  const heading = /^#{1,6}\s+(.+)\n*/.exec(report);
  return heading && heading[1]!.trim() === run.title?.trim()
    ? report.slice(heading[0].length)
    : report;
}

/** Headline summary for attention cards and the report reader title bar. */
export function runHeadline(
  run: Pick<RunListing, "title" | "status"> & {
    report?: string | null;
    error?: string | null;
  },
): string {
  if (run.title?.trim()) return run.title.trim();
  if (run.status === "failed" && run.error?.trim()) {
    return run.error.trim().split("\n")[0]!.trim();
  }
  if (run.report?.trim()) {
    const firstLine = run.report
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").trim())
      .find(Boolean);
    if (firstLine) return firstLine;
  }
  switch (run.status) {
    case "running":
      return localizedText("Running now…", "正在执行…");
    case "failed":
      return localizedText("Run failed", "执行失败");
    case "skipped":
      return localizedText("Run skipped", "本次已跳过");
    case "no_news":
      return localizedText("No updates to report", "本次无新增异常");
    case "sent":
      return localizedText("Report ready", "已生成报告");
  }
}

export function parseRoutineTriggerKind(
  routine?: Pick<RoutineInfo, "schedule" | "trigger"> | null,
): RoutineTriggerKind {
  if (!routine) return "schedule";
  const hasSchedule = routine.schedule !== null;
  const hasTrigger = routine.trigger !== null && routine.trigger !== undefined;
  if (hasSchedule && hasTrigger) return "both";
  if (hasTrigger) return "trigger";
  return "schedule";
}

export function buildRoutineSchedule(input: {
  kind: RoutineSchedule["kind"];
  time: string;
  days: readonly number[];
  every: HourlyStep;
  cron: string;
}): RoutineSchedule | undefined {
  switch (input.kind) {
    case "daily":
    case "weekly": {
      const trimmed = input.time.trim();
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return undefined;
      if (input.kind === "daily") return { kind: "daily", time: trimmed };
      if (input.days.length === 0) return undefined;
      return {
        kind: "weekly",
        time: trimmed,
        days: [...new Set(input.days)].sort((a, b) => a - b),
      };
    }
    case "hourly":
      return { kind: "hourly", every: input.every };
    case "cron": {
      const trimmed = input.cron.trim();
      if (trimmed.split(/\s+/).filter(Boolean).length !== 5) return undefined;
      return { kind: "cron", cron: trimmed };
    }
  }
}

/** Inline schedule validation hint when the user's schedule input is incomplete or invalid. */
export function scheduleValidationError(input: {
  kind: RoutineSchedule["kind"];
  time: string;
  days: readonly number[];
  cron: string;
}): string {
  switch (input.kind) {
    case "daily":
    case "weekly": {
      const trimmed = input.time.trim();
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) {
        return uiText("autoTimeInvalid");
      }
      return "";
    }
    case "cron": {
      const trimmed = input.cron.trim();
      if (trimmed.split(/\s+/).filter(Boolean).length !== 5) {
        return uiText("autoCronInvalid");
      }
      return "";
    }
    case "hourly":
      return "";
  }
}

const TARGET_SUFFIX_PATTERNS = [
  /\n*将汇报结果发送到「([^」]+)」群聊。\s*$/,
  /\n*Send the summary to group "([^"]+)"\.\s*$/,
] as const;

/** Strip any legacy appended target-group delivery suffix from a brief. */
export function stripTargetGroupSuffix(brief: string): string {
  let cleaned = brief.trim();
  for (const pattern of TARGET_SUFFIX_PATTERNS) {
    cleaned = cleaned.replace(pattern, "").trimEnd();
  }
  return cleaned;
}

/**
 * Prefer first-class `routine.conversationId` over legacy brief suffix parsing,
 * keeping regex fallback read-compat for older routines created before migration 0082.
 */
export function resolveRoutineConversationId(
  routine: Pick<RoutineInfo, "conversationId"> | null | undefined,
  brief: string,
  groups: readonly Pick<ConversationSummary, "id" | "name">[],
): { body: string; conversationId: string | null } {
  const direct =
    typeof routine?.conversationId === "string"
      ? routine.conversationId.trim()
      : "";
  if (direct !== "") {
    return { body: stripTargetGroupSuffix(brief), conversationId: direct };
  }
  const legacy = extractTargetGroupFromBrief(brief, groups);
  return {
    body: legacy.body,
    conversationId: legacy.groupId ? legacy.groupId : null,
  };
}

/** Extract a previously appended target-group delivery suffix from a brief when editing. */
export function extractTargetGroupFromBrief(
  brief: string,
  groups: readonly Pick<ConversationSummary, "id" | "name">[],
): { body: string; groupId: string } {
  for (const pattern of TARGET_SUFFIX_PATTERNS) {
    const match = pattern.exec(brief);
    if (match) {
      const groupName = match[1]!.trim();
      const found = groups.find((g) => g.name === groupName);
      if (found) {
        return {
          body: brief.slice(0, match.index).trimEnd(),
          groupId: found.id,
        };
      }
    }
  }
  return { body: brief, groupId: "" };
}

/** Combine brief text with an optional target conversation delivery instruction when creating/editing. */
export function composeBriefWithTarget(
  brief: string,
  targetGroupName: string | null,
): string {
  const cleaned = stripTargetGroupSuffix(brief);
  if (!targetGroupName) return cleaned;
  const suffix = localizedText(
    `Send the summary to group "${targetGroupName}".`,
    `将汇报结果发送到「${targetGroupName}」群聊。`,
  );
  return cleaned ? `${cleaned}\n\n${suffix}` : suffix;
}

/** Deduplicated list of trigger sources from the host catalog for the Rule Editor picker. */
export function triggerCatalogSources(
  items: readonly TriggerCatalogItem[],
): TriggerSourceOption[] {
  const seen = new Map<string, TriggerSourceOption>();
  for (const item of items) {
    const key = `${item.provider}::${item.source}`;
    if (!seen.has(key)) {
      const src = sourceText(item.provider, item.source, item.sourceName);
      const prov = providerText(item.provider, item.provider);
      seen.set(key, {
        provider: item.provider,
        source: item.source,
        label: src || prov,
      });
    }
  }
  return [...seen.values()];
}

/** Account picker options for a selected trigger catalog item, preserving an existing saved account. */
export function triggerAccountOptions(
  item: TriggerCatalogItem | undefined,
  currentAccountId: string | null,
): TriggerAccountOption[] {
  const list = (item?.accounts ?? []).map((account) => ({
    id: account.id,
    label:
      account.label && account.label !== account.id
        ? `${account.label} (${account.id})`
        : account.id,
  }));
  if (
    currentAccountId &&
    !list.some((account) => account.id === currentAccountId)
  ) {
    list.unshift({ id: currentAccountId, label: currentAccountId });
  }
  return list;
}

/** Effective trigger delivery mode given user choice and catalog modes. */
export function effectiveTriggerModeOf(
  mode: RoutineTriggerMode | null,
  item: Pick<TriggerCatalogItem, "modes"> | undefined,
): RoutineTriggerMode | null {
  return mode ?? (item && item.modes.length === 1 ? item.modes[0]! : null);
}

/** Validate optional polling interval text (positive integer minutes within bounds). */
export function validatePollingInterval(
  rawText: string,
  usesTrigger: boolean,
  effectiveMode: RoutineTriggerMode | null,
): string {
  if (!usesTrigger || effectiveMode === "webhook") return "";
  const raw = rawText.trim();
  if (raw === "") return "";
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1 || num > MAX_TRIGGER_POLL_MINUTES) {
    return uiText("triggerPollingIntervalInvalid");
  }
  return "";
}

/** Validate the complete event trigger selection and its schema-driven config fields. */
export function validateTriggerSelection(input: {
  usesTrigger: boolean;
  provider: string;
  source: string;
  triggerSlug: string;
  accountId: string | null;
  pollingError: string;
  selectedItem: TriggerCatalogItem | undefined;
  fields: readonly TriggerConfigField[];
  config: Record<string, unknown>;
  drafts: Record<string, string>;
}): boolean {
  if (!input.usesTrigger) return true;
  if (
    !input.provider.trim() ||
    !input.source.trim() ||
    !input.triggerSlug.trim()
  ) {
    return false;
  }
  if (
    input.selectedItem &&
    input.selectedItem.accounts.length > 1 &&
    !input.accountId
  ) {
    return false;
  }
  if (input.pollingError !== "") return false;
  return input.fields.every(
    (field) =>
      validateTriggerField(
        field,
        input.config,
        input.drafts,
        input.provider,
      ) === undefined,
  );
}

/** Build the `RoutineTrigger` wire payload while preserving untouched saved configs on unrelated edits. */
export function buildRoutineTriggerPayload(input: {
  provider: string;
  source: string;
  triggerSlug: string;
  accountId: string | null;
  effectiveMode: RoutineTriggerMode | null;
  pollingIntervalText: string;
  fields: readonly TriggerConfigField[];
  config: Record<string, unknown>;
  drafts: Record<string, string>;
  existingTrigger: Pick<
    RoutineTrigger,
    "provider" | "source" | "trigger" | "config"
  > | null;
  configEdited: boolean;
}): RoutineTrigger {
  const provider = input.provider.trim();
  const source = input.source.trim();
  const trigger = input.triggerSlug.trim();
  const pollText = input.pollingIntervalText.trim();
  const pollingIntervalMinutes =
    input.effectiveMode !== "webhook" && pollText !== ""
      ? Number(pollText)
      : null;
  const savedConfig =
    input.existingTrigger !== null &&
    !input.configEdited &&
    input.existingTrigger.provider === provider &&
    input.existingTrigger.source === source &&
    input.existingTrigger.trigger === trigger
      ? { ...input.existingTrigger.config }
      : undefined;

  return {
    provider,
    source,
    trigger,
    accountId: input.accountId || null,
    config:
      savedConfig ??
      buildTriggerConfigPayload(input.fields, input.config, input.drafts),
    mode: input.effectiveMode,
    pollingIntervalMinutes,
  };
}

/** Status badge label and semantic tone for a RunView in the Report Reader Modal. */
export function runStatusBadge(run: Pick<RunView, "status">): {
  label: string;
  tone: "green" | "red" | "blue" | "muted";
} {
  switch (run.status) {
    case "sent":
      return {
        label: localizedText("Succeeded", "执行成功"),
        tone: "green",
      };
    case "no_news":
      return {
        label: localizedText("No news", "无新动态"),
        tone: "muted",
      };
    case "failed":
      return {
        label: localizedText("Failed", "执行失败"),
        tone: "red",
      };
    case "running":
      return {
        label: localizedText("Running", "执行中"),
        tone: "blue",
      };
    case "skipped":
      return {
        label: localizedText("Skipped", "已跳过"),
        tone: "muted",
      };
  }
}

/** Masked placeholder for hidden inbound webhook secrets. */
export const WEBHOOK_SECRET_MASK = "••••••••••••••••••••••••••••••••";

/** Human-readable authentication mode label for an inbound webhook trigger. */
export function webhookAuthLabel(
  info: Pick<WebhookTriggerInfo, "authMode" | "headerName">,
): string {
  if (info.authMode === "header") {
    return uiText("webhookAuthHeader", {
      header: info.headerName || "Authorization",
    });
  }
  if (info.authMode === "hmac-sha256") {
    return uiText("webhookAuthHmac", {
      header: info.headerName || "X-Hub-Signature-256",
    });
  }
  return uiText("webhookAuthNone");
}

/** Whether feedback can currently be submitted for a finished automation run. */
export function canSubmitRunFeedback(input: {
  runStatus?: RunStatus | null;
  text: string;
  revising: boolean;
  sending: boolean;
  canFeedback: boolean;
}): boolean {
  return Boolean(
    input.canFeedback &&
      input.runStatus &&
      input.runStatus !== "running" &&
      input.text.trim().length > 0 &&
      !input.revising &&
      !input.sending,
  );
}

/** Localized brief revision status label and semantic tone for a feedback entry. */
export function feedbackRevisionMeta(
  entry: Pick<FeedbackView, "briefVersion" | "revisionFailed">,
): { label: string; tone: "red" | "green" | "muted" } {
  if (entry.revisionFailed) {
    return { label: uiText("theBriefCouldntBeUpdated"), tone: "red" };
  }
  if (entry.briefVersion) {
    return {
      label: uiText("briefUpdatedToV", { briefVersion: entry.briefVersion }),
      tone: "green",
    };
  }
  return { label: uiText("updatingTheBrief"), tone: "muted" };
}

export interface RoutineDraftConfirmSpec {
  conversationId: string;
  messageId: string;
  draft: RoutineDraftData;
  onConfirmed?: (result: RoutineResults["confirmDraft"]) => void;
}

/**
 * Routines scoped to a group conversation (`[]` when in Captain DM or when no group routines exist,
 * preserving zero idle DOM footprint for the Chat header pill).
 */
export function groupRoutinesOf(
  routines: readonly RoutineSummary[],
  conversationId: string | undefined,
  isCaptain = false,
): RoutineSummary[] {
  if (!conversationId || isCaptain) return [];
  return routines.filter((item) => item.conversationId === conversationId);
}

export interface RoutineReportDelivery {
  routineId: string | null;
  runId: string | null;
  routineName: string;
  title: string | null;
  durationLabel: string | null;
}

function formatCompactDuration(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  const secs = ms / 1_000;
  if (secs < 60) return `${secs < 10 ? secs.toFixed(1) : Math.round(secs)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

/** Extracts display metadata for a clickable `routine_report` timeline delivery row. */
export function routineReportDeliveryOf(
  message: Pick<MessageView, "kind" | "data" | "text">,
  routines: readonly RoutineSummary[],
): RoutineReportDelivery | null {
  const data = message.data as Record<string, unknown> | undefined;
  if (!data || data.event !== "routine_report") return null;
  const routineId =
    typeof data.routineId === "string" && data.routineId !== ""
      ? data.routineId
      : null;
  const runId =
    typeof data.runId === "string" && data.runId !== "" ? data.runId : null;
  const liveRoutine = routineId
    ? routines.find((item) => item.id === routineId)
    : undefined;
  const routineName =
    liveRoutine?.name ??
    (typeof data.routineName === "string" && data.routineName !== ""
      ? data.routineName
      : "Automation");
  const title =
    typeof data.title === "string" && data.title.trim() !== ""
      ? data.title.trim()
      : null;
  let durationMs: number | null =
    typeof data.durationMs === "number" &&
    Number.isFinite(data.durationMs) &&
    data.durationMs >= 0
      ? data.durationMs
      : null;
  if (durationMs === null && liveRoutine && runId) {
    const matchedRun = liveRoutine.runs.find((run) => run.id === runId);
    if (matchedRun && matchedRun.finishedAt !== null) {
      durationMs = Math.max(0, matchedRun.finishedAt - matchedRun.startedAt);
    }
  }
  return {
    routineId,
    runId,
    routineName,
    title,
    durationLabel:
      durationMs === null ? null : formatCompactDuration(durationMs),
  };
}

/** Localized short label for a `RoutineModeBadge` on inline draft/card rows. */
export function routineModeBadgeLabel(mode: RoutineModeBadge): string {
  switch (mode) {
    case "code":
      return uiText("autoModeBadgeCode");
    case "guard_agent":
      return uiText("autoModeBadgeGuardAgent");
    case "hybrid":
      return uiText("autoModeBadgeHybrid");
    case "prompt":
      return uiText("autoModeBadgePrompt");
  }
}
