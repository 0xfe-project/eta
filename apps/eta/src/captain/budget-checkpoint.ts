/**
 * Unified Captain-gated linear wake-budget checkpoint service.
 *
 * Replaces hardcoded automatic-wake stops (`GROUP_WAKE_BUDGET = 3`, `WAKE_BUDGET = 5`,
 * `TASK_AGENT_WAKES = 5`) and offers an extensible scope hook (`coordinationBudgetScope`) for
 * cross-group coordination turns & hops.
 *
 * - Initial free quota stays `base` (zero Captain overhead for short flows).
 * - When `spent >= currentLimit`:
 *   - If `halted` (Captain already stopped this scope), stay halted without extra notices.
 *   - If a checkpoint is already pending for this scope, coalesce the paused wake into it.
 *   - If `currentLimit >= hardCap` (default `10`, adjustable upward) or Captain is unavailable,
 *     hard-stop cleanly without waking Captain.
 *   - Otherwise pause the wake, attach a compact high-signal progress log, and wake Captain.
 * - Captain calls `decide_budget_checkpoint({ id, decision: "advance" | "stop", reason })`:
 *   - `advance`: linearly sets `currentLimit = Math.min(currentLimit + base, hardCap)` and replays
 *     paused wakes (re-gating any overflow beyond `currentLimit`).
 *   - `stop`: halts the scope until the user writes again and posts Captain's one-line `reason`.
 */
import type { MessageView, TaskActivityView } from "@eta/client-contracts";
import type { SettingStore } from "../settings/store";
import { redactText } from "./redact";

const SCOPES_SETTING_KEY = "budget.checkpoint.scopes";
const MAX_STORED_SCOPES = 200;
const DEFAULT_PROGRESS_ENTRIES = 8;
const MAX_PROGRESS_ENTRY_CHARS = 200;
const MAX_STOP_REASON_CHARS = 280;

export type BudgetScopeKind =
  | "conversation_mention"
  | "task_group_wake"
  | "task_agent_wake"
  | "group_coordination"
  | (string & {});

export interface BudgetScope {
  kind: BudgetScopeKind;
  scopeId: string;
  base: number;
  label: string;
  /** Monotonic marker of the latest user activity in this scope; changes reset `currentLimit` to `base`. */
  userEpoch?: string | number | undefined;
  /** Optional existing conversation id for `captain_review` linkage and reset matching. */
  conversationId?: string | null | undefined;
  /** Optional existing task id for `captain_review` linkage and reset matching. */
  taskId?: string | null | undefined;
}

export interface ProgressLogEntry {
  at: number;
  actor: string;
  kind: string;
  summary: string;
  signals: string[];
}

interface PausedWakeCallback {
  /** Re-read current spent count right before replay (handles coalesced wakes accurately). */
  currentSpent: () => number;
  /** Replay the paused wake immediately after Captain approves `advance`. */
  onResume: () => void;
  /** Optional deduplication key for `postStopNotice` across coalesced wakes. */
  stopNoticeKey?: string | undefined;
  /** Post Captain's concise one-line stop reason to the scope timeline. */
  postStopNotice?: ((reason: string, limit: number) => void) | undefined;
  /** Run per-wake cleanup when Captain decides `stop` (e.g. escalating a held Inbox question). */
  onCaptainStop?: ((reason: string, limit: number) => void) | undefined;
  /** Run per-wake fallback when a replayed overflow wake hits hard stop / Captain disabled. */
  onHardStop?:
    | ((limit: number, reason: "hard_cap" | "captain_disabled") => void)
    | undefined;
  /** Run when a user message/comment resets this scope while the checkpoint is still pending. */
  onSuperseded?: (() => void) | undefined;
  /** Scope used if an overflow wake during `advance` needs to re-gate into a new checkpoint. */
  scope?: BudgetScope | undefined;
  /** Progress log builder used if an overflow wake during `advance` opens a new checkpoint. */
  progressLog?: (() => ProgressLogEntry[]) | undefined;
}

type BudgetCheckpointStatus = "pending" | "advanced" | "stopped" | "superseded";

export interface BudgetCheckpointRecord {
  id: string;
  scopeKey: string;
  scope: BudgetScope;
  spent: number;
  currentLimit: number;
  nextLimit: number;
  hardCap: number;
  progressLog: ProgressLogEntry[];
  status: BudgetCheckpointStatus;
  decisionReason?: string | undefined;
  createdAt: number;
  decidedAt?: number | undefined;
}

interface StoredScopeState {
  kind: BudgetScopeKind;
  scopeId: string;
  base: number;
  currentLimit: number;
  userEpoch?: string | undefined;
  halted: boolean;
  stopReason?: string | undefined;
  hardStopNotifiedAtLimit?: number | undefined;
  conversationId?: string | null | undefined;
  taskId?: string | null | undefined;
  updatedAt: number;
}

export interface PeekResult {
  wouldAllow: boolean;
  currentLimit: number;
  hardCap: number;
  halted: boolean;
  stopReason?: string | undefined;
  checkpointPending: boolean;
}

export interface GateInput {
  scope: BudgetScope;
  spent: number;
  progressLog: () => ProgressLogEntry[];
  wake: PausedWakeCallback;
}

export type GateOutcome =
  | {
      action: "allow";
      currentLimit: number;
      hardCap: number;
      spent: number;
    }
  | {
      action: "paused";
      checkpointId: string;
      currentLimit: number;
      hardCap: number;
      nextLimit: number;
      coalesced: boolean;
    }
  | {
      action: "stopped";
      reason: "hard_cap" | "captain_disabled" | "captain_stopped";
      currentLimit: number;
      hardCap: number;
      stopReason?: string | undefined;
    };

export interface DecideCheckpointResult {
  checkpoint: BudgetCheckpointRecord;
  decision: "advance" | "stop";
  reason: string;
  newLimit: number;
  resumedCount: number;
}

export interface BudgetCheckpointDeps {
  settings?: Pick<SettingStore, "get" | "set"> | undefined;
  /** Returns the configured hard ceiling (default `10`). Always floored at `scope.base`. */
  hardCap: () => number;
  /** Returns true only when Captain is enabled, supervising, and has a usable model. */
  isCaptainAvailable: () => boolean;
  /** Enqueue a durable adjudication request for Captain's global session. */
  requestAdjudication: (cp: BudgetCheckpointRecord) => void | Promise<void>;
  /** Called whenever a checkpoint transitions out of `pending` (decided or superseded). */
  onSettled?: ((cp: BudgetCheckpointRecord) => void) | undefined;
  /** Clock override for tests. */
  now?: (() => number) | undefined;
  warn?: ((message: string) => void) | undefined;
}

/** Extensible scope builder so cross-group `coordinate_group` turns & hops plug into the same gate. */
export function coordinationBudgetScope(input: {
  scopeId: string;
  base: number;
  label: string;
  conversationId?: string | null | undefined;
  userEpoch?: string | number | undefined;
}): BudgetScope {
  return {
    kind: "group_coordination",
    scopeId: input.scopeId,
    base: Math.max(1, Math.trunc(input.base)),
    label: input.label,
    ...(input.conversationId === undefined
      ? {}
      : { conversationId: input.conversationId }),
    ...(input.userEpoch === undefined ? {} : { userEpoch: input.userEpoch }),
  };
}

function scopeKeyOf(scope: Pick<BudgetScope, "kind" | "scopeId">): string {
  return `${scope.kind}:${scope.scopeId}`;
}

function normalizeEpoch(
  epoch: string | number | undefined,
): string | undefined {
  return epoch === undefined ? undefined : String(epoch);
}

function collapseLine(raw: string, maxChars: number): string {
  const cleaned = redactText(raw).replaceAll(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1))}…`;
}

const COMMIT_SHA_RE = /\b[0-9a-f]{7,40}\b/gi;
const PR_URL_RE = /\/pull\/(\d+)\b/gi;
const HASH_REF_RE = /(?:^|[\s(])#(\d+)\b/g;
const TEST_CI_RE =
  /\b(?:ci\s+(?:green|red|pass(?:ed)?|fail(?:ed)?|pending)|tests?\s+(?:pass(?:ed)?|fail(?:ed)?)|\d+\s+(?:passed|failed)|vitest|dprint|knip|typecheck|lint)\b/gi;

/** Extracts deduplicated verifiable-progress tokens (commits, PR/task refs, CI/test deltas). */
export function extractProgressSignals(
  text: string,
  extra: readonly string[] = [],
): string[] {
  const found = new Set<string>();
  for (const item of extra) {
    const trimmed = collapseLine(item, 80);
    if (trimmed !== "") found.add(trimmed);
  }
  const source = redactText(text);
  for (const match of source.matchAll(PR_URL_RE)) {
    found.add(`PR #${match[1]}`);
  }
  for (const match of source.matchAll(HASH_REF_RE)) {
    found.add(`#${match[1]}`);
  }
  for (const match of source.matchAll(COMMIT_SHA_RE)) {
    const sha = match[0];
    // Ignore pure decimal numbers or timestamps that happen to match hex digits.
    if (/[a-f]/i.test(sha) && /\d/.test(sha))
      found.add(`commit:${sha.slice(0, 9)}`);
  }
  for (const match of source.matchAll(TEST_CI_RE)) {
    found.add(match[0].toLowerCase());
  }
  return [...found].slice(0, 6);
}

/** Builds a compact high-signal progress log from recent non-held conversation rows. */
export function buildConversationProgressLog(
  messages: readonly MessageView[],
  agentName: (id: string) => string | undefined,
  limit = DEFAULT_PROGRESS_ENTRIES,
): ProgressLogEntry[] {
  const recent = messages
    .filter((row) => row.data.held === undefined)
    .slice(-Math.max(1, limit));
  return recent.map((row) => {
    const actor =
      row.author === "user"
        ? "user"
        : row.author === "captain"
          ? "Captain"
          : row.author === "system"
            ? "system"
            : (agentName(row.agentId ?? "") ?? row.agentId ?? "agent");
    const extra: string[] = [];
    if (typeof row.data.event === "string")
      extra.push(`event:${row.data.event}`);
    if (row.status === "failed" || row.status === "stopped")
      extra.push(`status:${row.status}`);
    if (Array.isArray(row.data.artifacts)) {
      for (const art of row.data.artifacts.slice(0, 3)) {
        if (typeof art === "object" && art !== null && "title" in art) {
          const title = (art as { title?: unknown }).title;
          if (typeof title === "string" && title.trim() !== "")
            extra.push(`artifact:${title.trim()}`);
        }
      }
    }
    const baseText =
      row.text.trim() !== ""
        ? row.text
        : row.kind === "task_card"
          ? `task card ${String(row.data.taskNumber ?? "")}`
          : `[${row.kind}]`;
    return {
      at: row.updatedAt || row.createdAt,
      actor,
      kind: row.kind,
      summary: collapseLine(baseText, MAX_PROGRESS_ENTRY_CHARS),
      // Half a sentence is no evidence of progress.
      signals: extractProgressSignals(
        row.status === "stopped" ? "" : baseText,
        extra,
      ),
    };
  });
}

/** Builds a compact high-signal progress log from recent task activity rows. */
export function buildTaskProgressLog(
  activity: readonly TaskActivityView[],
  agentName: (id: string) => string | undefined,
  limit = DEFAULT_PROGRESS_ENTRIES,
): ProgressLogEntry[] {
  return activity.slice(-Math.max(1, limit)).map((entry) => {
    const actor =
      entry.actor.kind === "user"
        ? "user"
        : entry.actor.kind === "system"
          ? "system"
          : (agentName(entry.actor.agentId ?? "") ??
            entry.actor.agentId ??
            "agent");
    const extra: string[] = [];
    let body = entry.body ?? "";
    if (entry.kind === "status") {
      const from = String(entry.data.from ?? "?");
      const to = String(entry.data.to ?? "?");
      extra.push(`status:${from}->${to}`);
      if (body === "") body = `status ${from} -> ${to}`;
    } else if (entry.kind === "artifact") {
      const title = String(entry.data.title ?? "artifact");
      const version = entry.data.version
        ? ` v${String(entry.data.version)}`
        : "";
      extra.push(`artifact:${title}${version}`);
      if (body === "") body = `published ${title}${version}`;
    } else if (
      entry.kind === "run_completed" ||
      entry.kind === "run_failed" ||
      entry.kind === "run_interrupted"
    ) {
      extra.push(entry.kind);
      if (body === "") body = entry.kind.replaceAll("_", " ");
    } else if (entry.kind === "subtask" || entry.kind === "dependency") {
      const action = String(entry.data.action ?? "updated");
      const num =
        typeof entry.data.number === "number" ? `#${entry.data.number}` : "";
      extra.push(`${entry.kind}:${action}${num}`);
      if (body === "") body = `${entry.kind} ${action} ${num}`.trim();
    } else if (body === "") {
      body = entry.kind;
    }
    return {
      at: entry.createdAt,
      actor,
      kind: entry.kind,
      summary: collapseLine(body, MAX_PROGRESS_ENTRY_CHARS),
      signals: extractProgressSignals(body, extra),
    };
  });
}

/** Human-readable one-paragraph summary sent to Captain inside `<captain-review>`. */
export function formatCheckpointReviewBody(cp: BudgetCheckpointRecord): string {
  const lines = [
    `Wake checkpoint ${cp.id} paused ${cp.scope.label} (${cp.scope.kind}) after ${cp.spent}/${cp.currentLimit} automatic wakes (advance -> ${cp.nextLimit}, hard cap ${cp.hardCap}).`,
    `Call decide_budget_checkpoint({ id: "${cp.id}", decision: "advance" | "stop", reason: "..." }).`,
  ];
  if (cp.progressLog.length > 0) {
    lines.push("Recent turns:");
    for (const entry of cp.progressLog) {
      const sig =
        entry.signals.length > 0 ? ` [${entry.signals.join(", ")}]` : "";
      lines.push(`- ${entry.actor} (${entry.kind}): ${entry.summary}${sig}`);
    }
  }
  return lines.join("\n");
}

/** Structured metadata attached to the `captain_review` row for UI rendering and inspection. */
export function checkpointReviewData(
  cp: BudgetCheckpointRecord,
): Record<string, unknown> {
  return {
    checkpointId: cp.id,
    scopeKind: cp.scope.kind,
    scopeId: cp.scope.scopeId,
    scopeLabel: cp.scope.label,
    spent: cp.spent,
    currentLimit: cp.currentLimit,
    nextLimit: cp.nextLimit,
    hardCap: cp.hardCap,
    progressCount: cp.progressLog.length,
    ...(cp.scope.conversationId
      ? { conversationId: cp.scope.conversationId }
      : {}),
    ...(cp.scope.taskId ? { taskId: cp.scope.taskId } : {}),
  };
}

interface ActiveCheckpoint {
  record: BudgetCheckpointRecord;
  wakes: PausedWakeCallback[];
}

export class BudgetCheckpoint {
  readonly #deps: BudgetCheckpointDeps;
  readonly #now: () => number;
  readonly #scopes = new Map<string, StoredScopeState>();
  readonly #checkpoints = new Map<string, BudgetCheckpointRecord>();
  readonly #pendingByKey = new Map<string, ActiveCheckpoint>();

  constructor(deps: BudgetCheckpointDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#loadScopes();
  }

  /** Hard cap enforced for a scope with the given `base` (never below `base`). */
  hardCapFor(base: number): number {
    const raw = this.#deps.hardCap();
    const safe = Number.isFinite(raw) ? Math.trunc(raw) : base;
    return Math.max(base, safe);
  }

  /** Whether hitting `currentLimit` on this scope can wake Captain rather than hard-stopping immediately. */
  canAdvance(scope: BudgetScope): boolean {
    const key = scopeKeyOf(scope);
    const state = this.#effectiveState(key, scope);
    return (
      !state.halted &&
      this.#deps.isCaptainAvailable() &&
      state.currentLimit < this.hardCapFor(scope.base)
    );
  }

  /** Pure read: returns current effective limit/halted/pending status without mutating state. */
  peek(scope: BudgetScope, spent: number): PeekResult {
    const key = scopeKeyOf(scope);
    const hardCap = this.hardCapFor(scope.base);
    const state = this.#effectiveState(key, scope);
    const checkpointPending =
      !this.#epochChanged(this.#scopes.get(key), scope) &&
      this.#pendingByKey.has(key);
    return {
      wouldAllow:
        !state.halted && !checkpointPending && spent < state.currentLimit,
      currentLimit: state.currentLimit,
      hardCap,
      halted: state.halted,
      ...(state.stopReason === undefined
        ? {}
        : { stopReason: state.stopReason }),
      checkpointPending,
    };
  }

  /**
   * Gate an automatic wake against the scope's linear budget.
   * Free quota (`spent < currentLimit`) returns `"allow"` immediately with zero Captain overhead.
   */
  gate(input: GateInput): GateOutcome {
    const { scope, spent } = input;
    const key = scopeKeyOf(scope);
    const hardCap = this.hardCapFor(scope.base);
    const existing = this.#scopes.get(key);
    if (existing !== undefined && this.#epochChanged(existing, scope)) {
      this.#resetKey(key);
    }
    const state = this.#ensureState(key, scope);

    if (state.halted) {
      return {
        action: "stopped",
        reason: "captain_stopped",
        currentLimit: state.currentLimit,
        hardCap,
        ...(state.stopReason === undefined
          ? {}
          : { stopReason: state.stopReason }),
      };
    }

    if (spent < state.currentLimit) {
      return {
        action: "allow",
        currentLimit: state.currentLimit,
        hardCap,
        spent,
      };
    }

    const active = this.#pendingByKey.get(key);
    if (active !== undefined) {
      active.wakes.push({
        ...input.wake,
        scope: input.wake.scope ?? scope,
        progressLog: input.wake.progressLog ?? input.progressLog,
      });
      return {
        action: "paused",
        checkpointId: active.record.id,
        currentLimit: active.record.currentLimit,
        hardCap: active.record.hardCap,
        nextLimit: active.record.nextLimit,
        coalesced: true,
      };
    }

    if (state.currentLimit >= hardCap) {
      return {
        action: "stopped",
        reason: "hard_cap",
        currentLimit: state.currentLimit,
        hardCap,
      };
    }

    if (!this.#deps.isCaptainAvailable()) {
      return {
        action: "stopped",
        reason: "captain_disabled",
        currentLimit: state.currentLimit,
        hardCap,
      };
    }

    const nextLimit = Math.min(state.currentLimit + scope.base, hardCap);
    const record: BudgetCheckpointRecord = {
      id: crypto.randomUUID(),
      scopeKey: key,
      scope: { ...scope },
      spent,
      currentLimit: state.currentLimit,
      nextLimit,
      hardCap,
      progressLog: input.progressLog(),
      status: "pending",
      createdAt: this.#now(),
    };
    this.#checkpoints.set(record.id, record);
    this.#pendingByKey.set(key, {
      record,
      wakes: [
        {
          ...input.wake,
          scope: input.wake.scope ?? scope,
          progressLog: input.wake.progressLog ?? input.progressLog,
        },
      ],
    });
    this.#touchState(key, state);

    try {
      const maybePromise = this.#deps.requestAdjudication(record);
      if (
        maybePromise &&
        typeof (maybePromise as Promise<void>).catch === "function"
      ) {
        void (maybePromise as Promise<void>).catch((error: unknown) => {
          this.#deps.warn?.(
            `[eta] BudgetCheckpoint adjudication failed for ${record.id}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });
      }
    } catch (error) {
      this.#pendingByKey.delete(key);
      record.status = "stopped";
      record.decisionReason = "Failed to enqueue Captain review.";
      record.decidedAt = this.#now();
      this.#deps.warn?.(
        `[eta] BudgetCheckpoint could not enqueue review for ${record.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return {
        action: "stopped",
        reason: "captain_disabled",
        currentLimit: state.currentLimit,
        hardCap,
      };
    }

    return {
      action: "paused",
      checkpointId: record.id,
      currentLimit: state.currentLimit,
      hardCap,
      nextLimit,
      coalesced: false,
    };
  }

  /** Apply Captain's adjudication (`advance` linearly by `+base`, or `stop` with one-line reason). */
  decide(input: {
    id: string;
    decision: "advance" | "stop";
    reason: string;
  }): DecideCheckpointResult {
    const reason = collapseLine(input.reason, MAX_STOP_REASON_CHARS);
    if (reason === "") {
      throw new Error("decide_budget_checkpoint requires a concise reason.");
    }
    const record = this.#checkpoints.get(input.id);
    if (record === undefined) {
      throw new Error(`No budget checkpoint with id "${input.id}".`);
    }
    if (record.status !== "pending") {
      throw new Error(
        `Budget checkpoint "${input.id}" is already ${record.status}.`,
      );
    }
    const active = this.#pendingByKey.get(record.scopeKey);
    const wakes = active?.record.id === record.id ? active.wakes : [];
    this.#pendingByKey.delete(record.scopeKey);

    const state = this.#ensureState(record.scopeKey, record.scope);
    const hardCap = this.hardCapFor(record.scope.base);
    record.decisionReason = reason;
    record.decidedAt = this.#now();

    if (input.decision === "advance") {
      const newLimit = Math.min(
        state.currentLimit + record.scope.base,
        hardCap,
      );
      state.currentLimit = newLimit;
      state.halted = false;
      state.stopReason = undefined;
      state.hardStopNotifiedAtLimit = undefined;
      this.#touchState(record.scopeKey, state);
      record.status = "advanced";
      record.nextLimit = newLimit;
      this.#deps.onSettled?.(record);

      let resumedCount = 0;
      const overflow: PausedWakeCallback[] = [];
      for (const wake of wakes) {
        if (wake.currentSpent() < newLimit) {
          resumedCount += 1;
          wake.onResume();
        } else {
          overflow.push(wake);
        }
      }
      for (const wake of overflow) {
        const outcome = this.gate({
          scope: wake.scope ?? record.scope,
          spent: wake.currentSpent(),
          progressLog: wake.progressLog ?? (() => []),
          wake,
        });
        if (outcome.action === "allow") {
          resumedCount += 1;
          wake.onResume();
        } else if (
          outcome.action === "stopped" &&
          outcome.reason !== "captain_stopped"
        ) {
          wake.onHardStop?.(outcome.currentLimit, outcome.reason);
        }
      }
      return {
        checkpoint: record,
        decision: "advance",
        reason,
        newLimit,
        resumedCount,
      };
    }

    state.halted = true;
    state.stopReason = reason;
    this.#touchState(record.scopeKey, state);
    record.status = "stopped";
    this.#deps.onSettled?.(record);

    const postedNoticeKeys = new Set<string>();
    for (const wake of wakes) {
      if (wake.postStopNotice) {
        const noticeKey = wake.stopNoticeKey ?? "__default__";
        if (!postedNoticeKeys.has(noticeKey)) {
          postedNoticeKeys.add(noticeKey);
          wake.postStopNotice(reason, state.currentLimit);
        }
      }
      wake.onCaptainStop?.(reason, state.currentLimit);
    }

    return {
      checkpoint: record,
      decision: "stop",
      reason,
      newLimit: state.currentLimit,
      resumedCount: 0,
    };
  }

  /**
   * Returns `true` the first time a hard-stop notice is emitted at `limit` in the scope's current
   * userEpoch, and `false` on duplicates so timelines stay uncluttered.
   */
  markNotified(scope: BudgetScope, limit: number): boolean {
    const key = scopeKeyOf(scope);
    const existing = this.#scopes.get(key);
    if (existing !== undefined && this.#epochChanged(existing, scope)) {
      this.#resetKey(key);
    }
    const state = this.#ensureState(key, scope);
    if (state.hardStopNotifiedAtLimit === limit) return false;
    state.hardStopNotifiedAtLimit = limit;
    this.#touchState(key, state);
    return true;
  }

  /** Reset a specific `(kind, scopeId)` back to `base` and supersede any active checkpoint. */
  resetScope(kind: BudgetScopeKind, scopeId: string): void {
    this.#resetKey(`${kind}:${scopeId}`);
  }

  /** Reset all scopes tied to `conversationId` when the user sends a new message there. */
  resetConversation(conversationId: string): void {
    const keys = new Set<string>();
    for (const [key, state] of this.#scopes) {
      if (
        state.conversationId === conversationId ||
        key.startsWith(`conversation_mention:${conversationId}:`) ||
        (state.kind === "task_group_wake" &&
          state.scopeId.endsWith(`:${conversationId}`)) ||
        (state.kind === "group_coordination" &&
          state.scopeId.includes(conversationId))
      ) {
        keys.add(key);
      }
    }
    for (const [key, active] of this.#pendingByKey) {
      if (
        active.record.scope.conversationId === conversationId ||
        key.startsWith(`conversation_mention:${conversationId}:`) ||
        (active.record.scope.kind === "task_group_wake" &&
          active.record.scope.scopeId.endsWith(`:${conversationId}`)) ||
        (active.record.scope.kind === "group_coordination" &&
          active.record.scope.scopeId.includes(conversationId))
      ) {
        keys.add(key);
      }
    }
    for (const key of keys) this.#resetKey(key);
  }

  /** Reset all scopes tied to `taskId` when the user posts a new comment on that task. */
  resetTask(taskId: string): void {
    const keys = new Set<string>();
    for (const [key, state] of this.#scopes) {
      if (
        state.taskId === taskId ||
        key === `task_agent_wake:${taskId}` ||
        key.startsWith(`task_group_wake:${taskId}:`)
      ) {
        keys.add(key);
      }
    }
    for (const [key, active] of this.#pendingByKey) {
      if (
        active.record.scope.taskId === taskId ||
        key === `task_agent_wake:${taskId}` ||
        key.startsWith(`task_group_wake:${taskId}:`)
      ) {
        keys.add(key);
      }
    }
    for (const key of keys) this.#resetKey(key);
  }

  checkpoint(id: string): BudgetCheckpointRecord | undefined {
    return this.#checkpoints.get(id);
  }

  pendingCheckpoints(): BudgetCheckpointRecord[] {
    return [...this.#pendingByKey.values()].map((entry) => entry.record);
  }

  #epochChanged(
    state: StoredScopeState | undefined,
    scope: BudgetScope,
  ): boolean {
    if (state === undefined) return false;
    const incoming = normalizeEpoch(scope.userEpoch);
    if (incoming === undefined) return false;
    return state.userEpoch !== undefined && state.userEpoch !== incoming;
  }

  #effectiveState(key: string, scope: BudgetScope): StoredScopeState {
    const existing = this.#scopes.get(key);
    if (existing !== undefined && !this.#epochChanged(existing, scope)) {
      return existing;
    }
    return {
      kind: scope.kind,
      scopeId: scope.scopeId,
      base: scope.base,
      currentLimit: scope.base,
      userEpoch: normalizeEpoch(scope.userEpoch),
      halted: false,
      conversationId: scope.conversationId ?? null,
      taskId: scope.taskId ?? null,
      updatedAt: this.#now(),
    };
  }

  #ensureState(key: string, scope: BudgetScope): StoredScopeState {
    let state = this.#scopes.get(key);
    if (state === undefined) {
      state = {
        kind: scope.kind,
        scopeId: scope.scopeId,
        base: scope.base,
        currentLimit: scope.base,
        userEpoch: normalizeEpoch(scope.userEpoch),
        halted: false,
        conversationId: scope.conversationId ?? null,
        taskId: scope.taskId ?? null,
        updatedAt: this.#now(),
      };
      this.#scopes.set(key, state);
      this.#persistScopes();
      return state;
    }
    let changed = false;
    const incoming = normalizeEpoch(scope.userEpoch);
    if (incoming !== undefined && state.userEpoch !== incoming) {
      state.userEpoch = incoming;
      changed = true;
    }
    if (
      scope.conversationId !== undefined &&
      state.conversationId !== scope.conversationId
    ) {
      state.conversationId = scope.conversationId;
      changed = true;
    }
    if (scope.taskId !== undefined && state.taskId !== scope.taskId) {
      state.taskId = scope.taskId;
      changed = true;
    }
    if (changed) this.#touchState(key, state);
    return state;
  }

  #resetKey(key: string): void {
    const hadState = this.#scopes.delete(key);
    if (hadState) this.#persistScopes();
    const active = this.#pendingByKey.get(key);
    if (active === undefined) return;
    this.#pendingByKey.delete(key);
    active.record.status = "superseded";
    active.record.decisionReason = "Reset by new user message.";
    active.record.decidedAt = this.#now();
    this.#deps.onSettled?.(active.record);
    for (const wake of active.wakes) {
      wake.onSuperseded?.();
    }
  }

  #touchState(key: string, state: StoredScopeState): void {
    state.updatedAt = this.#now();
    this.#scopes.set(key, state);
    this.#persistScopes();
  }

  #loadScopes(): void {
    const raw = this.#deps.settings?.get(SCOPES_SETTING_KEY);
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null || Array.isArray(value))
        continue;
      const entry = value as Record<string, unknown>;
      if (
        typeof entry.kind !== "string" ||
        typeof entry.scopeId !== "string" ||
        typeof entry.base !== "number" ||
        !Number.isInteger(entry.base) ||
        entry.base < 1 ||
        typeof entry.currentLimit !== "number" ||
        !Number.isInteger(entry.currentLimit) ||
        entry.currentLimit < entry.base
      ) {
        continue;
      }
      this.#scopes.set(key, {
        kind: entry.kind,
        scopeId: entry.scopeId,
        base: entry.base,
        currentLimit: entry.currentLimit,
        ...(typeof entry.userEpoch === "string"
          ? { userEpoch: entry.userEpoch }
          : {}),
        halted: entry.halted === true,
        ...(typeof entry.stopReason === "string"
          ? { stopReason: entry.stopReason }
          : {}),
        ...(typeof entry.hardStopNotifiedAtLimit === "number"
          ? { hardStopNotifiedAtLimit: entry.hardStopNotifiedAtLimit }
          : {}),
        ...(typeof entry.conversationId === "string" ||
        entry.conversationId === null
          ? { conversationId: entry.conversationId }
          : {}),
        ...(typeof entry.taskId === "string" || entry.taskId === null
          ? { taskId: entry.taskId }
          : {}),
        updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
      });
    }
  }

  #persistScopes(): void {
    if (this.#deps.settings === undefined) return;
    const entries = [...this.#scopes.entries()]
      .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
      .slice(0, MAX_STORED_SCOPES);
    if (entries.length < this.#scopes.size) {
      this.#scopes.clear();
      for (const [k, v] of entries) this.#scopes.set(k, v);
    }
    this.#deps.settings.set(SCOPES_SETTING_KEY, Object.fromEntries(entries));
  }
}
