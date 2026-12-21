/**
 * Routines: work Captain does on a schedule or when an external event trigger fires, and the
 * reports it leaves.
 *
 * Two kinds of target. `routines` is eager and publishes the `list` section, a summary of every
 * routine with its latest runs, and `status`, whether Captain is on to run them; every routine is
 * a target of its own (`routines.<id>`) with the brief versions and the runs in full. A run is one
 * new Captain session; `RunListing.sessionId` names it.
 *
 * What a run leaves for the next one (its handoff) is Captain's private note to itself. It is in
 * no view here and never reaches a client: the next run's prompt is the only thing that reads it.
 *
 * Times are epoch milliseconds. A schedule is one of the four shapes the page offers, read in the
 * routine's own time zone; the next run is computed from it, never stored. A routine may also (or
 * instead) attach an external event `trigger` handled by a registered `TriggerProvider`.
 */
import type { CallFrame } from "@eta/client-wire-proto";
import type { MessageView } from "./product";

/* ------------------------------------------------------------------ views */

/** Every day at `time` (`HH:MM`, 24 hours) in the routine's zone. */
export interface DailySchedule {
  kind: "daily";
  time: string;
}
/** On the given weekdays (0 is Sunday, as in cron) at `time`. */
export interface WeeklySchedule {
  kind: "weekly";
  days: number[];
  time: string;
}
/** At minute zero of the hours that `every` divides, by the zone's wall clock. */
export interface HourlySchedule {
  kind: "hourly";
  every: HourlyStep;
}
/** Five fields: minute hour day-of-month month day-of-week. */
export interface CronSchedule {
  kind: "cron";
  cron: string;
}
export type RoutineSchedule =
  | DailySchedule
  | WeeklySchedule
  | HourlySchedule
  | CronSchedule;

/** The steps `hourly` may take: the ones that divide a day. */
export const HOURLY_STEPS = [1, 2, 3, 4, 6, 8, 12] as const;
export type HourlyStep = (typeof HOURLY_STEPS)[number];

/** Delivery mode for an external event trigger. */
export type RoutineTriggerMode = "webhook" | "poll";

/** Runtime state of a routine's attached external trigger instance. */
export type RoutineTriggerStatus = "active" | "disabled" | "error";

/** Authentication mode for an inbound webhook trigger. */
export type WebhookAuthMode = "none" | "header" | "hmac-sha256";

/** On-demand inbound webhook endpoint and credential details for the signed-in detail view. */
export interface WebhookTriggerInfo {
  routineId: string;
  /** Relative inbound path `/hooks/<token>`. */
  path: string;
  /** Full public URL when `publicUrl` is configured on the host; null otherwise. */
  publicUrl: string | null;
  authMode: WebhookAuthMode;
  /** Effective HTTP header inspected for authentication, or null when `authMode === "none"`. */
  headerName: string | null;
  hasSecret: boolean;
  secret: string | null;
}

/**
 * Input configuration for a routine's external event trigger (multi-provider).
 * For Composio: `provider: "composio"`, `source: "<toolkitSlug>"`, `trigger: "<TRIGGER_SLUG>"`.
 * Built-in providers also include `"rss"`, `"webhook"`, `"web-monitor"`, `"file-watch"`, `"eta-events"`, and `"watch"`.
 */
export interface RoutineTrigger {
  /** Provider id, e.g. `"composio"` or `"watch"`. */
  provider: string;
  /** Source / toolkit inside the provider, e.g. `"github"`, `"gmail"`, or `"esm"`. */
  source: string;
  /** Trigger type slug, e.g. `"GITHUB_COMMIT_EVENT"` or `"WATCH_CONDITION_MET"`. */
  trigger: string;
  /** Connected account id when targeting a specific connection; resolved when omitted. */
  accountId?: string | null;
  /** Trigger-specific configuration matching the catalog item's `configSchema`. */
  config?: Record<string, unknown>;
  /** Preferred delivery mode when the trigger supports more than one. */
  mode?: RoutineTriggerMode | null;
  /** Polling interval in minutes (for poll-capable triggers). */
  pollingIntervalMinutes?: number | null;
}

export const WATCH_TRIGGER_PROVIDER = "watch" as const;
export const WATCH_TRIGGER_SOURCE = "esm" as const;
export const WATCH_TRIGGER_SLUG = "WATCH_CONDITION_MET" as const;

/** Whether a routine watch trigger keeps firing on future matches or stops after the first match. */
export type WatchTriggerRepeatMode = "once" | "repeat";

/** Configuration stored in `RoutineTrigger.config` for `provider: "watch"`. */
export interface WatchTriggerConfig {
  /** ESM source exporting a default or named `check({ vars, now, routineId, dryRun })` function. */
  script: string;
  /** Polling interval in milliseconds (minimum 15_000, maximum 7 days). Default 60_000. */
  intervalMs?: number;
  /** `"repeat"` (default) keeps checking after a match; `"once"` stops after the first match. */
  mode?: WatchTriggerRepeatMode;
  /** Optional initial persisted JSON state (`<= 16 KiB`). */
  vars?: Record<string, unknown>;
}

/** Typed `RoutineTrigger` specialization for `provider: "watch"`. */
export interface WatchRoutineTrigger extends RoutineTrigger {
  provider: typeof WATCH_TRIGGER_PROVIDER;
  source: typeof WATCH_TRIGGER_SOURCE;
  trigger: typeof WATCH_TRIGGER_SLUG;
  config: WatchTriggerConfig & Record<string, unknown>;
}

/** Persisted & runtime view of a routine's attached external trigger. */
export interface RoutineTriggerView extends RoutineTrigger {
  accountId: string | null;
  config: Record<string, unknown>;
  /** Remote instance id (e.g. `ti_...`), null before provisioning or when errored. */
  instanceId: string | null;
  mode: RoutineTriggerMode | null;
  pollingIntervalMinutes: number | null;
  /** Reason if the provider fell back from webhook to polling. */
  fallbackReason: string | null;
  status: RoutineTriggerStatus;
  lastError: string | null;
  lastEventAt: number | null;
  lastCheckedAt?: number | null;
  watchedCount?: number | null;
}

/** One connected account available for a trigger source. */
export interface TriggerCatalogAccount {
  id: string;
  label?: string | null;
}

/** An available trigger type returned by `routines.triggers`. */
export interface TriggerCatalogItem {
  provider: string;
  source: string;
  sourceName: string;
  trigger: string;
  name: string;
  description: string;
  instructions?: string | null;
  modes: RoutineTriggerMode[];
  requiresWebhookSetup?: boolean;
  configSchema: Record<string, unknown>;
  payloadSchema: Record<string, unknown>;
  accounts: TriggerCatalogAccount[];
  version?: string | null;
}

/** Health/configuration status of one registered trigger provider. */
export interface TriggerProviderStatus {
  provider: string;
  status: "ready" | "needs_key" | "key_rejected" | "disabled" | "error";
  error?: string | null;
}

/**
 * Where a run stands. It ends `sent` (it reported), `no_news` (it looked and had nothing new) or
 * `failed` (`error` says why). `skipped` never ran: its time came while Captain was off, and
 * `error` says so.
 */
export type RunStatus = "running" | "sent" | "no_news" | "failed" | "skipped";

/** Who started a run: the clock, a person who pressed "run now", or an external event trigger. */
export type RunTrigger = "schedule" | "user" | "trigger";

/** Kind of execution span recorded in a routine run's step trace. */
export type RoutineStepKind = "code" | "agent" | "gate";

/** Lifecycle status of one routine run step. */
export type RoutineStepStatus = "running" | "completed" | "failed" | "skipped";

/** One scrubbed, byte-capped step in a routine run's execution trace. */
export interface RoutineRunStepView {
  id: string;
  index: number;
  kind: RoutineStepKind;
  title: string;
  status: RoutineStepStatus;
  startedAt: number;
  finishedAt: number | null;
  durationMs: number | null;
  /** Scrubbed JSON/stdout return preview (`<= 4 KiB`), rendered in `pre.code-blk`. */
  preview: string | null;
  /** Compact `$ tool ...` summary lines (`<= 24` items), rendered as `.cmd-line`. */
  commands: string[];
  /** Scrubbed error excerpt (`<= 2 KiB`) when `status === "failed"`. */
  error: string | null;
  /** Gate stop banner text rendered right above/after a short-circuited step (`.gate-stop`). */
  skipReason: string | null;
  /** Linked Persona / Captain identity & session for full tool-call inspection via `followSession`. */
  agentId: string | null;
  sessionId: string | null;
  tokenCount: number;
}

/** A run as the lists show it: no report, no feedback, no full steps array. */
export interface RunListing {
  id: string;
  routineId: string;
  startedBy: RunTrigger;
  status: RunStatus;
  startedAt: number;
  finishedAt: number | null;
  /** What the run called its report, or the report's first heading. Null when it sent none. */
  title: string | null;
  /** The session that ran it, for reading what it did. */
  sessionId: string | null;
  /** Optional lightweight aggregate token count (omitted when 0 / unavailable). */
  tokenCount?: number;
  /** Optional lightweight step count (omitted when 0). */
  stepCount?: number;
  /** Optional title of the currently running step while `status === "running"`. */
  activeStepTitle?: string | null;
}

/** The user's words about one run; the brief is revised from them in the background. */
export interface FeedbackView {
  id: string;
  runId: string;
  text: string;
  createdAt: number;
  /** The brief version it led to; null while the revision is still to come. */
  briefVersion: number | null;
  /** The revision could not be made; the brief stayed as it was. */
  revisionFailed: boolean;
}

/** A run with what it left for the user. Its handoff to the next run is not here, on purpose. */
export interface RunView extends RunListing {
  report: string | null;
  error: string | null;
  /** Optional run-level gate short-circuit reason (null when the run was not gate-stopped). */
  gateReason: string | null;
  /** Ordered per-step execution trace (`[]` for historical runs with no step rows). */
  steps: RoutineRunStepView[];
  /** When the user last looked at it; null while it waits for them. */
  seenAt: number | null;
  /** Oldest first. */
  feedback: FeedbackView[];
}

/** One version of the brief. A new version is written, never an edit: the old ones stay. */
export interface BriefView {
  version: number;
  text: string;
  createdAt: number;
  /** The text of the feedback this version was revised from; null when a person wrote it. */
  feedback: string | null;
}

/** Permission-gated write operations available to Code-First `execution.mode = "script"` routines. */
export const ROUTINE_SCRIPT_WRITES = [
  "tasks.comment",
  "tasks.update",
  "conversations.post",
  "artifacts.publish",
  "ai.delegate",
] as const;
export type RoutineScriptWrite = (typeof ROUTINE_SCRIPT_WRITES)[number];

/** Per-run hard limits for Code-First scripted routines. */
export interface RoutineScriptBudgets {
  /** Max `ai.ask` / `ai.plan` / `ai.delegate` / `ai.agent` calls per run (default 10, max 50). */
  maxAiCalls?: number;
  /** Max write operations per run (default 20, max 100). */
  maxWrites?: number;
  /** Max execution wall clock in ms per run (default 300_000 = 5m, max 900_000 = 15m). */
  maxDurationMs?: number;
}

/** Resolved per-run hard limits with defaults applied. */
export interface NormalizedRoutineScriptBudgets {
  maxAiCalls: number;
  maxWrites: number;
  maxDurationMs: number;
}

/** Companion TLA+ module + optional TLC config for verifying a scripted routine. */
export interface RoutineTlaSpec {
  tla: string;
  cfg?: string;
}

/** One declarative workflow state used to auto-generate a TLA+ spec & TLC config. */
export interface RoutineWorkflowState {
  /** Marks a valid terminating outcome; omitted on non-terminal states. */
  terminal?: "done" | "no_news" | "blocked";
  /** Number of AI calls issued on entering/executing this state. */
  aiCalls?: number;
  /** Number of write calls issued on entering/executing this state. */
  writes?: number;
  /** Reachable next state names for non-terminal states. */
  next?: readonly string[];
  /** Target identifiers mutated by this state (used to verify idempotency and self-trigger safety). */
  mutates?: readonly string[];
  /** Whether repeated ticks / restarts guard against duplicate writes to the same target. */
  idempotent?: boolean;
  /** Whether this state's writes can re-trigger this routine itself. */
  triggersSelf?: boolean;
  /** Marks a bounded iteration transition over `maxItems`. */
  loopGuard?: "items";
}

/** Declarative workflow state graph compiled into `.tla` + `.cfg` for Gate 1 TLC verification. */
export interface RoutineWorkflowGraph {
  initial: string;
  states: Record<string, RoutineWorkflowState>;
  maxItems?: number;
}

/** Default Captain-driven LLM brief mode. */
export interface RoutinePromptExecution {
  mode: "prompt";
}

/** Code-First programmable automation engine (`eta:routine` + `eta:ai`). */
export interface RoutineScriptExecution {
  mode: "script";
  script: string;
  budgets?: RoutineScriptBudgets;
  writes?: readonly RoutineScriptWrite[];
  tlaSpec?: RoutineTlaSpec;
  workflowGraph?: RoutineWorkflowGraph;
  /** Optional trigger event/target identity used by Gate 1 self-trigger cycle checks. */
  triggerTarget?: string;
}

export type RoutineExecution = RoutinePromptExecution | RoutineScriptExecution;

export interface ScriptAstIssue {
  code:
    | "syntax"
    | "size_limit"
    | "forbidden_import"
    | "forbidden_import_name"
    | "forbidden_escape"
    | "dynamic_capability_access"
    | "undeclared_write"
    | "unknown_write_permission"
    | "budget_out_of_range"
    | "check_side_effect"
    | "missing_run_export";
  message: string;
  line?: number;
  column?: number;
  specifier?: string;
}

export interface ScriptAstAuditResult {
  ok: boolean;
  imports: string[];
  declaredWrites: RoutineScriptWrite[];
  detectedWrites: {
    permission: RoutineScriptWrite;
    line: number;
    column: number;
  }[];
  detectedAiCalls: number;
  detectedLoops: number;
  hasCheck: boolean;
  hasRun: boolean;
  requiresTla: boolean;
  workflowGraph?: RoutineWorkflowGraph;
  budgets: NormalizedRoutineScriptBudgets;
  issues: ScriptAstIssue[];
}

export interface TlcCounterexampleStep {
  stateNumber: number;
  action: string;
  variables: Record<string, unknown>;
}

export interface ScriptTlaResult {
  ok: boolean;
  skipped: boolean;
  engine: "tlc" | "builtin" | "skipped";
  tla?: string;
  cfg?: string;
  statesExplored: number;
  distinctStates: number;
  violatedProperty?: string;
  error?: string;
  counterexample?: TlcCounterexampleStep[];
  rawOutput?: string;
}

export interface DryRunWriteRecord {
  permission: RoutineScriptWrite;
  target: string;
  args: Record<string, unknown>;
  line?: number;
}

export interface DryRunAiCallRecord {
  kind: "ask" | "plan" | "delegate" | "agent";
  prompt: string;
  model?: string;
  usedStub: boolean;
}

export interface ScriptDryRunSummary {
  triggered: boolean;
  matchedCount: number;
  matchedPreview: unknown[];
  plannedAiCalls: DryRunAiCallRecord[];
  proposedWrites: DryRunWriteRecord[];
  gateReason?: string | null;
  steps: RoutineRunStepView[];
  proposedOutcome:
    | { status: "sent"; title: string; report: string }
    | { status: "no_news" }
    | { status: "none" };
}

export interface ScriptDryRunResult {
  ok: boolean;
  durationMs: number;
  error?: string;
  summary: ScriptDryRunSummary;
}

export interface ScriptVerificationReport {
  ok: boolean;
  ast: ScriptAstAuditResult;
  tla: ScriptTlaResult;
  dryRun?: ScriptDryRunResult;
  errors: string[];
}

/** What identifies and schedules a routine (the `info` section; the list rows add the runs). */
export interface RoutineInfo {
  id: string;
  name: string;
  /** Optional group conversation scope / delivery target; null or omitted means global / Captain DM. */
  conversationId?: string | null;
  schedule: RoutineSchedule | null;
  trigger?: RoutineTriggerView | null;
  execution?: RoutineExecution | null;
  timezone: string;
  enabled: boolean;
  /** When the clock runs it next; null while it is paused, has no schedule, or has no further time. */
  nextRunAt: number | null;
  /** Feedback on one of its runs is being made into a new brief. */
  revising: boolean;
  /** Finished runs the user has not looked at (`routines.seen` clears them). */
  unseenReports: number;
  unseenFailures: number;
  createdAt: number;
  updatedAt: number;
}

/** One row of the routine list. */
export interface RoutineSummary extends RoutineInfo {
  /** The latest runs, newest first. */
  runs: RunListing[];
}

/* ------------------------------------------------------------------ sections */

/**
 * Why Captain cannot run routines now: its supervisor is switched off, or it has no model (or no
 * Captain exists yet). While it is off, a time that comes is recorded as a `skipped` run.
 */
export type RoutinesPausedReason = "supervisor_off" | "no_model" | "no_captain";

/** Whether routines run: they are Captain's, so they run when Captain does. */
export interface RoutinesStatus {
  captainOn: boolean;
  /** Null while Captain is on. */
  reason: RoutinesPausedReason | null;
}

/** Execution-mode badge shown on inline `routine_draft` and `routine_card` timeline rows. */
export type RoutineModeBadge = "prompt" | "code" | "guard_agent" | "hybrid";

/** `MessageView.data` of a `routine_draft` row waiting for the user to confirm, edit, or discard. */
export interface RoutineDraftData {
  name: string;
  brief: string;
  schedule: RoutineSchedule | null;
  trigger?: RoutineTrigger | null;
  execution?: RoutineExecution | null;
  timezone: string;
  conversationId: string | null;
  scheduleText: string;
  triggerSummary: string | null;
  modeBadge: RoutineModeBadge;
  dryRunSteps: RoutineRunStepView[];
  proposedWrites: DryRunWriteRecord[];
  gateReason?: string | null;
  turnMessageId?: string;
  discarded?: boolean;
}

/** `MessageView.data` of a `routine_card` row: the confirmed routine's live facts. */
export interface RoutineCardData {
  routineId: string;
  name: string;
  conversationId: string | null;
  scheduleText: string;
  triggerSummary: string | null;
  modeBadge: RoutineModeBadge;
  timezone: string;
  enabled: boolean;
  deleted?: boolean;
  turnMessageId?: string;
}

export interface RoutinesSections {
  list: RoutineSummary[];
  status: RoutinesStatus;
  /** Pending `routine_draft` timeline rows across all conversations, oldest first. */
  drafts?: MessageView[];
}
/** `routines.<id>`: registered for every routine, from startup or from its creation. */
export interface RoutineSections {
  info: RoutineInfo;
  /** Newest version first. */
  briefs: BriefView[];
  /** Newest first, with their reports and feedback. */
  runs: RunView[];
}

/* ------------------------------------------------------------------ actions */

export const ROUTINE_ACTIONS = [
  "create",
  "update",
  "delete",
  "run",
  "cancelRun",
  "seen",
  "feedback",
  "restoreBrief",
  "confirmDraft",
  "discardDraft",
  "triggers",
  "webhookInfo",
  "webhookRotate",
  "webhookSetSecret",
  "verifyScript",
] as const;
export type RoutineAction = (typeof ROUTINE_ACTIONS)[number];

export interface RoutineFields {
  name: string;
  /** What each run is asked to do. Becomes version 1 of the brief. */
  brief: string;
  /** Optional group conversation scope / delivery target; null or omitted means global / Captain DM. */
  conversationId?: string | null;
  /** At least one of `schedule` or `trigger` must be provided. */
  schedule: RoutineSchedule | null;
  trigger?: RoutineTrigger | null;
  /** Optional execution mode (`"prompt"` default, or Code-First `"script"`). */
  execution?: RoutineExecution | null;
  /** An IANA zone, for example `Asia/Shanghai`. */
  timezone: string;
}

/** Valid requests from a client. The server still validates untrusted JSON at runtime. */
export interface RoutineArgs {
  /** On the clock / trigger from the moment it exists, unless `enabled` is false. */
  create: RoutineFields & { enabled?: boolean };
  /** A `brief` that differs from the newest version is written as the next one. */
  update: { routineId: string } & Partial<RoutineFields> & {
      enabled?: boolean;
    };
  /** Refused while a run is going. Its working directory is left on disk. */
  delete: { routineId: string };
  /** Starts a run now, paused or not. Refused while one is going, or while Captain is off. */
  run: { routineId: string };
  /** Requests cancellation of an in-flight run. */
  cancelRun: { routineId: string; runId?: string };
  /** The user looked at the finished runs: clears the unseen counts. */
  seen: { routineId: string };
  /** Feedback on a finished run; the brief is revised from it in the background. */
  feedback: { routineId: string; runId: string; text: string };
  /** Writes an old version's text as the newest one. */
  restoreBrief: { routineId: string; version: number };
  /** Turns a `routine_draft` row into a routine and retypes the row in-place to `routine_card`. */
  confirmDraft: {
    conversationId: string;
    messageId: string;
    edits?: Partial<RoutineFields> & { enabled?: boolean };
  };
  /** Marks a `routine_draft` row discarded without creating a routine. */
  discardDraft: { conversationId: string; messageId: string };
  /** Lists aggregated available trigger types across registered trigger providers. */
  triggers: {
    provider?: string;
    source?: string;
    query?: string;
    refresh?: boolean;
  };
  /** Reads inbound webhook URL and credentials for a webhook-triggered routine. */
  webhookInfo: { routineId: string };
  /** Rotates inbound webhook token and/or secret for a webhook-triggered routine. */
  webhookRotate: {
    routineId: string;
    rotateToken?: boolean;
    rotateSecret?: boolean;
  };
  /** Sets a custom inbound webhook authentication secret for header/HMAC modes. */
  webhookSetSecret: { routineId: string; secret: string };
  /** Runs the Pre-Creation Verification Gate (AST/budget audit, TLA+/TLC, read-only dry-run). */
  verifyScript: {
    routineId?: string;
    name?: string;
    trigger?: RoutineTrigger | null;
    execution: RoutineExecution;
    dryRunLiveAi?: boolean;
  };
}
export interface RoutineResults {
  create: { routine: RoutineSummary };
  update: { routine: RoutineSummary };
  delete: { routineId: string };
  /** The run is under way when this returns; its outcome arrives as state. */
  run: { routine: RoutineSummary; run: RunListing };
  cancelRun: { routine: RoutineSummary; cancelled: boolean };
  seen: { routine: RoutineSummary };
  feedback: { feedback: FeedbackView };
  restoreBrief: { brief: BriefView };
  confirmDraft: { routine: RoutineSummary; message: MessageView };
  discardDraft: { message: MessageView };
  triggers: {
    triggers: TriggerCatalogItem[];
    providers?: TriggerProviderStatus[];
  };
  webhookInfo: WebhookTriggerInfo;
  webhookRotate: WebhookTriggerInfo;
  webhookSetSecret: WebhookTriggerInfo;
  verifyScript: ScriptVerificationReport;
}
export type RoutineCall = {
  [A in RoutineAction]: Omit<CallFrame, "target" | "action" | "args"> & {
    target: "routines";
    action: A;
    args: RoutineArgs[A];
  };
}[RoutineAction];
