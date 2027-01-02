import type {
  AgentMessage,
  AgentView,
  CaptainOutcomeData,
  ConversationKind,
  LogBlock,
  MemberView,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import type { Translate } from "../../../i18n/messages";
import type { ToolItem, TranscriptItem } from "../contract";
import {
  captainProposalOf,
  isCaptainOutcome,
  isCaptainReview,
  isWatchWake,
  isWorkerCallback,
  logBlocks,
  runFromOf,
  runStart,
  savedSteps,
  streamDrawn,
  systemNoticeOf,
} from "@eta/client-contracts";
import { translatorFor } from "../../../i18n/messages";
import { APPROVAL_PREFIX } from "../../kit/approval";
import { feedMessages } from "../feed/messages";
import { answerRecord } from "./answers";
import { attachmentsOf } from "./attachments";
import { pasteBlocksOf } from "./paste-blocks";
import { createMemory } from "./remember";
import { retryTarget } from "./retry";
import { foldSteps } from "./steps";
import { RUNNING_STATUSES } from "./timeline";
import { isExchange, namesById } from "./tool-words";
import { voiceOf } from "./voices";

/** What the TUI holds of one member session's run in flight. */
export interface SessionLive {
  /** The view's `transcript.messages`; undefined until the view arrives. */
  rows: readonly ViewMessageRow[] | undefined;
  /** The view's `core.streaming`. */
  coreStreaming: AgentMessage | undefined;
  /** The message being streamed, as the latest `message:update` event carried it. */
  streamed: AgentMessage | undefined;
  /** What each running tool call has printed so far, by call id (`tool:update`). */
  progress: ReadonlyMap<string, string>;
  /** The text of the question the session is waiting on the user for (`ask.pending`). */
  question: string | undefined;
  questionId?: string | undefined;
  /**
   * The host answered `target:missing`, or `sessions.resync` failed and no sections came since;
   * a running reply says so instead of "Replying…".
   */
  unreadable: boolean;
}

export interface ItemsInput {
  /** The rows to draw, oldest first; held messages already left out. */
  rows: readonly MessageView[];
  members: readonly MemberView[];
  agents: readonly Pick<AgentView, "id" | "name">[];
  /** `info.kind`; undefined until the conversation's facts arrive. */
  kind: ConversationKind | undefined;
  /** By session id. */
  sessions: ReadonlyMap<string, SessionLive>;
  locale: Locale;
  /** The key that opens review mode, named for the user; the waiting line ends with it when set. */
  reviewKey?: string | undefined;
  /**
   * Folds each reply's steps under one `steps` item, unfolded when this says so of that item's
   * key. Without it every reply shows all of its items.
   */
  stepsOpen?: ((key: string) => boolean) | undefined;
  widths?: { framed: number; bare: number } | undefined;
}

type Texts = Translate<keyof (typeof feedMessages)["en"]>;

const MARK_COLUMNS = 2;

interface Context {
  input: ItemsInput;
  t: Texts;
  decisions: Decisions;
  retryId: string | undefined;
}

interface RowsFacts {
  decisions: Decisions;
  retryId: string | undefined;
  rows: readonly MessageView[];
  additions: ReadonlyMap<string, readonly MessageView[]>;
}

const factsOfRows = createMemory<readonly MessageView[], RowsFacts>();
const itemsOfRow = createMemory<MessageView, readonly TranscriptItem[]>();

interface Decisions {
  drafts: ReadonlyMap<string, "confirmed" | "confirmedTimeout">;
  proposals: ReadonlyMap<string, string>;
}

const PROPOSAL_TEXT = {
  create_group: "proposedGroup",
  create_agent: "proposedAgent",
  create_routine: "proposedRoutine",
} as const;

const PROPOSAL_STATE = {
  applied: "stateConfirmed",
  approved: "stateConfirmed",
  rejected: "stateDiscarded",
  failed: "stateFailed",
} as const;

function decisionsIn(rows: readonly MessageView[]): Decisions {
  const drafts = new Map<string, "confirmed" | "confirmedTimeout">();
  const proposals = new Map<string, string>();
  for (const row of rows) {
    const { event, draftId, outcome, decidedBy, captainOutcome } = row.data;
    if (
      (event === "task_draft_decided" || event === "routine_draft_decided") &&
      typeof draftId === "string" &&
      outcome === "created"
    )
      drafts.set(
        draftId,
        decidedBy === "timeout" ? "confirmedTimeout" : "confirmed",
      );
    const ended = captainOutcome as CaptainOutcomeData | null | undefined;
    if (ended) proposals.set(ended.operationId, ended.status);
  }
  return { drafts, proposals };
}

/** What an agent is called; one the list does not have is the start of its id. */
function agentName(
  agents: ItemsInput["agents"],
  agentId: string | null | undefined,
): string {
  return (
    agents.find((agent) => agent.id === agentId)?.name ??
    (agentId ?? "").slice(0, 6)
  );
}

/**
 * The row an item comes from: every item's key is its row's id alone, or the row's id, a colon and
 * what the item is in the row.
 */
export function rowOfKey(key: string): string {
  const colon = key.indexOf(":");
  return colon < 0 ? key : key.slice(0, colon);
}

/** The transcript, one item per thing drawn, oldest first. */
export function transcriptItems(input: ItemsInput): TranscriptItem[] {
  const { decisions, retryId, rows, additions } = factsOfRows(
    input.rows,
    [],
    () => ({
      decisions: decisionsIn(input.rows),
      retryId: retryTarget(input.rows)?.id,
      ...indexInserts(input.rows),
    }),
  );
  const context: Context = {
    input,
    t: translatorFor(feedMessages, input.locale),
    decisions,
    retryId,
  };
  const everyRow = [
    input.locale,
    input.kind,
    input.members.map((member) => member.agentId).join(),
    input.agents,
    input.reviewKey,
    input.widths?.framed,
    input.widths?.bare,
  ];
  const items: TranscriptItem[] = [];
  for (const row of rows) {
    const added = additions.get(row.id) ?? [];
    const made = () => [
      ...rowItems(context, row),
      ...added.flatMap((addition) => insertedItems(context, addition)),
    ];
    const own = RUNNING_STATUSES.has(row.status)
      ? made()
      : itemsOfRow(
          row,
          [...everyRow, ...rowInputs(context, row), ...added],
          made,
        );
    for (const item of own) items.push(item);
  }
  return items;
}

function rowInputs(context: Context, row: MessageView): unknown[] {
  const operationId = captainProposalOf(row)?.operationId;
  const calls = Array.isArray(row.data.activity) ? row.data.activity.length : 0;
  const keys = Array.from({ length: Math.max(1, calls) }, (_, at) =>
    at === 0 ? `${row.id}:steps` : `${row.id}:steps:${at}`,
  );
  return [
    ...keys.map((key) => context.input.stepsOpen?.(key)),
    context.decisions.drafts.get(row.id),
    operationId === undefined
      ? undefined
      : context.decisions.proposals.get(operationId),
    row.id === context.retryId,
  ];
}

function isAnchorRow(row: MessageView): boolean {
  if (
    row.data.event === "task_draft_decided" ||
    row.data.event === "routine_draft_decided" ||
    isCaptainOutcome(row) ||
    isWatchWake(row) ||
    isWorkerCallback(row)
  )
    return false;
  return (
    row.author === "user" ||
    isCaptainReview(row) ||
    captainProposalOf(row) !== undefined ||
    (row.author === "agent" && row.kind === "message")
  );
}

/**
 * A user message put into another row's turns (`data.into`) is drawn in that anchor row, under it,
 * not where it was written — as the client draws it. One whose anchor is not among the rows is
 * drawn where it is.
 */
function indexInserts(all: readonly MessageView[]): {
  rows: MessageView[];
  additions: Map<string, MessageView[]>;
} {
  const byId = new Map(all.map((row) => [row.id, row]));
  const anchors = new Set(all.filter(isAnchorRow).map((row) => row.id));
  const resolveFoldTarget = (row: MessageView): string | undefined => {
    if (row.author !== "user" || typeof row.data.into !== "string")
      return undefined;
    let curId = row.data.into;
    if (curId === row.id || !anchors.has(curId)) return undefined;
    const seen = new Set<string>([row.id]);
    for (let hops = 0; hops < 4; hops++) {
      if (seen.has(curId)) break;
      seen.add(curId);
      const cur = byId.get(curId);
      if (
        cur !== undefined &&
        cur.author === "user" &&
        typeof cur.data.into === "string" &&
        cur.data.into !== cur.id &&
        anchors.has(cur.data.into)
      ) {
        curId = cur.data.into;
        continue;
      }
      break;
    }
    return curId !== row.id && anchors.has(curId) ? curId : undefined;
  };
  const additions = new Map<string, MessageView[]>();
  const rows = all.filter((row) => {
    const target = resolveFoldTarget(row);
    if (target === undefined) return true;
    const list = additions.get(target) ?? [];
    list.push(row);
    additions.set(target, list);
    return false;
  });
  return { rows, additions };
}

/** `Inserted · 14:02`, then the words, as the client's insert block. */
function insertedItems(context: Context, row: MessageView): TranscriptItem[] {
  const at = new Date(row.createdAt);
  const two = (n: number) => String(n).padStart(2, "0");
  return [
    notice(
      `${row.id}:inserted`,
      context.t("inserted", {
        clock: `${two(at.getHours())}:${two(at.getMinutes())}`,
      }),
    ),
    userItem(row),
  ];
}

function isLegacyCaptainDispatch(row: MessageView): boolean {
  return (
    row.kind === "message" &&
    row.author === "captain" &&
    typeof row.data.taskId === "string"
  );
}

function isHidden(row: MessageView): boolean {
  return (
    isCaptainOutcome(row) ||
    isWatchWake(row) ||
    isWorkerCallback(row) ||
    isCaptainReview(row) ||
    row.data.event === "task_draft_decided" ||
    row.data.event === "routine_draft_decided"
  );
}

function inState(
  context: Context,
  line: string,
  state: keyof (typeof feedMessages)["en"],
): string {
  return context.t("decisionState", { line, state: context.t(state) });
}

function waiting(context: Context, line: string): string {
  const key = context.input.reviewKey;
  return context.t("decisionState", {
    line,
    state:
      key === undefined
        ? context.t("stateWaiting")
        : context.t("stateWaitingKey", { key }),
  });
}

function cardText(context: Context, row: MessageView, line: string): string {
  const decided = context.decisions.drafts.get(row.id);
  return decided === undefined
    ? line
    : inState(
        context,
        line,
        decided === "confirmed" ? "stateConfirmed" : "stateConfirmedTimeout",
      );
}

function proposalText(context: Context, row: MessageView): string | undefined {
  const proposal = captainProposalOf<{ name?: unknown }>(row);
  if (proposal === undefined) return undefined;
  const kind = proposal.kind as keyof typeof PROPOSAL_TEXT;
  const name = proposal.proposal.name;
  if (!(kind in PROPOSAL_TEXT) || typeof name !== "string") return undefined;
  const line = context.t(PROPOSAL_TEXT[kind], { name });
  const status = context.decisions.proposals.get(proposal.operationId);
  return status !== undefined && status in PROPOSAL_STATE
    ? inState(
        context,
        line,
        PROPOSAL_STATE[status as keyof typeof PROPOSAL_STATE],
      )
    : waiting(context, line);
}

function rowItems(context: Context, row: MessageView): TranscriptItem[] {
  if (isHidden(row)) return [];
  switch (row.kind) {
    case "system":
      return [
        notice(row.id, proposalText(context, row) ?? systemText(context, row)),
      ];
    case "task_draft":
      return [notice(row.id, taskDraftText(context, row))];
    case "task_card":
      return [
        notice(row.id, cardText(context, row, taskCardText(context, row))),
      ];
    case "routine_draft":
      return [notice(row.id, routineDraftText(context, row))];
    case "routine_card":
      return [
        notice(row.id, cardText(context, row, routineCardText(context, row))),
      ];
    case "message":
    case "mention":
      if (row.author === "user") return userItems(context, row);
      if (row.author === "agent") return replyItems(context, row);
      if (isLegacyCaptainDispatch(row))
        return [notice(row.id, taskCardText(context, row))];
      return otherItems(context, row);
  }
}

function otherItems(context: Context, row: MessageView): TranscriptItem[] {
  if (
    row.author === "captain" &&
    (row.status !== "done" || savedSteps(row).length > 0)
  )
    return replyItems(context, row);
  const voice = voiceOf(row, context.input.agents, context.t);
  if (voice !== undefined) return [voice];
  return row.text === "" ? [] : [notice(row.id, row.text)];
}

function notice(
  key: string,
  text: string,
  tone: "muted" | "warning" = "muted",
): TranscriptItem {
  return { kind: "notice", key, tone, text };
}

function userItem(row: MessageView): TranscriptItem {
  return {
    kind: "user",
    key: row.id,
    text: row.text,
    pastes: pasteBlocksOf(row.data, row.text) ?? [],
    attachments: attachmentsOf(row.data),
    images: [],
  };
}

function userItems(context: Context, row: MessageView): TranscriptItem[] {
  // A steer written before steers were drawn in the message they joined: its own row, saying whose
  // turn it went into.
  const items: TranscriptItem[] = [userItem(row)];
  const joined = Array.isArray(row.data.joined)
    ? row.data.joined.filter((id): id is string => typeof id === "string")
    : [];
  if (joined.length > 0) {
    const { t, input } = context;
    const names = joined
      .map((id) => agentName(input.agents, id))
      .join(t("nameSeparator"));
    items.push(notice(`${row.id}:joined`, t("joined", { names })));
  }
  return items;
}

function replyItems(context: Context, row: MessageView): TranscriptItem[] {
  const { input } = context;
  // A row says whose turn it was where there is more than one voice in the room. A group of one is
  // that agent's own chat, and its name is the title there already.
  const author: TranscriptItem[] =
    input.kind === "group" && input.members.length > 1
      ? [
          {
            kind: "author",
            key: `${row.id}:author`,
            name: agentName(input.agents, row.agentId),
            agentId: row.agentId ?? "",
            members: input.members.map((member) => member.agentId),
          },
        ]
      : [];
  return [...author, ...foldedBody(context, row, author.length > 0)];
}

interface Body {
  items: TranscriptItem[];
  approval?: { tool: string; text: string } | undefined;
  silent?: string | undefined;
}

function foldedBody(
  context: Context,
  row: MessageView,
  framed: boolean,
): TranscriptItem[] {
  const { stepsOpen, widths } = context.input;
  const body = replyBody(context, row);
  const items = body.items.flatMap((item) => asSaid(context, item));
  if (stepsOpen === undefined) return items;
  const width =
    widths === undefined
      ? Number.POSITIVE_INFINITY
      : widths[framed ? "framed" : "bare"];
  return foldSteps(items, {
    key: `${row.id}:steps`,
    replying: RUNNING_STATUSES.has(row.status),
    open: stepsOpen,
    room: width - MARK_COLUMNS,
    approval: body.approval,
    silent: body.silent,
  });
}

const isShown = (item: TranscriptItem) =>
  item.kind !== "tool" || !isExchange(item.tool.name);

function asSaid(context: Context, item: TranscriptItem): TranscriptItem[] {
  if (item.kind !== "tool") return [item];
  if (isShown(item))
    return [
      namesById(item.tool.name)
        ? { ...item, agents: context.input.agents }
        : item,
    ];
  const record = answerRecord(item, context.t);
  return record === undefined ? [] : [record];
}

function replyBody(context: Context, row: MessageView): Body {
  const { t } = context;
  if (row.status === "queued")
    return { items: [notice(`${row.id}:queued`, t("queued"))] };
  if (!RUNNING_STATUSES.has(row.status))
    return { items: finishedItems(row, context.retryId) };
  const session = sessionOf(context.input, row);
  const all = session?.rows === undefined ? [] : liveItems(row, session);
  const live = all.filter(
    (item) => !("text" in item) || item.text.trim() !== "",
  );
  if (row.status !== "waiting_for_input") {
    const shown = live.some(
      (item) => isShown(item) || asSaid(context, item).length > 0,
    );
    return {
      items: shown
        ? live
        : [
            notice(
              `${row.id}:replying`,
              session?.unreadable === true ? t("unreadable") : t("replying"),
            ),
          ],
    };
  }
  return waitingBody(context, row, session, live);
}

function waitingBody(
  context: Context,
  row: MessageView,
  session: SessionLive | undefined,
  live: TranscriptItem[],
): Body {
  const { t, input } = context;
  const question = session?.question;
  const { reviewKey } = input;
  const tools = live.filter((item): item is ToolItem => item.kind === "tool");
  const approved = session?.questionId?.startsWith(APPROVAL_PREFIX)
    ? tools.find(
        (item) =>
          item.tool.id === session.questionId!.slice(APPROVAL_PREFIX.length),
      )
    : undefined;
  if (
    approved !== undefined &&
    question !== undefined &&
    input.stepsOpen !== undefined
  )
    return {
      items: live,
      approval: {
        tool: approved.key,
        text:
          reviewKey === undefined
            ? t("waiting", { question, hint: "" })
            : t("waitingKeyed", { key: reviewKey, question }),
      },
    };
  const last = tools.at(-1)?.tool;
  const asking = last !== undefined && isExchange(last.name);
  if (question === undefined && asking && last.status !== "running")
    return { items: live };
  const hint =
    reviewKey === undefined ? "" : t("reviewHint", { key: reviewKey });
  const waiting = notice(
    `${row.id}:waiting`,
    question === undefined
      ? t("waitingBare", { hint })
      : asking
        ? `${question}\n${t("waitingUnder", { hint })}`
        : t("waiting", { question, hint }),
    "warning",
  );
  const quoted =
    question === undefined ? undefined : JSON.stringify(question).slice(1, -1);
  const silent = tools.find(
    (item) =>
      quoted !== undefined &&
      (JSON.stringify(item.tool.input) ?? "").includes(quoted),
  );
  return { items: [...live, waiting], silent: silent?.key };
}

function sessionOf(
  input: Pick<ItemsInput, "members" | "sessions">,
  row: MessageView,
): SessionLive | undefined {
  const sessionId = input.members.find(
    (member) => member.agentId === row.agentId,
  )?.sessionId;
  return sessionId === null || sessionId === undefined
    ? undefined
    : input.sessions.get(sessionId);
}

export function liveStepsOf(
  input: Pick<ItemsInput, "members" | "sessions">,
  row: MessageView,
): TranscriptItem[] {
  const session = sessionOf(input, row);
  return session?.rows === undefined ? [] : liveItems(row, session);
}

function finishedItems(
  row: MessageView,
  retryId: string | undefined,
): TranscriptItem[] {
  // What it thought, said and did on the way, in the order the run showed it. Where it took a steer
  // is not drawn: the words are the user's row, drawn in the message whose turn they joined.
  const items = savedSteps(row)
    .filter((block) => block.type !== "steer")
    .map(
      (block): TranscriptItem =>
        block.type === "tool"
          ? {
              kind: "tool",
              key: `${row.id}:${block.id}`,
              tool: block,
              progress: undefined,
            }
          : {
              kind: block.type,
              key: `${row.id}:${block.id}`,
              text: block.text,
              streaming: false,
            },
    );
  if (row.text !== "" && row.status !== "failed")
    items.push({
      kind: "text",
      key: `${row.id}:text`,
      text: row.text,
      streaming: false,
    });
  const attachments = attachmentsOf(row.data);
  if (attachments.length > 0)
    items.push({ kind: "files", key: `${row.id}:files`, attachments });
  const offered = row.id === retryId ? { retry: true } : {};
  if (row.status === "stopped")
    items.push({
      kind: "outcome",
      key: `${row.id}:outcome`,
      outcome: "stopped",
      // Why it was stopped without its run, when it was (`stop_unanswered`, `link_lost`, …).
      code: typeof row.data.code === "string" ? row.data.code : undefined,
      text: typeof row.data.stopError === "string" ? row.data.stopError : "",
      ...offered,
    });
  else if (row.status === "failed")
    items.push({
      kind: "outcome",
      key: `${row.id}:outcome`,
      outcome: "failed",
      code: typeof row.data.code === "string" ? row.data.code : undefined,
      text: row.text,
      ...offered,
    });
  return items;
}

function liveItems(row: MessageView, session: SessionLive): TranscriptItem[] {
  const rows = session.rows ?? [];
  const runFrom = runFromOf(row.data);
  // A view whose newest row is not past `runFrom` has not caught up: its `core.streaming` is the
  // last run's. The events are always this run's.
  const behind = runFrom !== undefined && (rows.at(-1)?.seq ?? 0) <= runFrom;
  const streaming =
    session.streamed ?? (behind ? undefined : session.coreStreaming);
  const run = rows.slice(runStart(rows, runFrom));
  const blocks = logBlocks(run, streaming);
  const drawn = streamDrawn(run, streaming);
  let lastWritten = -1;
  blocks.forEach((block, index) => {
    if (block.type === "text" || block.type === "thinking") lastWritten = index;
  });
  return blocks.flatMap((block, index) =>
    liveItem(row, block, session, drawn && index === lastWritten),
  );
}

function liveItem(
  row: MessageView,
  block: LogBlock,
  session: SessionLive,
  streaming: boolean,
): TranscriptItem[] {
  const key = `${row.id}:${block.id}`;
  switch (block.type) {
    case "thinking":
    case "text":
      return [{ kind: block.type, key, text: block.text, streaming }];
    case "tool":
      return [
        {
          kind: "tool",
          key,
          tool: block,
          progress: session.progress.get(block.id),
        },
      ];
    case "error":
      return [
        {
          kind: "outcome",
          key,
          outcome: "run-error",
          code: undefined,
          text: block.text,
        },
      ];
    case "summary":
      return [{ kind: "summary", key, summary: block.kind, text: block.text }];
    case "user":
      // The run starts after the last user message, so none is in it.
      return [];
  }
}

function systemText(context: Context, row: MessageView): string {
  const { t, input } = context;
  const name = (id: string) => agentName(input.agents, id);
  const notice = systemNoticeOf(row);
  switch (notice.kind) {
    case "stewardChanged":
      return t("stewardChanged", {
        to: name(notice.to),
        from: name(notice.from),
      });
    case "stewardSet":
      return t("stewardSet", { to: name(notice.to) });
    case "stewardCleared":
      return t("stewardCleared", { from: name(notice.from) });
    case "stewardLeft":
      return t("stewardLeft", { from: name(notice.from) });
    case "wakeBudget":
      return t("wakeBudget", { budget: notice.budget });
    case "taskWakeBudget":
      return notice.taskNumber === null
        ? t("taskWakeBudgetBare", { budget: notice.budget })
        : t("taskWakeBudget", {
            number: notice.taskNumber,
            budget: notice.budget,
          });
    case "createdByCaptain":
      return t("createdByCaptain");
    case "routineReport":
      return notice.title === null
        ? t("routineReportUntitled", { name: notice.name })
        : t("routineReport", { name: notice.name, title: notice.title });
    case "text":
      return notice.text;
  }
}

function taskDraftText(context: Context, row: MessageView): string {
  const title = typeof row.data.title === "string" ? row.data.title : "";
  if (row.data.discarded === true)
    return row.data.autoHandled === "timeout"
      ? inState(
          context,
          context.t("taskDraft", { title }),
          "stateDiscardedTimeout",
        )
      : context.t("taskDraftDiscarded", { title });
  return waiting(
    context,
    context.t(
      row.data.status === "backlog" ? "taskDraftBacklog" : "taskDraft",
      { title },
    ),
  );
}

function routineName(context: Context, row: MessageView): string {
  const name = typeof row.data.name === "string" ? row.data.name : "";
  const schedule = row.data.scheduleText;
  return typeof schedule === "string" && schedule !== ""
    ? context.t("routineNamed", { name, schedule })
    : name;
}

function routineDraftText(context: Context, row: MessageView): string {
  const name = routineName(context, row);
  return row.data.discarded === true
    ? context.t("routineDraftDiscarded", { name })
    : waiting(context, context.t("routineDraft", { name }));
}

function routineCardText(context: Context, row: MessageView): string {
  const name = typeof row.data.name === "string" ? row.data.name : "";
  const state =
    row.data.deleted === true
      ? "routineCardDeleted"
      : row.data.enabled === false
        ? "routineCardPaused"
        : "routineCard";
  return context.t(state, { name });
}

const LEGACY_DISPATCH_TEXT = /^Dispatched task "(.+)" to .+\.$/;

function taskCardText(context: Context, row: MessageView): string {
  const card = liveTaskCardText(context, row);
  return row.data.deleted === true
    ? context.t("taskCardDeleted", { card })
    : card;
}

function liveTaskCardText(context: Context, row: MessageView): string {
  const number =
    typeof row.data.number === "number"
      ? row.data.number
      : typeof row.data.taskNumber === "number"
        ? row.data.taskNumber
        : "";
  let title =
    typeof row.data.title === "string" && row.data.title !== ""
      ? row.data.title
      : "";
  if (title === "" && isLegacyCaptainDispatch(row)) {
    const trimmed = row.text.trim();
    const matched = LEGACY_DISPATCH_TEXT.exec(trimmed);
    title = matched?.[1] ?? trimmed;
  }
  if (title === "" && number !== "")
    return context.t("taskCardBare", { number });
  return context.t("taskCard", { number, title });
}
