import type { CallFrame } from "@eta/client-wire-proto";
import type { ThinkingLevel } from "./data";
import type { AgentRuntime, ConversationSummary, MessageView } from "./product";
import type {
  RoutineExecution,
  RoutineSchedule,
  RoutineTrigger,
  ScriptDryRunSummary,
} from "./routines";
import type { BoardTaskDetail, BoardTaskStatus } from "./tasks";

export const CAPTAIN_ACTIONS = [
  "ensure",
  "direct",
  "setModel",
  "setAvatar",
  "assign",
  "decideOperation",
  "setMemoryPaused",
  "promptHistory",
  "setPrompt",
  "rollbackPrompt",
  "setSetting",
  "settingHistory",
  "rollbackSetting",
  /**
   * @deprecated Captain no longer raises alerts and no client lists them. The host still answers
   * it, so a page from before that (one that still drew a "Mark read" button) does not error.
   */
  "markNotificationRead",
] as const;
export type CaptainAction = (typeof CAPTAIN_ACTIONS)[number];

export const CAPTAIN_ASSIGNMENT_STATUSES = [
  "dispatched",
  "working",
  "completed",
  "failed",
  "blocked",
  "cancelled",
] as const;
export type CaptainAssignmentStatus =
  (typeof CAPTAIN_ASSIGNMENT_STATUSES)[number];

export const CAPTAIN_OPERATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "applied",
  "failed",
  "expired",
] as const;
export type CaptainOperationStatus =
  (typeof CAPTAIN_OPERATION_STATUSES)[number];

export const CAPTAIN_PROMPT_KINDS = [
  "instructions",
  "persona",
  "base",
] as const;
export type CaptainPromptKind = (typeof CAPTAIN_PROMPT_KINDS)[number];

export interface CaptainIdentityView {
  agentId: string;
  name: string;
  home: string;
  /** `provider:modelId`, or null until the user chooses what answers for Captain. */
  model: string | null;
  conversationId: string | null;
  createdAt: number;
}

/**
 * The `identity` section of the `captain` target: Captain, and its conversation as a row of
 * `conversations.list` would show it (last message, unread, members and their sessions). Captain's
 * conversation is not in that list, so this is where a client reads it.
 */
export interface CaptainIdentitySection extends CaptainIdentityView {
  conversation: ConversationSummary | null;
}

export const COORDINATION_MODES = ["steward", "captain"] as const;
export type CoordinationMode = (typeof COORDINATION_MODES)[number];

export const COORDINATION_REQUEST_STATUSES = [
  "open",
  "resolved",
  "declined",
] as const;
export type CoordinationRequestStatus =
  (typeof COORDINATION_REQUEST_STATUSES)[number];

export interface CoordinationRequestView {
  id: string;
  mode: CoordinationMode;
  fromConversationId: string;
  fromAgentId: string;
  fromMessageId: string | null;
  toConversationId: string | null;
  toAgentId: string | null;
  targetHint: string | null;
  rootMessageId: string | null;
  hopDepth: number;
  requestText: string;
  contextText: string | null;
  status: CoordinationRequestStatus;
  resolvedByAgentId: string | null;
  resolutionMessageId: string | null;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export interface CaptainAssignmentTargetView {
  id: string;
  agentId: string;
  replyId: string | null;
  status: CaptainAssignmentStatus;
  taskCount: number;
}

export interface CaptainAssignmentView {
  id: string;
  conversationId: string;
  messageId: string;
  rootMessageId: string | null;
  requestId?: string | null;
  captainAgentId: string;
  round: number;
  status: CaptainAssignmentStatus;
  targets: CaptainAssignmentTargetView[];
  createdAt: number;
  updatedAt: number;
}

export interface CaptainOperationView {
  id: string;
  kind: string;
  actorAgentId: string | null;
  requiresApproval: boolean;
  status: CaptainOperationStatus;
  payload: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * A group Captain proposed: the payload of a `create_group` operation. Nothing exists until the user
 * confirms it; then the directory is added as a project if it is not one yet, and the group is made.
 */
export interface CaptainGroupProposal {
  /** Where Captain proposed it: the card is there, and so is the message that tells Captain. */
  originConversationId: string;
  /** The card's row in that conversation. */
  messageId: string;
  name: string;
  memberIds: string[];
  /** One of `memberIds`, or null: the group has no steward. */
  stewardId: string | null;
  /** The project it goes in; null when the directory is not a project yet. */
  projectId: string | null;
  machineId: string;
  path: string;
  /** What the directory is called on the card: the project's name, or the new one's. */
  projectName: string;
}

/** What a confirmed `create_group` made. */
export interface CaptainGroupResult {
  conversationId: string;
  projectId: string;
  /** The directory became a project when the group was made. */
  projectCreated: boolean;
}

/**
 * An agent Captain proposed: the payload of a `create_agent` operation. Nothing exists until the user
 * confirms it; then the agent, its workspace project and its first prompt versions are made, on the
 * primary machine. The persona is one of the cards that already exist, named by its id — no card is
 * written — and the model is the one the user chose.
 */
export interface CaptainAgentProposal {
  /** Where Captain proposed it: the card is there. */
  originConversationId: string;
  /** The card's row in that conversation. */
  messageId: string;
  name: string;
  /** What the agent is for, and when it should retire: one sentence, read on the card. */
  purpose: string;
  instructions: string;
  /** The id of an existing persona card (empty for external runtimes; never the card's text). */
  persona: string;
  model: string;
  runtime: AgentRuntime;
  /** The id of the machine it runs on; null follows the project (`"eta"` only). */
  machineId?: string | null;
  /** Thinking level for the agent, or null/undefined for the model's default. */
  thinkingLevel?: ThinkingLevel | null;
  plugins: string[];
}

/** What a confirmed `create_agent` made. */
export interface CaptainAgentResult {
  agentId: string;
  projectId: string;
  name: string;
}

/**
 * A routine Captain proposed: the payload of a `create_routine` operation. Nothing exists until the
 * user confirms it; then the routine is made, enabled, with this brief as its version 1. It runs as
 * Captain, so it names no agent and no model.
 */
export interface CaptainRoutineProposal {
  /** Where Captain proposed it: the card is there. */
  originConversationId: string;
  /** The card's row in that conversation. */
  messageId: string;
  name: string;
  brief: string;
  schedule: RoutineSchedule | null;
  trigger?: RoutineTrigger | null;
  execution?: RoutineExecution | null;
  dryRunPreview?: ScriptDryRunSummary | null;
  timezone: string;
  /** The schedule / trigger as a person reads it, in English: "every Mon at 09:00". */
  scheduleText: string;
}

/** What a confirmed `create_routine` made. */
export interface CaptainRoutineResult {
  routineId: string;
  name: string;
}

/**
 * Every proposal Captain makes goes the same way: a pending operation of its kind (`create_group`,
 * `create_agent`), a card in the conversation it was proposed from, the user's answer on that card,
 * and a message that tells Captain how it ended. What follows is what clients read of that.
 */

/** The `event` of the system row that draws a proposal as a card. */
export const CAPTAIN_PROPOSAL_EVENT = "captain_proposal";

/** The data of that row. `kind` is the operation's; `proposal` is its payload, as it was proposed. */
export interface CaptainProposalRowData<P = Record<string, unknown>> {
  event: typeof CAPTAIN_PROPOSAL_EVENT;
  kind: string;
  operationId: string;
  proposal: P;
}

/** A proposal card's row, as `captainProposalOf` reads it. */
export interface CaptainProposalRow<P = Record<string, unknown>> {
  kind: string;
  operationId: string;
  proposal: P;
}

/**
 * The events rows were drawn from before every kind shared one, with the kind each stands for. A
 * row of these carries the same `operationId` and `proposal`.
 */
const LEGACY_PROPOSAL_EVENTS: Record<string, string> = {
  captain_group_proposal: "create_group",
  captain_agent_proposal: "create_agent",
};

/** The proposal a row draws as a card, old rows included; undefined for any other row. */
export function captainProposalOf<P = Record<string, unknown>>(
  message: Pick<MessageView, "data">,
): CaptainProposalRow<P> | undefined {
  const data = message.data as Record<string, unknown> | null | undefined;
  if (data === null || data === undefined || typeof data !== "object") {
    return undefined;
  }
  const { event, kind, operationId, proposal } = data as {
    event?: unknown;
    kind?: unknown;
    operationId?: unknown;
    proposal?: unknown;
  };
  if (typeof event !== "string") return undefined;
  const known =
    event === CAPTAIN_PROPOSAL_EVENT
      ? typeof kind === "string"
        ? kind
        : undefined
      : LEGACY_PROPOSAL_EVENTS[event];
  if (
    known === undefined ||
    typeof operationId !== "string" ||
    typeof proposal !== "object" ||
    proposal === null
  )
    return undefined;
  return { kind: known, operationId, proposal: proposal as P };
}

/**
 * `MessageView.data.captainOutcome` of the message that tells Captain how a proposal it made ended.
 * That message is Captain's context, in English, and wakes its next turn; the user already sees the
 * outcome on the proposal's card, so clients do not draw it.
 *
 * Only a proposal reports back. An agent or a group the user makes in a dialog is no operation, so
 * nothing is said about it.
 */
export interface CaptainOutcomeData {
  operationId: string;
  kind: string;
  status: CaptainOperationStatus;
}

/** The keys the mark had before every kind shared one; messages carrying them are still skipped. */
const LEGACY_OUTCOME_KEYS = ["captainGroupOutcome", "captainAgentOutcome"];

/**
 * The opening of the outcome message as the host wrote it before it carried a mark at all:
 * `Your proposed group "<name>" (operation <uuid>) was confirmed…` or `…was rejected…`. Only a
 * `system` message is matched, and only the host writes those. The host still opens a group's
 * outcome this way, so a client from before the shared mark keeps skipping it.
 */
const LEGACY_GROUP_OUTCOME =
  /^Your proposed group "[\s\S]*" \(operation ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\) was (?:confirmed|rejected) by the user/;

/** Whether a row is the message that tells Captain how a proposal it made ended; clients skip it. */
export function isCaptainOutcome(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  if (message.author !== "system" || message.kind !== "message") return false;
  for (const key of ["captainOutcome", ...LEGACY_OUTCOME_KEYS]) {
    const outcome = message.data[key];
    if (typeof outcome === "object" && outcome !== null) return true;
  }
  return LEGACY_GROUP_OUTCOME.test(message.text);
}

/** The operation id of a Captain proposal-outcome row, if present (including legacy rows). */
export function captainOutcomeOperationId(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): string | undefined {
  if (message.author !== "system" || message.kind !== "message")
    return undefined;
  for (const key of ["captainOutcome", ...LEGACY_OUTCOME_KEYS]) {
    const outcome = message.data[key];
    if (
      typeof outcome === "object" &&
      outcome !== null &&
      "operationId" in outcome &&
      typeof outcome.operationId === "string"
    )
      return outcome.operationId;
  }
  return LEGACY_GROUP_OUTCOME.exec(message.text)?.[1];
}

/** Whether a row is a Supervisor `<captain-review>` prompt row. */
export function isCaptainReview(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  if (message.author !== "system" || message.kind !== "message") return false;
  if (
    typeof message.data.captainReview === "object" &&
    message.data.captainReview !== null
  )
    return true;
  const open = message.text.indexOf("<captain-review>");
  const close = message.text.lastIndexOf("</captain-review>");
  return open >= 0 && close > open;
}

export interface CaptainPromptVersionView {
  id: string;
  subjectId: string;
  kind: CaptainPromptKind;
  version: number;
  content: string;
  actorAgentId: string | null;
  createdAt: number;
}

export interface CaptainSettingView {
  key: string;
  value: unknown;
  version: number;
  updatedAt: number;
}

export interface CaptainMemoryPauseView {
  scopeType: "conversation" | "task";
  scopeId: string;
  paused: boolean;
  updatedBy: string | null;
  updatedAt: number;
}

export interface CaptainSettingsView {
  supervisorEnabled: boolean;
  patrolMinutes: number;
  inboxMinutes: number;
  stuckMinutes: number;
  retryLimit: number;
  loopRounds: number;
  maxAutoWakeLimit: number;
}

export interface CaptainSections {
  /** The host sends a `CaptainIdentitySection`; a client that needs only the identity reads this. */
  identity: CaptainIdentityView | null;
  assignments: CaptainAssignmentView[];
  operations: CaptainOperationView[];
  memoryPauses: CaptainMemoryPauseView[];
  settings: CaptainSettingsView;
}

export interface CaptainAssignInput {
  conversationId: string;
  text: string;
  agentIds: string[];
  mode?: "queue" | "steer";
  rootMessageId?: string | null;
  requestId?: string | null;
}

export interface CaptainArgs {
  ensure: Record<string, never>;
  direct: Record<string, never>;
  setModel: { model: string; thinkingLevel?: ThinkingLevel | null };
  /** The seed Captain's face is drawn from, as `agents.update` takes one. */
  setAvatar: { avatarSeed: string };
  assign: CaptainAssignInput;
  decideOperation: {
    operationId: string;
    decision: "approve" | "reject";
  };
  setMemoryPaused: {
    scopeType: "conversation" | "task";
    scopeId: string;
    paused: boolean;
  };
  promptHistory: {
    subjectId?: string;
    kind?: CaptainPromptKind;
    limit?: number;
  };
  setPrompt: {
    subjectId: string;
    kind: CaptainPromptKind;
    content: string;
  };
  rollbackPrompt: {
    subjectId: string;
    kind: CaptainPromptKind;
    version: number;
  };
  setSetting: {
    key: keyof CaptainSettingsView;
    value: boolean | number;
  };
  settingHistory: {
    key: keyof CaptainSettingsView;
    limit?: number;
  };
  rollbackSetting: {
    key: keyof CaptainSettingsView;
    version: number;
  };
  /** @deprecated See `CAPTAIN_ACTIONS`: kept only so older clients do not error. */
  markNotificationRead: { notificationId: string };
}

export interface CaptainResults {
  ensure: { identity: CaptainIdentityView; created: boolean };
  direct: { identity: CaptainIdentityView; conversationId: string };
  setModel: {
    identity: CaptainIdentityView;
    /** The level cleared because the new model does not take it. */
    thinkingCleared?: ThinkingLevel;
  };
  setAvatar: { identity: CaptainIdentityView };
  assign: {
    assignment: CaptainAssignmentView;
    messageId: string;
    replyIds: string[];
  };
  decideOperation: { operation: CaptainOperationView };
  setMemoryPaused: { pause: CaptainMemoryPauseView };
  promptHistory: { versions: CaptainPromptVersionView[] };
  setPrompt: { version: CaptainPromptVersionView };
  rollbackPrompt: { version: CaptainPromptVersionView };
  setSetting: { setting: CaptainSettingView };
  settingHistory: { versions: CaptainSettingView[] };
  rollbackSetting: { setting: CaptainSettingView };
  markNotificationRead: { notificationId: string };
}

export type CaptainCall = {
  [A in CaptainAction]: Omit<CallFrame, "target" | "action" | "args"> & {
    target: "captain";
    action: A;
    args: CaptainArgs[A];
  };
}[CaptainAction];

export interface CaptainTaskControl {
  task: BoardTaskDetail;
  action: "continue" | "pause" | "interrupt" | "cancel" | "rerun" | "delete";
  status?: BoardTaskStatus;
}

/** Metadata carried by a group agent's outbound `coordinate_group` message row. */
export interface GroupCoordinationOutboundData {
  requestId: string;
  mode: CoordinationMode;
  toConversationId?: string | null;
  toConversationName?: string | null;
  toAgentId?: string | null;
  toAgentName?: string | null;
  targetHint?: string | null;
  hopDepth?: number;
}

/** Read outbound `coordinate_group` label metadata from a group message row. */
export function groupCoordinationOutboundOf(
  message: Pick<MessageView, "author" | "kind" | "data">,
): GroupCoordinationOutboundData | undefined {
  if (message.author !== "agent" || message.kind !== "message")
    return undefined;
  const raw = message.data?.groupCoordinationOutbound;
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.requestId !== "string" || record.requestId === "")
    return undefined;
  const mode: CoordinationMode =
    record.mode === "captain" ? "captain" : "steward";
  return {
    requestId: record.requestId,
    mode,
    ...(typeof record.toConversationId === "string" &&
    record.toConversationId !== ""
      ? { toConversationId: record.toConversationId }
      : {}),
    ...(typeof record.toConversationName === "string" &&
    record.toConversationName !== ""
      ? { toConversationName: record.toConversationName }
      : {}),
    ...(typeof record.toAgentId === "string" && record.toAgentId !== ""
      ? { toAgentId: record.toAgentId }
      : {}),
    ...(typeof record.toAgentName === "string" && record.toAgentName !== ""
      ? { toAgentName: record.toAgentName }
      : {}),
    ...(typeof record.targetHint === "string"
      ? { targetHint: record.targetHint }
      : {}),
    ...(typeof record.hopDepth === "number"
      ? { hopDepth: record.hopDepth }
      : {}),
  };
}

/** Metadata carried by Captain's `resolve_group_request` reply row in the requesting group. */
export interface CaptainRequestResolutionData {
  requestId: string;
  status: "resolved" | "declined";
  toAgentId: string;
  toAgentName?: string;
}

/** Read Captain request-resolution label metadata from a group message row. */
export function captainRequestResolutionOf(
  message: Pick<MessageView, "author" | "kind" | "data">,
): CaptainRequestResolutionData | undefined {
  if (message.author !== "captain" || message.kind !== "message")
    return undefined;
  const raw = message.data?.captainRequestResolution;
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.requestId !== "string" ||
    record.requestId === "" ||
    typeof record.toAgentId !== "string" ||
    record.toAgentId === ""
  )
    return undefined;
  const status = record.status === "declined" ? "declined" : "resolved";
  return {
    requestId: record.requestId,
    status,
    toAgentId: record.toAgentId,
    ...(typeof record.toAgentName === "string" && record.toAgentName !== ""
      ? { toAgentName: record.toAgentName }
      : {}),
  };
}

/** Metadata carried by inbound `coordinate_group` wake rows (in target group or Captain's singleton chat). */
export interface GroupCoordinationInboundData {
  requestId: string;
  mode: CoordinationMode;
  fromConversationId: string;
  fromConversationName: string;
  fromAgentId: string;
  fromAgentName: string;
  toConversationId?: string | null;
  toAgentId?: string | null;
  hopDepth: number;
  requestText: string;
  targetHint?: string | null;
  contextText?: string | null;
}

/** Read inbound cross-group coordination metadata from a `system` message row. */
export function groupCoordinationInboundOf(
  message: Pick<MessageView, "author" | "kind" | "data">,
): GroupCoordinationInboundData | undefined {
  if (message.author !== "system" || message.kind !== "message")
    return undefined;
  const raw = message.data?.groupCoordinationInbound;
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.requestId !== "string" ||
    record.requestId === "" ||
    typeof record.fromConversationId !== "string" ||
    typeof record.fromConversationName !== "string" ||
    typeof record.fromAgentId !== "string" ||
    typeof record.fromAgentName !== "string" ||
    typeof record.requestText !== "string"
  )
    return undefined;
  const mode: CoordinationMode =
    record.mode === "captain" ? "captain" : "steward";
  return {
    requestId: record.requestId,
    mode,
    fromConversationId: record.fromConversationId,
    fromConversationName: record.fromConversationName,
    fromAgentId: record.fromAgentId,
    fromAgentName: record.fromAgentName,
    ...(typeof record.toConversationId === "string" &&
    record.toConversationId !== ""
      ? { toConversationId: record.toConversationId }
      : {}),
    ...(typeof record.toAgentId === "string" && record.toAgentId !== ""
      ? { toAgentId: record.toAgentId }
      : {}),
    hopDepth: typeof record.hopDepth === "number" ? record.hopDepth : 1,
    requestText: record.requestText,
    ...(typeof record.targetHint === "string" && record.targetHint !== ""
      ? { targetHint: record.targetHint }
      : {}),
    ...(typeof record.contextText === "string" && record.contextText !== ""
      ? { contextText: record.contextText }
      : {}),
  };
}

/** Whether a row is an inbound cross-group `coordinate_group` wake row. */
export function isGroupCoordinationInbound(
  message: Pick<MessageView, "author" | "kind" | "data">,
): boolean {
  return groupCoordinationInboundOf(message) !== undefined;
}

/** Metadata carried by a steward-mode `coordinate_group({ replyTo })` resolution row posted into the requesting group. */
export interface GroupCoordinationResolutionData {
  requestId: string;
  mode: "steward";
  status: "resolved" | "declined";
  fromConversationId: string;
  fromConversationName: string;
  fromAgentId: string;
  fromAgentName: string;
  toAgentId: string;
  toAgentName?: string;
}

/** Read steward-mode resolution label metadata from a `system` message row. */
export function groupCoordinationResolutionOf(
  message: Pick<MessageView, "author" | "kind" | "data">,
): GroupCoordinationResolutionData | undefined {
  if (message.author !== "system" || message.kind !== "message")
    return undefined;
  const raw = message.data?.groupCoordinationResolution;
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.requestId !== "string" ||
    record.requestId === "" ||
    typeof record.fromConversationId !== "string" ||
    typeof record.fromConversationName !== "string" ||
    typeof record.fromAgentId !== "string" ||
    typeof record.fromAgentName !== "string" ||
    typeof record.toAgentId !== "string" ||
    record.toAgentId === ""
  )
    return undefined;
  return {
    requestId: record.requestId,
    mode: "steward",
    status: record.status === "declined" ? "declined" : "resolved",
    fromConversationId: record.fromConversationId,
    fromConversationName: record.fromConversationName,
    fromAgentId: record.fromAgentId,
    fromAgentName: record.fromAgentName,
    toAgentId: record.toAgentId,
    ...(typeof record.toAgentName === "string" && record.toAgentName !== ""
      ? { toAgentName: record.toAgentName }
      : {}),
  };
}

/** Whether a row is a steward-mode cross-group coordination resolution row. */
export function isGroupCoordinationResolution(
  message: Pick<MessageView, "author" | "kind" | "data">,
): boolean {
  return groupCoordinationResolutionOf(message) !== undefined;
}

/** Whether a row is an internal non-blocking external-watch wake trigger; clients skip it. */
export function isWatchWake(
  message: Pick<MessageView, "author" | "kind" | "data">,
): boolean {
  return (
    message.author === "system" &&
    message.kind === "message" &&
    message.data?.event === "watch_wake"
  );
}

/** Whether a row is an internal supervised-worker callback wake trigger; clients skip it. */
export function isWorkerCallback(
  message: Pick<MessageView, "author" | "kind" | "data">,
): boolean {
  return (
    message.author === "system" &&
    message.kind === "message" &&
    message.data?.event === "worker_callback"
  );
}

/**
 * Whether a held message is a notice the host queued for an agent rather than one somebody wrote:
 * a proposal's outcome, a review prompt, a cross-group `coordinate_group` wake/resolution, an
 * internal watch wake, or an internal supervised-worker callback. It is context for the agent's
 * next turn, so the queue above the composer leaves it out; a channel's message is `system` too
 * but comes from a person, so it stays.
 */
export function isAgentNotice(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  return (
    isCaptainOutcome(message) ||
    isCaptainReview(message) ||
    isGroupCoordinationInbound(message) ||
    isGroupCoordinationResolution(message) ||
    isWatchWake(message) ||
    isWorkerCallback(message)
  );
}

/**
 * Whether the queue above the composer leaves a held message out: a notice for an agent (see
 * `isAgentNotice`), or a message Captain wrote (an assignment, a follow-up or a task card it sends
 * into a group while the agent is busy). Captain's messages still go to the agent and show in the
 * transcript once a lane takes them; only the queue is the user's own, so it lists what the user,
 * a channel or another agent is waiting to say.
 */
export function isHiddenFromQueue(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  return message.author === "captain" || isAgentNotice(message);
}
