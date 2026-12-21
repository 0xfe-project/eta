/**
 * Routine confirmation cards in a conversation's timeline (`routine_draft` -> `routine_card`).
 *
 * Mirrors `tasks/cards.ts` so both group agents (`draft_routine` / `edit_draft_routine`) and
 * Captain (`draft_routine` / `edit_draft_routine`, plus `propose_routine` alias) propose fixed
 * recurring Automations with the exact same inline card flow. Gate 1-3 checks (`RoutineService.check`,
 * `validateTrigger`, and `verifyScript`) run during drafting/editing so invalid scripts or triggers
 * fail immediately back to the agent for self-repair before any card is emitted.
 */
import type {
  DryRunWriteRecord,
  MessageView,
  RoutineCardData,
  RoutineDraftData,
  RoutineExecution,
  RoutineModeBadge,
  RoutineRunStepView,
  RoutineSchedule,
  RoutineTrigger,
} from "@eta/client-contracts";
import type { ConversationStore } from "../conversations/store";
import type { Timeline } from "../conversations/timeline";
import type { RoutineService } from "./service";
import type { RoutineRecord } from "./store";
import { Type } from "typebox";
import { describeTrigger } from "./prompts";
import { describeSchedule } from "./schedule";
import { auditRoutineScript } from "./script-ast";
import { ScriptGateError } from "./script-gate";

export const routineScheduleSchema = Type.Union(
  [
    Type.Object({
      kind: Type.Literal("daily"),
      time: Type.String({ description: "HH:MM, 24 hours" }),
    }),
    Type.Object({
      kind: Type.Literal("weekly"),
      days: Type.Array(Type.Integer({ minimum: 0, maximum: 6 }), {
        minItems: 1,
        description: "0 is Sunday",
      }),
      time: Type.String({ description: "HH:MM, 24 hours" }),
    }),
    Type.Object({
      kind: Type.Literal("hourly"),
      every: Type.Integer({
        description: "Hours between runs: 1, 2, 3, 4, 6, 8 or 12",
      }),
    }),
    Type.Object({
      kind: Type.Literal("cron"),
      cron: Type.String({
        description: "Five fields: minute hour day-of-month month day-of-week",
      }),
    }),
  ],
  { description: "When it runs, in timezone's wall clock" },
);

export const routineTriggerSchema = Type.Object(
  {
    provider: Type.String({
      description:
        "Trigger provider id (e.g. 'composio', 'rss', 'webhook', 'web-monitor', 'file-watch', 'eta-events', or 'watch'). Discover via list_triggers.",
    }),
    source: Type.String({
      description: "External toolkit or source slug (e.g. 'github').",
    }),
    trigger: Type.String({
      description: "Trigger slug (e.g. 'GITHUB_COMMIT_EVENT').",
    }),
    accountId: Type.Optional(
      Type.Union([
        Type.String({
          description:
            "Connected account id from list_triggers when multiple accounts exist.",
        }),
        Type.Null(),
      ]),
    ),
    config: Type.Optional(
      Type.Record(Type.String(), Type.Unknown(), {
        description: "Trigger parameters matching the trigger's configSchema.",
      }),
    ),
    mode: Type.Optional(
      Type.Union([Type.Literal("webhook"), Type.Literal("poll"), Type.Null()]),
    ),
    pollingIntervalMinutes: Type.Optional(
      Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    ),
  },
  {
    description:
      "External event trigger configuration. Omit or set null for schedule-only routines.",
  },
);

export const routineExecutionSchema = Type.Union(
  [
    Type.Object({ mode: Type.Literal("prompt") }),
    Type.Object({
      mode: Type.Literal("script"),
      script: Type.String({
        description:
          'ESM source importing { routine } from "eta:routine" and/or { ai } from "eta:ai".',
      }),
      budgets: Type.Optional(
        Type.Object({
          maxAiCalls: Type.Optional(Type.Integer({ minimum: 0 })),
          maxWrites: Type.Optional(Type.Integer({ minimum: 0 })),
          maxDurationMs: Type.Optional(Type.Integer({ minimum: 1000 })),
        }),
      ),
      writes: Type.Optional(Type.Array(Type.String())),
      tlaSpec: Type.Optional(
        Type.Object({
          tla: Type.String(),
          cfg: Type.Optional(Type.String()),
        }),
      ),
      workflowGraph: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
      triggerTarget: Type.Optional(Type.String()),
    }),
  ],
  {
    description:
      'Execution mode: default "prompt" (Captain session) or Code-First "script" (verified by Gate 1-3).',
  },
);

export function describeRoutineWhen(
  schedule: RoutineSchedule | null,
  trigger: RoutineTrigger | null,
): { scheduleText: string; triggerSummary: string | null } {
  const triggerSummary = trigger !== null ? describeTrigger(trigger) : null;
  if (schedule !== null && triggerSummary !== null) {
    return {
      scheduleText: `${describeSchedule(schedule)} + ${triggerSummary}`,
      triggerSummary,
    };
  }
  if (schedule !== null) {
    return {
      scheduleText: describeSchedule(schedule),
      triggerSummary: null,
    };
  }
  if (triggerSummary !== null) {
    return {
      scheduleText: `on ${triggerSummary}`,
      triggerSummary,
    };
  }
  return { scheduleText: "", triggerSummary: null };
}

function modeBadgeFromAst(ast: {
  detectedAiCalls: number;
  hasCheck: boolean;
}): RoutineModeBadge {
  if (ast.detectedAiCalls === 0) return "code";
  return ast.hasCheck ? "guard_agent" : "hybrid";
}

function modeBadgeOf(execution: RoutineExecution | null): RoutineModeBadge {
  if (execution === null || execution.mode !== "script") return "prompt";
  try {
    return modeBadgeFromAst(auditRoutineScript(execution));
  } catch {
    return "hybrid";
  }
}

export interface RoutineDraftInput {
  name: string;
  brief: string;
  /** Optional target group conversation id; omit to default to the current group (or null in Captain DM). */
  conversationId?: string | null | undefined;
  schedule?: unknown;
  trigger?: unknown;
  execution?: unknown;
  timezone: string;
}

export interface EditRoutineDraftInput {
  name?: string | undefined;
  brief?: string | undefined;
  conversationId?: string | null | undefined;
  schedule?: unknown;
  trigger?: unknown;
  execution?: unknown;
  timezone?: string | undefined;
}

export interface ConfirmRoutineEdits {
  name?: string | undefined;
  brief?: string | undefined;
  conversationId?: string | null | undefined;
  schedule?: unknown;
  trigger?: unknown;
  execution?: unknown;
  timezone?: string | undefined;
  enabled?: boolean | undefined;
}

export interface RoutineCardsDeps {
  routines: RoutineService;
  timeline: Timeline;
  conversations: ConversationStore;
  agentName: (agentId: string) => string | undefined;
  /** Called after timeline rows change in one or more conversations. */
  changed: (conversationIds: readonly string[]) => void;
  /** Called whenever the pending routine drafts list changes. */
  draftsChanged: () => void;
}

function routineCardData(
  routine: RoutineRecord,
  trigger: RoutineTrigger | null,
  extra: { turnMessageId?: string | undefined; deleted?: boolean } = {},
): RoutineCardData {
  const { scheduleText, triggerSummary } = describeRoutineWhen(
    routine.schedule,
    trigger,
  );
  return {
    routineId: routine.id,
    name: routine.name,
    conversationId: routine.conversationId,
    scheduleText,
    triggerSummary,
    modeBadge: modeBadgeOf(routine.execution),
    timezone: routine.timezone,
    enabled: routine.enabled,
    ...(extra.deleted === true ? { deleted: true } : {}),
    ...(extra.turnMessageId === undefined
      ? {}
      : { turnMessageId: extra.turnMessageId }),
  };
}

export class RoutineCards {
  readonly #deps: RoutineCardsDeps;
  readonly #confirming = new Map<
    string,
    Promise<{ routine: RoutineRecord; message: MessageView; created: boolean }>
  >();

  constructor(deps: RoutineCardsDeps) {
    this.#deps = deps;
  }

  /** Propose a recurring routine in a conversation after Gate 1-3 validation. */
  async draft(input: {
    conversationId: string;
    agentId: string;
    draft: RoutineDraftInput;
  }): Promise<MessageView> {
    const origin = this.#deps.conversations.get(input.conversationId);
    if (origin === undefined) {
      throw new Error(`no such conversation: ${input.conversationId}`);
    }
    const targetConversationId = this.#resolveTargetConversationId(
      origin.id,
      origin.kind,
      input.draft.conversationId,
    );
    const validated = await this.#validateDraft({
      name: input.draft.name,
      brief: input.draft.brief,
      conversationId: targetConversationId,
      schedule: input.draft.schedule,
      trigger: input.draft.trigger,
      execution: input.draft.execution,
      timezone: input.draft.timezone,
    });
    const turn = this.#turnOf(origin.id, input.agentId);
    const data: RoutineDraftData = {
      ...validated,
      ...(turn === undefined ? {} : { turnMessageId: turn.id }),
    };
    const row = this.#deps.timeline.append({
      conversationId: origin.id,
      kind: "routine_draft",
      author: "agent",
      agentId: input.agentId,
      data: { ...data },
    });
    this.#deps.changed([origin.id]);
    this.#deps.draftsChanged();
    return row;
  }

  /** Update a pending `routine_draft` in-place after re-running Gate 1-3 validation. */
  async editDraft(input: {
    conversationId: string;
    messageId: string;
    edits: EditRoutineDraftInput;
  }): Promise<MessageView> {
    const origin = this.#deps.conversations.get(input.conversationId);
    if (origin === undefined) {
      throw new Error(`no such conversation: ${input.conversationId}`);
    }
    const row = this.#deps.timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== origin.id ||
      (row.kind !== "routine_draft" && row.kind !== "routine_card")
    ) {
      throw new Error("no such routine draft");
    }
    if (row.kind === "routine_card") {
      throw new Error("that routine draft was already confirmed");
    }
    const current = row.data as unknown as RoutineDraftData;
    if (current.discarded) {
      throw new Error("that routine draft was already discarded");
    }

    const targetConversationId =
      input.edits.conversationId === undefined
        ? current.conversationId
        : this.#resolveTargetConversationId(
            origin.id,
            origin.kind,
            input.edits.conversationId,
          );
    const validated = await this.#validateDraft({
      name: input.edits.name ?? current.name,
      brief: input.edits.brief ?? current.brief,
      conversationId: targetConversationId,
      schedule:
        input.edits.schedule === undefined
          ? current.schedule
          : input.edits.schedule,
      trigger:
        input.edits.trigger === undefined
          ? (current.trigger ?? null)
          : input.edits.trigger,
      execution:
        input.edits.execution === undefined
          ? (current.execution ?? null)
          : input.edits.execution,
      timezone: input.edits.timezone ?? current.timezone,
    });
    const next: RoutineDraftData = {
      ...validated,
      ...(current.turnMessageId === undefined
        ? {}
        : { turnMessageId: current.turnMessageId }),
    };
    const updated = this.#deps.timeline.setData(row.id, { ...next })!;
    this.#deps.changed([origin.id]);
    this.#deps.draftsChanged();
    return updated;
  }

  /**
   * Confirm a `routine_draft`: creates the routine and retypes the timeline row in-place to
   * `routine_card`. Concurrent or repeated confirms on the same row resolve to the same routine.
   */
  async confirm(input: {
    conversationId: string;
    messageId: string;
    edits?: ConfirmRoutineEdits | undefined;
  }): Promise<{
    routine: RoutineRecord;
    message: MessageView;
    created: boolean;
  }> {
    const existingFlight = this.#confirming.get(input.messageId);
    if (existingFlight !== undefined) {
      const result = await existingFlight;
      return { ...result, created: false };
    }
    const work = this.#confirmInner(input);
    this.#confirming.set(input.messageId, work);
    try {
      return await work;
    } finally {
      if (this.#confirming.get(input.messageId) === work) {
        this.#confirming.delete(input.messageId);
      }
    }
  }

  async #confirmInner(input: {
    conversationId: string;
    messageId: string;
    edits?: ConfirmRoutineEdits | undefined;
  }): Promise<{
    routine: RoutineRecord;
    message: MessageView;
    created: boolean;
  }> {
    const { routines, timeline } = this.#deps;
    const row = timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== input.conversationId ||
      (row.kind !== "routine_draft" && row.kind !== "routine_card")
    ) {
      throw new Error("no such routine draft");
    }
    if (row.kind === "routine_card") {
      const routine = routines.existing(String(row.data.routineId));
      return { routine, message: row, created: false };
    }
    const draft = row.data as unknown as RoutineDraftData;
    if (draft.discarded) {
      throw new Error("that routine draft was already discarded");
    }
    const origin = this.#deps.conversations.get(input.conversationId);
    if (origin === undefined) {
      throw new Error(`no such conversation: ${input.conversationId}`);
    }
    const edits = input.edits ?? {};
    const targetConversationId =
      edits.conversationId === undefined
        ? draft.conversationId
        : this.#resolveTargetConversationId(
            origin.id,
            origin.kind,
            edits.conversationId,
          );
    const routine = await routines.create({
      name: edits.name ?? draft.name,
      brief: edits.brief ?? draft.brief,
      conversationId: targetConversationId,
      schedule: edits.schedule === undefined ? draft.schedule : edits.schedule,
      trigger:
        edits.trigger === undefined ? (draft.trigger ?? null) : edits.trigger,
      execution:
        edits.execution === undefined
          ? (draft.execution ?? null)
          : edits.execution,
      timezone: edits.timezone ?? draft.timezone,
      enabled: edits.enabled ?? true,
    });
    const triggerView = routines.store.triggerView(routine.id) ?? null;
    const message = timeline.retype(row.id, "routine_card", {
      ...routineCardData(routine, triggerView, {
        turnMessageId: draft.turnMessageId,
      }),
    })!;
    this.#told(row, `created as routine “${routine.name}”`, routine.name, {
      routineId: routine.id,
    });
    this.#deps.changed([row.conversationId]);
    this.#deps.draftsChanged();
    return { routine, message, created: true };
  }

  /** Discard a pending `routine_draft`: row stays in place marked `discarded: true`. */
  discard(input: { conversationId: string; messageId: string }): MessageView {
    const { timeline } = this.#deps;
    const row = timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== input.conversationId ||
      (row.kind !== "routine_draft" && row.kind !== "routine_card")
    ) {
      throw new Error("no such routine draft");
    }
    if (row.kind === "routine_card") {
      throw new Error("that routine draft was already confirmed");
    }
    if ((row.data as unknown as RoutineDraftData).discarded) {
      throw new Error("that routine draft was already discarded");
    }
    const name = String(row.data.name ?? "");
    const message = timeline.setData(row.id, {
      ...row.data,
      discarded: true,
    })!;
    this.#told(row, "discarded, no routine was made", name);
    this.#deps.changed([row.conversationId]);
    this.#deps.draftsChanged();
    return message;
  }

  /** All pending `routine_draft` rows across all conversations, oldest first. */
  pending(): MessageView[] {
    return this.#deps.timeline.pendingRoutineDrafts();
  }

  /** Refresh every `routine_card` row for `routineId` and return touched conversation ids. */
  sync(routineId: string): string[] {
    const { routines, timeline } = this.#deps;
    const cards = timeline.routineCardsOf(routineId);
    if (cards.length === 0) return [];
    const routine = routines.store.get(routineId);
    const trigger =
      routine === undefined
        ? null
        : (routines.store.triggerView(routine.id) ?? null);
    const touched = new Set<string>();
    for (const card of cards) {
      const turnMessageId =
        typeof card.data.turnMessageId === "string"
          ? card.data.turnMessageId
          : undefined;
      const next: Record<string, unknown> =
        routine === undefined
          ? { ...card.data, deleted: true, enabled: false }
          : { ...routineCardData(routine, trigger, { turnMessageId }) };
      if (JSON.stringify(next) === JSON.stringify(card.data)) continue;
      timeline.setData(card.id, next);
      touched.add(card.conversationId);
    }
    return [...touched];
  }

  #resolveTargetConversationId(
    originId: string,
    originKind: string,
    raw: string | null | undefined,
  ): string | null {
    if (raw === undefined) {
      return originKind === "group" ? originId : null;
    }
    if (raw === null) return null;
    const trimmed = raw.trim();
    if (trimmed === "") return null;
    const target = this.#deps.conversations.get(trimmed);
    if (target === undefined) {
      throw new Error(`no such conversation: ${trimmed}`);
    }
    return target.kind === "captain" ? null : target.id;
  }

  async #validateDraft(input: {
    name: string;
    brief: string;
    conversationId: string | null;
    schedule: unknown;
    trigger: unknown;
    execution: unknown;
    timezone: string;
  }): Promise<Omit<RoutineDraftData, "turnMessageId" | "discarded">> {
    const routines = this.#deps.routines;
    const fields = routines.check({
      name: input.name,
      brief: input.brief,
      conversationId: input.conversationId,
      schedule: input.schedule,
      trigger: input.trigger,
      execution: input.execution,
      timezone: input.timezone,
    });
    if (fields.trigger !== null) {
      await routines.validateTrigger(fields.trigger, { enabled: true });
    }
    let execution = fields.execution;
    let modeBadge: RoutineModeBadge = "prompt";
    let dryRunSteps: RoutineRunStepView[] = [];
    let proposedWrites: DryRunWriteRecord[] = [];
    let gateReason: string | null = null;
    if (execution?.mode === "script") {
      const report = await routines.verifyScript({
        name: fields.name,
        trigger: fields.trigger,
        execution,
      });
      if (!report.ok) {
        throw new ScriptGateError(report.errors.join("\n"), report);
      }
      execution = {
        ...execution,
        budgets: report.ast.budgets,
        writes: report.ast.declaredWrites,
      };
      modeBadge = modeBadgeFromAst(report.ast);
      dryRunSteps = report.dryRun?.summary.steps ?? [];
      proposedWrites = report.dryRun?.summary.proposedWrites ?? [];
      gateReason = report.dryRun?.summary.gateReason ?? null;
    }
    const { scheduleText, triggerSummary } = describeRoutineWhen(
      fields.schedule,
      fields.trigger,
    );
    return {
      name: fields.name,
      brief: fields.brief,
      schedule: fields.schedule,
      ...(fields.trigger === null ? {} : { trigger: fields.trigger }),
      ...(execution === null ? {} : { execution }),
      timezone: fields.timezone,
      conversationId: fields.conversationId,
      scheduleText,
      triggerSummary,
      modeBadge,
      dryRunSteps,
      proposedWrites,
      gateReason,
    };
  }

  #told(
    row: MessageView,
    outcome: string,
    name: string,
    extra?: { routineId: string },
  ): void {
    if (row.agentId === null) return;
    const who = this.#deps.agentName(row.agentId) ?? "an agent that is gone";
    this.#deps.timeline.system(
      row.conversationId,
      `The user decided on the routine draft “${name}” by ${who}: ${outcome}.`,
      {
        event: "routine_draft_decided",
        draftId: row.id,
        agentId: row.agentId,
        outcome: extra === undefined ? "discarded" : "created",
        ...(extra === undefined ? {} : { routineId: extra.routineId }),
      },
    );
  }

  #turnOf(conversationId: string, agentId: string): MessageView | undefined {
    return this.#deps.timeline
      .active(conversationId)
      .find((row) => row.agentId === agentId);
  }
}
