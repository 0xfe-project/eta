import type {
  HourlyStep,
  RoutineInfo,
  RoutineSchedule,
  RoutineSummary,
  RunListing,
  RunStatus,
  RunView,
} from "@eta/client-contracts";
import { formatLocale, localizedText } from "../../i18n";
import { clockTime, scheduleLabel, shortDate } from "./schedule";
import { providerText, sourceText, triggerNameText } from "./trigger-text";

export type RoutineTriggerKind = "schedule" | "trigger" | "both";
export type HealthBarState = "ok" | "fail" | "skip" | "running";

export interface PartitionedRoutines {
  attention: RoutineSummary[];
  active: RoutineSummary[];
  paused: RoutineSummary[];
}

export type ReportBlock =
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "code"; text: string }
  | { kind: "paragraph"; text: string };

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

export function runIsOk(status: RunStatus): boolean {
  return status === "sent" || status === "no_news";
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

/**
 * Lightweight pure markdown block parser for rendering routine reports in Swiss typography
 * without pulling legacy rich-text JSX components into `src/next/`.
 */
export function parseReportBlocks(markdown: string): ReportBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReportBlock[] = [];
  let paragraphLines: string[] = [];
  let listItems: string[] = [];
  let codeLines: string[] = [];
  let inCode = false;

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({ kind: "paragraph", text: paragraphLines.join(" ").trim() });
      paragraphLines = [];
    }
  };
  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ kind: "list", items: listItems });
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      if (inCode) {
        blocks.push({ kind: "code", text: codeLines.join("\n") });
        codeLines = [];
        inCode = false;
      } else {
        flushParagraph();
        flushList();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }
    if (trimmed === "") {
      flushParagraph();
      flushList();
      continue;
    }
    const headingMatch = /^#{1,4}\s+(\S.*)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "heading", text: headingMatch[1]!.trim() });
      continue;
    }
    const listMatch = /^(?:[-*+]|\d+\.)\s+(\S.*)$/.exec(trimmed);
    if (listMatch) {
      flushParagraph();
      listItems.push(listMatch[1]!.trim());
      continue;
    }
    flushList();
    paragraphLines.push(trimmed);
  }

  if (inCode && codeLines.length > 0) {
    blocks.push({ kind: "code", text: codeLines.join("\n") });
  }
  flushParagraph();
  flushList();
  return blocks;
}

/** Combine brief text with an optional target conversation delivery instruction when creating/editing. */
export function composeBriefWithTarget(
  brief: string,
  targetGroupName: string | null,
): string {
  const trimmed = brief.trim();
  if (!targetGroupName) return trimmed;
  if (trimmed.includes(targetGroupName)) return trimmed;
  const suffix = localizedText(
    `Send the summary to group "${targetGroupName}".`,
    `将汇报结果发送到「${targetGroupName}」群聊。`,
  );
  return trimmed ? `${trimmed}\n\n${suffix}` : suffix;
}

/** Count finished runs or total runs for report modal subtitle. */
export function formatRunCount(count: number): string {
  return formatLocale() === "zh-CN"
    ? `共 ${count} 次记录`
    : `${count} ${count === 1 ? "run" : "runs"}`;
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
