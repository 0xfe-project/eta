import type {
  RoutineDraftData,
  RoutineRunStepView,
  RoutineStepKind,
  RoutineStepStatus,
  RunListing,
  RunView,
  ScriptDryRunSummary,
} from "@eta/client-contracts";
import { uiText } from "../../i18n";
import { formatRunStamp } from "./automations";
import { clockTime } from "./schedule";

export type RunDayBucketKey = "today" | "yesterday" | "earlier";

export type RunDotTone = "green" | "blue" | "red" | "strong";

export interface RailRunItemVM<TRun extends RunListing = RunListing> {
  id: string;
  run: TRun;
  dayKey: RunDayBucketKey;
  timeLabel: string;
  pickerLabel: string;
  durationLabel: string;
  dotTone: RunDotTone;
}

export interface RunDayGroupVM<TRun extends RunListing = RunListing> {
  key: RunDayBucketKey;
  label: string;
  items: RailRunItemVM<TRun>[];
}

export interface SpineStepVM {
  id: string;
  index: number;
  kind: RoutineStepKind;
  status: RoutineStepStatus;
  title: string;
  icon: "terminal" | "captain";
  iconTone: "darkSlate" | "violet";
  durationLabel: string;
  commands: string[];
  preview: string | null;
  error: string | null;
  sessionId: string | null;
  agentId: string | null;
  skippedNote: string | null;
  expandable: boolean;
  defaultExpanded: boolean;
  dashedConnector: boolean;
}

type PipelineSpineItemVM =
  | { type: "step"; step: SpineStepVM; hasConnector: boolean }
  | { type: "gate-stop"; id: string; reason: string; hasConnector: boolean };

export interface PipelineSpineVM {
  items: PipelineSpineItemVM[];
}

const DAY_MS = 86_400_000;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function startOfLocalDay(ts: number): number {
  const date = new Date(ts);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** Bucket a timestamp into local calendar day groups: `"today" | "yesterday" | "earlier"`. */
export function dayBucketOf(
  startedAt: number,
  now = Date.now(),
): RunDayBucketKey {
  const todayStart = startOfLocalDay(now);
  const runDayStart = startOfLocalDay(startedAt);
  if (runDayStart >= todayStart) return "today";
  if (runDayStart >= todayStart - DAY_MS) return "yesterday";
  return "earlier";
}

/** Localized sentence-case day group header matching Prototype v5. */
export function dayBucketLabel(key: RunDayBucketKey): string {
  switch (key) {
    case "today":
      return uiText("autoDayToday");
    case "yesterday":
      return uiText("autoDayYesterday");
    case "earlier":
      return uiText("autoDayEarlier");
  }
}

/** Semantic status dot tone for run rail rows, phone picker, and editorial subline. */
export function runDotToneOf(
  run: Pick<RunListing, "status"> & { gateReason?: string | null },
): RunDotTone {
  switch (run.status) {
    case "failed":
      return "red";
    case "running":
      return "blue";
    case "skipped":
      return "strong";
    case "no_news":
      return run.gateReason ? "strong" : "green";
    case "sent":
      return "green";
  }
}

/** Tabular duration string matching Prototype v5 (`64ms`, `16.3s`, `38s`, `2m 04s`, `Skipped`). */
export function formatStepDuration(
  durationMs: number | null,
  status: RoutineStepStatus,
  startedAt?: number,
  now = Date.now(),
): string {
  if (status === "skipped" && (durationMs === null || durationMs === 0)) {
    return uiText("autoStepSkipped");
  }
  let ms = durationMs;
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    if (status === "running" && startedAt !== undefined) {
      ms = Math.max(0, now - startedAt);
    } else if (status === "running") {
      return uiText("autoRunningPill");
    } else {
      return "—";
    }
  }
  const safeMs = Math.max(0, ms);
  if (safeMs < 1_000) {
    return `${Math.round(safeMs)}ms`;
  }
  if (safeMs < 60_000) {
    const tenths = Math.round(safeMs / 100);
    if (tenths % 10 === 0) return `${tenths / 10}s`;
    return `${(tenths / 10).toFixed(1)}s`;
  }
  const totalSeconds = Math.floor(safeMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${pad2(seconds)}s`;
}

function railTimeLabel(startedAt: number, dayKey: RunDayBucketKey): string {
  if (dayKey === "today" || dayKey === "yesterday") {
    return clockTime(startedAt);
  }
  const date = new Date(startedAt);
  return `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Group runs (newest first within each group) into non-empty `Today | Yesterday | Earlier` buckets. */
export function groupRunsByDay<TRun extends RunListing>(
  runs: readonly TRun[],
  now = Date.now(),
): RunDayGroupVM<TRun>[] {
  const buckets: Record<RunDayBucketKey, RailRunItemVM<TRun>[]> = {
    today: [],
    yesterday: [],
    earlier: [],
  };

  for (const run of runs) {
    const dayKey = dayBucketOf(run.startedAt, now);
    const durationLabel =
      run.status === "running"
        ? uiText("autoRunningPill")
        : run.finishedAt !== null &&
            run.finishedAt >= run.startedAt &&
            run.status !== "skipped"
          ? formatStepDuration(run.finishedAt - run.startedAt, "completed")
          : "—";
    buckets[dayKey].push({
      id: run.id,
      run,
      dayKey,
      timeLabel: railTimeLabel(run.startedAt, dayKey),
      pickerLabel: formatRunStamp(run.startedAt, now),
      durationLabel,
      dotTone: runDotToneOf(run as TRun & { gateReason?: string | null }),
    });
  }

  const order: RunDayBucketKey[] = ["today", "yesterday", "earlier"];
  return order
    .filter((key) => buckets[key].length > 0)
    .map((key) => ({
      key,
      label: dayBucketLabel(key),
      items: buckets[key],
    }));
}

/** Resolve the Kubai icon name and semantic accent hue for a Pipeline Spine step kind. */
export function resolveStepIcon(kind: RoutineStepKind): {
  icon: "terminal" | "captain";
  iconTone: "darkSlate" | "violet";
} {
  if (kind === "agent") {
    return { icon: "captain", iconTone: "violet" };
  }
  return { icon: "terminal", iconTone: "darkSlate" };
}

/** Map ordered `RoutineRunStepView[]` + optional `gateReason` into a render-ready Pipeline Spine ViewModel. */
export function buildSpineViewModel(
  steps: readonly RoutineRunStepView[],
  gateReason?: string | null,
  now = Date.now(),
): PipelineSpineVM {
  const ordered = [...steps].sort((a, b) => a.index - b.index);
  const rawItems: (
    | { type: "step"; step: SpineStepVM }
    | { type: "gate-stop"; id: string; reason: string }
  )[] = [];

  let sawNonSkipped = false;
  let emittedGateStop = false;
  let lastGateReason: string | null = null;

  const pushGateStop = (id: string, reason: string) => {
    const trimmed = reason.trim();
    if (!trimmed) return;
    if (lastGateReason === trimmed) return;
    rawItems.push({ type: "gate-stop", id, reason: trimmed });
    emittedGateStop = true;
    lastGateReason = trimmed;
  };

  for (let i = 0; i < ordered.length; i++) {
    const step = ordered[i]!;
    const commands = Array.isArray(step.commands) ? step.commands : [];
    const iconSpec = resolveStepIcon(step.kind);
    const trimmedSkipReason = step.skipReason?.trim() || null;
    const isShortCircuitDownstream =
      step.status === "skipped" &&
      trimmedSkipReason !== null &&
      sawNonSkipped &&
      (step.durationMs ?? 0) === 0 &&
      commands.length === 0;

    if (isShortCircuitDownstream) {
      pushGateStop(`gate-before-${step.id}`, trimmedSkipReason);
    }

    const expandable = Boolean(
      commands.length > 0 ||
        step.preview ||
        step.error ||
        step.sessionId ||
        step.status === "skipped",
    );
    const defaultExpanded =
      expandable &&
      (step.status === "failed" ||
        step.status === "running" ||
        (step.kind === "agent" && step.status !== "skipped"));
    const skippedNote =
      step.status === "skipped" &&
      commands.length === 0 &&
      !step.preview &&
      !step.error
        ? (trimmedSkipReason ?? uiText("autoStepSkippedNote"))
        : null;

    rawItems.push({
      type: "step",
      step: {
        id: step.id,
        index: step.index,
        kind: step.kind,
        status: step.status,
        title: step.title,
        icon: iconSpec.icon,
        iconTone: iconSpec.iconTone,
        durationLabel: formatStepDuration(
          step.durationMs,
          step.status,
          step.startedAt,
          now,
        ),
        commands: [...commands],
        preview: step.preview,
        error: step.error,
        sessionId: step.sessionId,
        agentId: step.agentId,
        skippedNote,
        expandable,
        defaultExpanded,
        dashedConnector: step.status === "skipped",
      },
    });

    if (step.status !== "skipped") {
      sawNonSkipped = true;
      lastGateReason = null;
      if (trimmedSkipReason !== null) {
        pushGateStop(`gate-after-${step.id}`, trimmedSkipReason);
      }
    } else if (!isShortCircuitDownstream && trimmedSkipReason !== null) {
      pushGateStop(`gate-after-${step.id}`, trimmedSkipReason);
    }
  }

  const runGate = gateReason?.trim() || null;
  if (runGate !== null && !emittedGateStop) {
    rawItems.push({
      type: "gate-stop",
      id: "gate-run",
      reason: runGate,
    });
  }

  const items: PipelineSpineItemVM[] = rawItems.map((item, idx) => ({
    ...item,
    hasConnector: idx < rawItems.length - 1,
  }));

  return { items };
}

/** Build a Pipeline Spine ViewModel from a persisted `RunView`. */
export function buildSpineFromRun(
  run: Pick<RunView, "steps" | "gateReason">,
  now = Date.now(),
): PipelineSpineVM {
  return buildSpineViewModel(run.steps ?? [], run.gateReason, now);
}

/** Build a Pipeline Spine ViewModel from a Gate 3 `ScriptDryRunSummary`. */
export function buildSpineFromDryRun(
  summary: Pick<ScriptDryRunSummary, "steps" | "gateReason">,
  now = Date.now(),
): PipelineSpineVM {
  return buildSpineViewModel(summary.steps ?? [], summary.gateReason, now);
}

/** Build a compact Pipeline Spine ViewModel from a `routine_draft` card's stored dry-run preview. */
export function buildRoutineDraftDryRunSpine(
  data: Pick<RoutineDraftData, "dryRunSteps" | "gateReason">,
  now = Date.now(),
): PipelineSpineVM {
  return buildSpineViewModel(data.dryRunSteps ?? [], data.gateReason, now);
}
