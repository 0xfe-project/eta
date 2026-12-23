import type {
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  MessageView,
  RoutineResults,
  RoutineSummary,
  RunView,
  TaskActivityView,
  TimelineSection,
} from "@eta/client-contracts";
import type { JSX, ViewRef } from "nsh";
import type { Layout } from "../../components";
import type { LoadState } from "../../services/load-status";
import type { PendingKind } from "./pending-row";
import { cleanup, effect, keymap, signal, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  Field,
  grow,
  Header,
  Icon,
  Label,
  row,
  sizes,
  SmoothScroll,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { EmptyState } from "../../components/empty-state";
import { sendShortcut } from "../../components/eta-editor";
import { ListSkeleton } from "../../components/loading-skeleton";
import { Markdown } from "../../components/text";
import { avatar, border, control, icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { follow, relativeTime, useHost } from "../../services/host";
import { openExternalLink } from "../../shared/browsers";
import {
  routineDraftData,
  routineDraftTitle,
  taskExecutorId,
  taskStatusLabel,
} from "../../shared/chat-helpers";
import {
  extractPullRequests,
  latestAttentionRun,
  proposalDisplayTitle,
} from "../../shared/inbox-items";
import { routineModeBadgeLabel } from "../../shared/routines/automations";
import { buildRoutineDraftDryRunSpine } from "../../shared/routines/spine";
import { buildTaskSharePayload } from "../../shared/share-format";
import { showShare, useShareAvailable } from "../../shared/system-share";
import { Chip } from "../../ui/chip";
import { RoutineEditor } from "../routines/editor";
import { PipelineSpine } from "../routines/pipeline-spine";
import { routineTime } from "../routines/schedule";
import { TaskActivity } from "../tasks/activity";
import { TaskReviewDialog } from "../tasks/review-dialog";
import { confirmMove } from "../tasks/run-confirm";
import { TaskGlyph } from "../tasks/status";
import {
  MetaLink,
  PendingKeyHint,
  pendingSheetBar,
  pendingSheetBody,
  Proposal,
  Question,
} from "./approvals";
import { ArtifactPreview } from "./artifacts/preview";
import { pendingKey, PendingRow, PendingSection } from "./pending-row";

/** The list column: as wide as a tablet's conversation list on a desktop, narrower on a tablet. */
const listWidth = { desktop: sizes.tabletList, tablet: 280 } as const;

/** The reply box over a task's action bar, and the widest it reads. */
const replyHeight = 72;
const replyMaxWidth = 672;
/** How many of a task's newest comments and artifacts its detail shows under the summary. */
const recentCount = 3;
/** The lines of a conversation message a question's context shows. */
const sourceLines = 4;

/** One thing that waits for the user, as the list column shows it. */
type Entry =
  | { kind: "question"; key: string; at: number; item: InteractionView }
  | { kind: "proposal"; key: string; at: number; op: CaptainOperationView }
  | { kind: "routine_draft"; key: string; at: number; message: MessageView }
  | { kind: "task"; key: string; at: number; task: BoardTaskView }
  | { kind: "routine"; key: string; at: number; routine: RoutineSummary };

const kinds: [PendingKind, Parameters<typeof uiText>[0]][] = [
  ["question", "pendingFilterQuestions"],
  ["proposal", "pendingFilterProposals"],
  ["task", "pendingFilterReviews"],
  ["routine", "pendingFilterReports"],
];

/**
 * The Pending page on a desktop and a tablet: what waits for the user listed by kind on the left,
 * the one selected on the right with its whole context and its actions. Handling it selects the
 * next; the arrows move the selection, number keys pick an option and mod+enter sends.
 */
export function PendingBoard(props: {
  layout: Layout;
  /** The item to select on arrival (`pendingKey`); the oldest otherwise. */
  focus?: string;
  questions: InteractionView[];
  proposals: CaptainOperationView[];
  routineDrafts?: MessageView[];
  reviews: BoardTaskView[];
  /** Absent where routines are not shown. */
  reports?: RoutineSummary[];
  load: LoadState;
  onTask?: (id: string) => void;
  onRoutines?: (id?: string, run?: string) => void;
  onConversation?: (id: string) => void;
  onMessage?: (conversationId: string, seq: number) => void;
}) {
  const host = useHost();
  const c = colors();
  const filter = signal<PendingKind | "all">("all");
  const chosen = signal(props.focus ?? "");
  /** A dialog over the page (sending a task back): the arrows leave the list alone meanwhile. */
  const dialog = signal(false);
  const oldestFirst = <T extends { at: number }>(items: T[]) =>
    [...items].sort((a, b) => a.at - b.at);
  const groups = (): Record<PendingKind, Entry[]> => ({
    question: oldestFirst(
      props.questions.map((item) => ({
        kind: "question" as const,
        key: pendingKey("question", item.id),
        at: item.createdAt,
        item,
      })),
    ),
    proposal: oldestFirst<Entry>([
      ...props.proposals.map((op) => ({
        kind: "proposal" as const,
        key: pendingKey("proposal", op.id),
        at: op.createdAt,
        op,
      })),
      ...(props.routineDrafts ?? []).map((message) => ({
        kind: "routine_draft" as const,
        key: `rd:${message.id}`,
        at: message.updatedAt || message.createdAt,
        message,
      })),
    ]),
    task: oldestFirst(
      props.reviews.map((task) => ({
        kind: "task" as const,
        key: pendingKey("task", task.id),
        at: task.updatedAt,
        task,
      })),
    ),
    routine: oldestFirst(
      (props.reports ?? []).map((routine) => ({
        kind: "routine" as const,
        key: pendingKey("routine", routine.id),
        at: latestAttentionRun(routine)?.startedAt ?? routine.updatedAt,
        routine,
      })),
    ),
  });
  const shownKinds = () =>
    kinds.filter(([kind]) => kind !== "routine" || props.reports);
  const all = () => {
    const by = groups();
    return shownKinds().flatMap(([kind]) => by[kind]);
  };
  /** The list in the order it is drawn, under the filter. */
  const shown = () =>
    filter() === "all" ? all() : groups()[filter() as PendingKind];
  const selected = () => shown().find((entry) => entry.key === chosen());
  // Where the selection was in the list: when its item is handled (here or anywhere else) and
  // leaves the list, the one that took its place is selected.
  let lastIndex = 0;
  effect(() => {
    const list = shown();
    const key = chosen();
    const index = list.findIndex((entry) => entry.key === key);
    if (index >= 0) {
      lastIndex = index;
      return;
    }
    if (!list.length) return;
    if (!key) {
      // On arrival, and after the filter changes: the oldest.
      const oldest = list.reduce((a, b) => (b.at < a.at ? b : a));
      chosen.set(oldest.key);
      return;
    }
    chosen.set(list[Math.min(lastIndex, list.length - 1)]!.key);
  });
  // Arriving again with another item to show (a link from a conversation): select it.
  effect(() => {
    const focus = props.focus;
    if (!focus) return;
    filter.set("all");
    chosen.set(focus);
  });
  function move(delta: 1 | -1) {
    if (dialog()) return;
    const list = shown();
    const index = list.findIndex((entry) => entry.key === chosen());
    const next = list[Math.max(0, Math.min(list.length - 1, index + delta))];
    if (next) chosen.set(next.key);
  }
  /** The selected item's "open": its conversation at the message, its task, its run. */
  let openSelected: (() => void) | undefined;
  keymap.bind(
    { up: () => move(-1), down: () => move(1) },
    { repeat: true, when: "notEditing" },
  );
  keymap.bind(
    "enter",
    () => {
      if (!dialog()) openSelected?.();
    },
    { when: "notEditing" },
  );
  const count = (kind: PendingKind) => groups()[kind].length;
  return (
    <View style={{ ...row, ...grow, alignItems: "stretch" }}>
      <View
        style={{
          width:
            props.layout === "tablet" ? listWidth.tablet : listWidth.desktop,
          flexShrink: 0,
          borderRightWidth: 1,
          borderColor: c().border,
        }}
      >
        <Header
          title={uiText("pending")}
          count={all().length}
          layout={props.layout}
          inset={space[16]}
        />
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[4],
            paddingVertical: space[8],
            paddingHorizontal: space[16],
            borderBottomWidth: 1,
            borderColor: c().border,
            flexShrink: 0,
          }}
        >
          <Chip
            label={uiText("pendingFilterLabel", {
              label: uiText("pendingFilterAll"),
              count: all().length,
            })}
            selected={filter() === "all"}
            onPress={() => {
              filter.set("all");
              chosen.set("");
            }}
          />
          <Each of={shownKinds()}>
            {(kind) => (
              <Chip
                label={uiText("pendingFilterLabel", {
                  label: uiText(kind()[1]),
                  count: count(kind()[0]),
                })}
                selected={filter() === kind()[0]}
                onPress={() => {
                  filter.set(kind()[0]);
                  chosen.set("");
                }}
              />
            )}
          </Each>
        </View>
        <SmoothScroll style={grow} scrollbar={false}>
          <Each of={shownKinds()}>
            {(kind) => (
              <If
                when={
                  (filter() === "all" || filter() === kind()[0]) &&
                  count(kind()[0])
                }
              >
                <PendingSection
                  label={uiText(kind()[1])}
                  count={count(kind()[0])}
                  gap
                />
                <Each of={groups()[kind()[0]]} key={(entry) => entry.key}>
                  {(entry, index) => (
                    <ListRow
                      entry={entry()}
                      first={index() === 0}
                      selected={entry().key === chosen()}
                      onPress={() => chosen.set(entry().key)}
                    />
                  )}
                </Each>
              </If>
            )}
          </Each>
          <If when={!shown().length && all().length}>
            <Label variant="small" tone="muted" style={{ padding: space[16] }}>
              {uiText("pendingNoneOfKind")}
            </Label>
          </If>
        </SmoothScroll>
      </View>
      <View style={{ ...grow, minWidth: 0, backgroundColor: c().canvas }}>
        <If
          when={selected()}
          else={
            <EmptyState
              size="page"
              status={all().length ? "empty" : props.load.shown()}
              loading={<ListSkeleton label={uiText("loadingPending")} />}
              error={{
                title: uiText("pendingDidNotLoad"),
                description: props.load.why(),
                retry: props.load.retry,
                retrying: props.load.retrying(),
              }}
              empty={
                all().length
                  ? { art: "done", title: uiText("pendingNoneOfKind") }
                  : {
                      art: "done",
                      title: uiText("pendingAllDone"),
                      description: uiText("pendingAllDoneDescription"),
                    }
              }
            />
          }
        >
          <Each of={[chosen()]} key={(key) => key}>
            {() => (
              <Detail
                entry={selected()!}
                layout={props.layout}
                onDialog={dialog.set}
                onTask={props.onTask}
                onRoutines={props.onRoutines}
                onConversation={props.onConversation}
                onMessage={props.onMessage}
              />
            )}
          </Each>
        </If>
      </View>
    </View>
  );

  function ListRow(line: {
    entry: Entry;
    first: boolean;
    selected: boolean;
    onPress: () => void;
  }) {
    const conversationName = (id: string | null | undefined) =>
      host.conversation(id)?.name;
    const source = (...parts: (string | null | undefined)[]) =>
      parts.filter(Boolean).join(" · ");
    const entry = line.entry;
    switch (entry.kind) {
      case "question":
        return (
          <PendingRow
            title={entry.item.prompt}
            detail={source(
              host.agent(entry.item.agentId)?.name ?? uiText("agent"),
              taskLabelOf(entry.item.taskId),
              conversationName(entry.item.conversationId),
            )}
            agent={entry.item.agentId}
            when={entry.at}
            first={line.first}
            selected={line.selected}
            chevron={false}
            onPress={line.onPress}
          />
        );
      case "proposal":
        return (
          <PendingRow
            title={proposalDisplayTitle(entry.op)}
            detail={source(
              host.captain()?.name ?? "Captain",
              conversationName(
                entry.op.payload.originConversationId as string | undefined,
              ),
            )}
            agent={host.captain()?.id ?? "Captain"}
            when={entry.at}
            first={line.first}
            selected={line.selected}
            chevron={false}
            onPress={line.onPress}
          />
        );
      case "routine_draft": {
        const data = routineDraftData(entry.message);
        return (
          <PendingRow
            title={routineDraftTitle(entry.message)}
            detail={source(
              routineModeBadgeLabel(data.modeBadge),
              data.scheduleText || data.triggerSummary || undefined,
              conversationName(entry.message.conversationId),
            )}
            routines
            when={entry.at}
            first={line.first}
            selected={line.selected}
            chevron={false}
            onPress={line.onPress}
          />
        );
      }
      case "task":
        return (
          <PendingRow
            title={`#${entry.task.number} ${entry.task.title}`}
            detail={source(
              executorName(entry.task),
              conversationName(entry.task.conversationId) ??
                (entry.task.status === "blocked"
                  ? uiText("prerequisiteCancelledShort")
                  : uiText("taskInReview")),
            )}
            task={entry.task.status}
            when={entry.at}
            first={line.first}
            selected={line.selected}
            chevron={false}
            onPress={line.onPress}
          />
        );
      case "routine":
        return (
          <PendingRow
            title={entry.routine.name}
            detail={
              entry.routine.unseenFailures
                ? uiText("failedWithCount", {
                    unseenFailures: entry.routine.unseenFailures,
                  })
                : uiText("newReport", {
                    unseenReports: entry.routine.unseenReports,
                  })
            }
            routines
            attention={entry.routine.unseenFailures > 0}
            when={entry.at}
            first={line.first}
            selected={line.selected}
            chevron={false}
            onPress={line.onPress}
          />
        );
    }
  }

  function taskLabelOf(taskId: string | undefined): string | undefined {
    if (!taskId) return undefined;
    const found =
      host.tasks().find((t) => t.id === taskId) ??
      host
        .list<BoardTaskView>("tasks", "archived")
        .find((t) => t.id === taskId);
    return found ? uiText("task", { number: found.number }) : undefined;
  }

  function executorName(task: BoardTaskView) {
    const id =
      task.assigneeAgentId ??
      (task.createdBy.kind === "agent" ? task.createdBy.agentId : null);
    return id ? host.agent(id)?.name : undefined;
  }

  /** The selected item: its header, its context and, at the foot, what can be done with it. */
  function Detail(detail: {
    entry: Entry;
    layout: Layout;
    onDialog: (open: boolean) => void;
    onTask?: (id: string) => void;
    onRoutines?: (id?: string, run?: string) => void;
    onConversation?: (id: string) => void;
    onMessage?: (conversationId: string, seq: number) => void;
  }) {
    const entry = detail.entry;
    switch (entry.kind) {
      case "question": {
        const source = useSourceMessage(
          entry.item.conversationId,
          entry.item.replyId,
        );
        const openConversation = openAt(
          entry.item.conversationId,
          source,
          detail.onConversation,
          detail.onMessage,
        );
        const openTask =
          entry.item.taskId && detail.onTask
            ? () => detail.onTask!(entry.item.taskId!)
            : undefined;
        return (
          <DetailFrame
            title={uiText("questionFromWithCount", {
              value1: host.agent(entry.item.agentId)?.name ?? uiText("agent"),
            })}
            leading={<AgentFace id={entry.item.agentId} size={avatar.md} />}
            layout={detail.layout}
            openLabel={
              openTask
                ? uiText("pendingOpenTask")
                : uiText("pendingOpenInConversation")
            }
            onOpen={openTask ?? openConversation}
          >
            <Question
              item={entry.item}
              sheet
              wide
              keys
              onConversation={openTask ? openConversation : undefined}
              source={<SourceContext message={source()} />}
            />
          </DetailFrame>
        );
      }
      case "proposal": {
        const conversationId = entry.op.payload.originConversationId as
          | string
          | undefined;
        const messageId = entry.op.payload.messageId as string | undefined;
        const source = useSourceMessage(conversationId, messageId ?? null);
        const open = openAt(
          conversationId,
          source,
          detail.onConversation,
          detail.onMessage,
        );
        return (
          <DetailFrame
            title={uiText("proposalFromCaptain")}
            leading={<CaptainFace size={avatar.md} />}
            layout={detail.layout}
            openLabel={uiText("pendingOpenInConversation")}
            onOpen={open}
          >
            <Proposal operation={entry.op} sheet wide keys />
          </DetailFrame>
        );
      }
      case "routine_draft": {
        const editing = signal(false);
        const busy = signal<"" | "confirm" | "discard">("");
        const data = () => routineDraftData(entry.message);
        const open = () =>
          detail.onMessage
            ? detail.onMessage(entry.message.conversationId, entry.message.seq)
            : detail.onConversation?.(entry.message.conversationId);
        const confirm = async () => {
          if (busy()) return;
          busy.set("confirm");
          try {
            await host.action(() =>
              host.call<RoutineResults["confirmDraft"]>(
                "routines",
                "confirmDraft",
                {
                  conversationId: entry.message.conversationId,
                  messageId: entry.message.id,
                },
              ),
            );
          } finally {
            busy.set("");
          }
        };
        const discard = async () => {
          if (busy()) return;
          busy.set("discard");
          try {
            await host.action(() =>
              host.call<RoutineResults["discardDraft"]>(
                "routines",
                "discardDraft",
                {
                  conversationId: entry.message.conversationId,
                  messageId: entry.message.id,
                },
              ),
            );
          } finally {
            busy.set("");
          }
        };
        return (
          <>
            <DetailFrame
              title={routineDraftTitle(entry.message)}
              leading={<Icon name="routines" size={icon.lg} />}
              layout={detail.layout}
              openLabel={uiText("pendingOpenInConversation")}
              onOpen={open}
              actions={
                <View
                  style={{ ...row, gap: space[8], justifyContent: "flex-end" }}
                >
                  <Button
                    label={uiText("edit")}
                    disabled={Boolean(busy())}
                    onPress={() => {
                      editing.set(true);
                      detail.onDialog(true);
                    }}
                  />
                  <Button
                    label={uiText("discard")}
                    disabled={Boolean(busy())}
                    busy={busy() === "discard"}
                    onPress={() => void discard()}
                  />
                  <Button
                    label={uiText("autoDraftConfirmSave")}
                    tone="primary"
                    disabled={Boolean(busy())}
                    busy={busy() === "confirm"}
                    onPress={() => void confirm()}
                  />
                </View>
              }
            >
              <View style={{ gap: space[12] }}>
                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <Label variant="caption" tone="ink">
                    {routineModeBadgeLabel(data().modeBadge)}
                  </Label>
                  <If when={data().scheduleText || data().triggerSummary}>
                    <Label variant="caption" tone="muted">
                      {data().scheduleText || data().triggerSummary || ""}
                    </Label>
                  </If>
                </View>
                <If when={data().brief?.trim()}>
                  {(briefText) => <Markdown value={briefText()} />}
                </If>
                <If when={(data().dryRunSteps?.length ?? 0) > 0}>
                  <PipelineSpine
                    testID="legacy-pending-routine-draft-spine"
                    idPrefix={`legacy-pending-rd-${entry.message.id}`}
                    phone={detail.layout === "phone"}
                    spine={buildRoutineDraftDryRunSpine(data())}
                  />
                </If>
              </View>
            </DetailFrame>
            <If when={editing()}>
              <RoutineEditor
                phone={detail.layout === "phone"}
                draftConfirm={{
                  conversationId: entry.message.conversationId,
                  messageId: entry.message.id,
                  draft: data(),
                }}
                onClose={() => {
                  editing.set(false);
                  detail.onDialog(false);
                }}
                onSave={() => {
                  editing.set(false);
                  detail.onDialog(false);
                }}
              />
            </If>
          </>
        );
      }
      case "task":
        return (
          <TaskDetail
            task={entry.task}
            layout={detail.layout}
            onDialog={detail.onDialog}
            onTask={detail.onTask}
            onConversation={
              entry.task.conversationId && detail.onConversation
                ? () => detail.onConversation!(entry.task.conversationId!)
                : undefined
            }
          />
        );
      case "routine":
        return (
          <RoutineDetail
            routine={entry.routine}
            layout={detail.layout}
            onRoutines={detail.onRoutines}
          />
        );
    }
  }

  /**
   * The conversation row a question or proposal came from, while the conversation's newest rows
   * have it (a question waits on the reply that asked it, so it is nearly always there).
   */
  function useSourceMessage(
    conversationId: string | null | undefined,
    messageId: string | null,
  ) {
    const target = conversationId
      ? `conversations.${conversationId}`
      : undefined;
    follow(() => target);
    return () =>
      target && messageId
        ? host
            .section<TimelineSection>(target, "timeline")
            ?.messages.find((message) => message.id === messageId)
        : undefined;
  }

  /** Opens the conversation at the source row when it is known, else the conversation. */
  function openAt(
    conversationId: string | null | undefined,
    source: () => MessageView | undefined,
    onConversation?: (id: string) => void,
    onMessage?: (conversationId: string, seq: number) => void,
  ) {
    if (!conversationId) return undefined;
    return () => {
      const message = source();
      if (message && onMessage) onMessage(conversationId, message.seq);
      else onConversation?.(conversationId);
    };
  }

  /** What led to a question: the message that woke the agent, and what the agent said before asking. */
  function SourceContext(view: { message: MessageView | undefined }) {
    const timeline = () =>
      view.message
        ? host.section<TimelineSection>(
            `conversations.${view.message.conversationId}`,
            "timeline",
          )
        : undefined;
    const woke = () =>
      timeline()?.messages.find(
        (message) => message.id === view.message?.replyToId,
      );
    const lines = () =>
      [
        woke() && {
          who: authorName(woke()!),
          text: woke()!.text,
        },
        view.message?.text.trim() && {
          who: authorName(view.message!),
          text: view.message!.text,
        },
      ].filter(Boolean) as { who: string; text: string }[];
    return (
      <If when={lines().length}>
        <View
          style={{
            gap: space[8],
            paddingLeft: space[12],
            borderLeftWidth: border.thick,
            borderColor: c().border,
          }}
        >
          <Label variant="caption" tone="muted">
            {uiText("pendingFromConversation")}
          </Label>
          <Each of={lines()}>
            {(line) => (
              <View style={{ gap: space[2] }}>
                <Label variant="caption" tone="mutedInk">
                  {line().who}
                </Label>
                <Label variant="small" lines={sourceLines}>
                  {line().text}
                </Label>
              </View>
            )}
          </Each>
        </View>
      </If>
    );
  }

  function authorName(message: MessageView) {
    if (message.author === "user") return uiText("taskMe");
    if (message.author === "captain") return host.captain()?.name ?? "Captain";
    return host.agent(message.agentId)?.name ?? uiText("agent");
  }

  function TaskDetail(view: {
    task: BoardTaskView;
    layout: Layout;
    onDialog: (open: boolean) => void;
    onTask?: (id: string) => void;
    onConversation?: () => void;
  }) {
    const task = view.task;
    const target = `tasks.${task.id}`;
    follow(() => target);
    follow(() => "artifacts");
    const full = () => host.section<BoardTaskDetail>(target, "task");
    const activity = () => host.list<TaskActivityView>(target, "activity");
    const review = signal<"done" | undefined>(undefined);
    const reply = signal("");
    const posting = signal(false);
    const blocked = task.status === "blocked";
    // A task the system stopped because a task it waits for was cancelled: decided on its page.
    const waitsOnCancelled = () =>
      blocked &&
      (task.dependsOn ?? []).some(
        (edge) => edge.status === "cancelled" || edge.state === "cancelled",
      );
    const executorId =
      task.assigneeAgentId ??
      (task.createdBy.kind === "agent" ? task.createdBy.agentId : null);
    const executor = executorName(task);
    const artifact = signal<{ view: ArtifactView; version?: number }>();
    const canShare = useShareAvailable();
    let shareTaskBtnRef: ViewRef | undefined;
    effect(() => view.onDialog(review() !== undefined || !!artifact()));
    cleanup(() => view.onDialog(false));
    const comments = () =>
      activity().filter((entry) => entry.kind === "comment");
    /**
     * What `finish_task` posted when it moved the task here: the executor's last comment before the
     * latest move to this status (its newest, when no such move is on the timeline).
     */
    const summary = () => {
      const entries = activity();
      const moved = entries.findLastIndex(
        (entry) => entry.kind === "status" && entry.data.to === task.status,
      );
      const mine = (entry: TaskActivityView) =>
        entry.kind === "comment" &&
        entry.actor.kind === "agent" &&
        (executorId === null || entry.actor.agentId === executorId);
      return (
        (moved >= 0 ? entries.slice(0, moved) : entries).findLast(mine) ??
        entries.findLast(mine)
      );
    };
    const recent = () =>
      activity()
        .filter(
          (entry) =>
            (entry.kind === "comment" || entry.kind === "artifact") &&
            entry.id !== summary()?.id,
        )
        .slice(-recentCount);
    const pulls = () =>
      extractPullRequests(
        [summary(), ...comments()].map((entry) => entry?.body),
      );
    const artifacts = () => {
      const list = host.section<ArtifactView[]>("artifacts", "list") ?? [];
      return (full()?.artifacts ?? []).flatMap((ref) => {
        const found = list.find((item) => item.id === ref.artifactId);
        return found ? [{ ref, view: found }] : [];
      });
    };
    function openTask() {
      view.onTask?.(task.id);
    }
    async function send() {
      const body = reply().trim();
      if (!body || posting()) return;
      posting.set(true);
      const done = await host.action(() =>
        host.call("tasks", "comment", {
          taskId: task.id,
          body,
          clientId: crypto.randomUUID(),
        }),
      );
      posting.set(false);
      if (done !== undefined) reply.set("");
    }
    async function accept() {
      if (posting()) return;
      posting.set(true);
      // Accepting stops what still runs: said first when anything does (#790).
      const choices = await confirmMove(host, task.id, "done");
      if (choices === undefined) {
        posting.set(false);
        return;
      }
      const done = await host.action(() =>
        host.call("tasks", "update", {
          taskId: task.id,
          status: "done",
          ...choices,
        }),
      );
      posting.set(false);
      if (done !== undefined) review.set(undefined);
    }
    // Typed words go to the executor; with none, an in-review task is accepted.
    keymap.bind(
      "mod+enter",
      () => {
        if (review() || artifact()) return;
        if (reply().trim()) void send();
        else if (!blocked) review.set("done");
      },
      { when: "always" },
    );
    return (
      <DetailFrame
        title={`#${task.number} ${task.title}`}
        leading={<TaskGlyph status={task.status} size={icon.md} />}
        layout={view.layout}
        headerActions={
          <If when={canShare()}>
            <Button
              label={uiText("share")}
              accessibilityLabel={uiText("shareTask")}
              icon="share"
              controlRef={(node) => {
                shareTaskBtnRef = node;
              }}
              onPress={() =>
                void showShare({
                  ...buildTaskSharePayload({
                    number: task.number,
                    title: task.title,
                    statusLabel: taskStatusLabel(task.status),
                    summary: summary()?.body,
                    description: full()?.description,
                    primaryPrUrl: pulls()[0]?.url,
                  }),
                  anchor: shareTaskBtnRef,
                }).catch(() => undefined)
              }
            />
          </If>
        }
        openLabel={uiText("pendingOpenTask")}
        onOpen={view.onTask ? openTask : undefined}
        foot={
          <If when={!waitsOnCancelled()}>
            <View
              style={{ paddingTop: space[12], paddingHorizontal: space[24] }}
            >
              <Field
                label={
                  blocked
                    ? uiText("pendingReplyTo", {
                        executor: executor ?? uiText("executor"),
                      })
                    : uiText("feedback")
                }
                placeholder={
                  blocked
                    ? uiText("pendingReplyPlaceholder", {
                        executor: executor ?? uiText("executor"),
                      })
                    : uiText("pendingSendBackPlaceholder", {
                        executor: executor ?? uiText("executor"),
                      })
                }
                multiline
                value={reply()}
                onChange={reply.set}
                style={{ height: replyHeight, maxWidth: replyMaxWidth }}
              />
            </View>
          </If>
        }
        actions={
          <>
            <PendingKeyHint
              text={uiText(
                waitsOnCancelled()
                  ? "pendingKeysBlocked"
                  : blocked
                    ? "pendingKeysReply"
                    : "pendingKeysTask",
                { send: sendShortcut },
              )}
            />
            <If when={waitsOnCancelled()}>
              <Button
                label={uiText("pendingDecideOnTask")}
                tone="primary"
                size={control.lg}
                onPress={openTask}
              />
            </If>
            <If when={blocked && !waitsOnCancelled()}>
              <Button
                label={uiText("pendingReply")}
                tone="primary"
                size={control.lg}
                shortcut={sendShortcut}
                disabled={!reply().trim()}
                busy={posting()}
                onPress={() => void send()}
              />
            </If>
            <If when={!blocked}>
              <Button
                label={uiText("sendBack")}
                size={control.lg}
                disabled={!reply().trim()}
                busy={posting() && !review()}
                onPress={() => void send()}
              />
              <Button
                label={uiText("acceptAsDone")}
                tone="primary"
                size={control.lg}
                shortcut={reply().trim() ? undefined : sendShortcut}
                onPress={() => review.set("done")}
              />
            </If>
          </>
        }
      >
        <Meta
          text={[
            executor,
            host.conversation(task.conversationId)?.name,
            relativeTime(task.updatedAt),
          ]}
          onConversation={view.onConversation}
        />
        <View style={{ ...row, gap: space[8] }}>
          <TaskGlyph status={task.status} size={icon.md} />
          <Label variant="small" tone={blocked ? "ink" : "warningInk"}>
            {waitsOnCancelled()
              ? uiText("pendingTaskBlocked")
              : blocked
                ? uiText("pendingTaskStuck", {
                    executor: executor ?? uiText("executor"),
                  })
                : uiText("pendingTaskWaiting", {
                    executor: executor ?? uiText("executor"),
                  })}
          </Label>
        </View>
        <If
          when={summary()}
          else={
            <If when={full()?.description}>
              {(text) => <Markdown value={text()} />}
            </If>
          }
        >
          {(entry) => (
            <View style={{ gap: space[8] }}>
              <Caption
                text={uiText("pendingSummaryFrom", {
                  executor: executor ?? uiText("executor"),
                  when: relativeTime(entry().createdAt),
                })}
              />
              <Markdown value={entry().body ?? ""} />
            </View>
          )}
        </If>
        <If when={pulls().length + artifacts().length}>
          <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
            <Each of={pulls()}>
              {(pull) => {
                let prShareRef: ViewRef | undefined;
                return (
                  <View style={{ ...row, gap: space[4] }}>
                    <Button
                      label={uiText("pendingPullRequest", {
                        number: pull().number,
                      })}
                      accessibilityLabel={pull().url}
                      icon="branch"
                      end="external"
                      tooltip={pull().url}
                      onPress={() =>
                        void host.action(() => openExternalLink(pull().url))
                      }
                    />
                    <If when={canShare()}>
                      <Button
                        label={uiText("sharePullRequest", {
                          ref: `#${pull().number}`,
                        })}
                        icon="share"
                        iconOnly
                        tooltip={uiText("sharePullRequest", {
                          ref: `#${pull().number}`,
                        })}
                        controlRef={(node) => {
                          prShareRef = node;
                        }}
                        onPress={() =>
                          void showShare({
                            title: uiText("pendingPullRequest", {
                              number: pull().number,
                            }),
                            url: pull().url,
                            anchor: prShareRef,
                          }).catch(() => undefined)
                        }
                      />
                    </If>
                  </View>
                );
              }}
            </Each>
            <Each of={artifacts()} key={(item) => item.ref.artifactId}>
              {(item) => (
                <Button
                  label={item().ref.title}
                  icon="artifact"
                  onPress={() =>
                    artifact.set({
                      view: item().view,
                      version: item().ref.version,
                    })
                  }
                />
              )}
            </Each>
          </View>
        </If>
        <If when={recent().length}>
          <View style={{ gap: space[8] }}>
            <Caption text={uiText("pendingRecentComments")} />
            <TaskActivity
              entries={recent()}
              runs={full()?.runs ?? []}
              executorAgentId={taskExecutorId(task)}
              onArtifact={(view, version) => artifact.set({ view, version })}
            />
          </View>
        </If>
        <If when={review()}>
          <TaskReviewDialog
            decision="done"
            task={full() ?? (task as BoardTaskDetail)}
            executor={executor}
            phone={false}
            feedback=""
            submitting={posting()}
            onFeedback={() => undefined}
            onClose={() => review.set(undefined)}
            onSubmit={() => void accept()}
          />
        </If>
        <If when={artifact()}>
          {(shown) => (
            <ArtifactPreview
              artifact={shown().view}
              initialVersion={shown().version}
              layout={view.layout}
              onClose={() => artifact.set(undefined)}
            />
          )}
        </If>
      </DetailFrame>
    );
  }

  function RoutineDetail(view: {
    routine: RoutineSummary;
    layout: Layout;
    onRoutines?: (id?: string, run?: string) => void;
  }) {
    const routine = view.routine;
    const target = `routines.${routine.id}`;
    follow(() => target);
    const latest = latestAttentionRun(routine);
    const run = () =>
      host.list<RunView>(target, "runs").find((item) => item.id === latest?.id);
    const recent = routine.runs
      .filter((item) => item.status === "sent" || item.status === "failed")
      .slice(0, 3);
    const seeing = signal(false);
    function openRun() {
      view.onRoutines?.(routine.id, latest?.id);
    }
    async function seen() {
      if (seeing()) return;
      seeing.set(true);
      await host.action(() =>
        host.call("routines", "seen", { routineId: routine.id }),
      );
      seeing.set(false);
    }
    keymap.bind("mod+enter", () => void seen());
    return (
      <DetailFrame
        title={routine.name}
        leading={<Icon name="routines" size={icon.lg} />}
        layout={view.layout}
        openLabel={uiText("pendingOpenRun")}
        onOpen={view.onRoutines ? openRun : undefined}
        actions={
          <>
            <PendingKeyHint
              text={uiText("pendingKeysRoutine", { send: sendShortcut })}
            />
            <Button
              label={uiText("pendingMarkSeen")}
              tone="primary"
              size={control.lg}
              shortcut={sendShortcut}
              busy={seeing()}
              onPress={() => void seen()}
            />
          </>
        }
      >
        <Meta
          text={[
            uiText("routines2"),
            latest ? routineTime(latest.startedAt) : undefined,
          ]}
        />
        <View style={{ ...row, gap: space[8] }}>
          <If when={latest?.status === "failed"}>
            <Icon name="warning" size={icon.md} tone="red" />
          </If>
          <Label
            variant="subtitle"
            tone={latest?.status === "failed" ? "red" : undefined}
          >
            {latest?.status === "failed"
              ? (latest.title ?? uiText("pendingRunFailed"))
              : (latest?.title ?? uiText("noReport"))}
          </Label>
        </View>
        <If when={run()?.report ?? run()?.error}>
          {(text) => <Markdown value={text()} />}
        </If>
        <If when={recent.length > 1}>
          <View style={{ gap: space[4] }}>
            <Label variant="caption" tone="muted">
              {uiText("pendingRoutineReports")}
            </Label>
            <Each of={recent} key={(item) => item.id}>
              {(item) => (
                <View
                  role="button"
                  accessibilityLabel={item().title ?? uiText("noReport")}
                  onPress={() => view.onRoutines?.(routine.id, item().id)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  style={{ ...row, gap: space[8], cursor: "pointer" }}
                >
                  <Label variant="caption" tone="muted">
                    {routineTime(item().startedAt)}
                  </Label>
                  <Label
                    variant="small"
                    tone={item().status === "failed" ? "red" : "ink"}
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {item().title ??
                      (item().status === "failed"
                        ? uiText("pendingRunFailed")
                        : uiText("noReport"))}
                  </Label>
                </View>
              )}
            </Each>
          </View>
        </If>
      </DetailFrame>
    );
  }

  /**
   * The detail column's header (with the item's "open" on its end), its body (or a sheet that draws
   * its own), what sits over the action bar, the bar. While it is shown, Enter opens.
   */
  function DetailFrame(frame: {
    title: string;
    leading: JSX.Element;
    layout: Layout;
    headerActions?: JSX.Element;
    openLabel: string;
    onOpen?: () => void;
    foot?: JSX.Element;
    actions?: JSX.Element;
    children: JSX.Element;
  }) {
    // The next item's frame can come in before this one goes: only clear the "open" that is ours.
    const mine = () => frame.onOpen?.();
    openSelected = mine;
    cleanup(() => {
      if (openSelected === mine) openSelected = undefined;
    });
    return (
      <View style={grow}>
        <Header
          title={frame.title}
          leading={frame.leading}
          layout={frame.layout}
        >
          {frame.headerActions}
          <If when={frame.onOpen}>
            <Button
              label={frame.openLabel}
              end="arrowRight"
              shortcut="⏎"
              onPress={() => frame.onOpen?.()}
            />
          </If>
        </Header>
        <If when={frame.actions} else={frame.children}>
          <SmoothScroll style={grow} scrollbar={false}>
            <View style={pendingSheetBody(true)}>{frame.children}</View>
          </SmoothScroll>
          <View
            style={{
              flexShrink: 0,
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            {frame.foot}
            <View
              style={{
                ...pendingSheetBar(true),
                borderTopWidth: 0,
                borderColor: c().border,
              }}
            >
              {frame.actions}
            </View>
          </View>
        </If>
      </View>
    );
  }

  function Meta(meta: {
    text: (string | undefined)[];
    onConversation?: () => void;
  }) {
    return (
      <View style={{ ...row, gap: space[8] }}>
        <Label variant="caption" tone="muted" lines={1}>
          {meta.text.filter(Boolean).join(" · ")}
        </Label>
        <If when={meta.onConversation}>
          <MetaLink
            label={uiText("openConversation")}
            onPress={() => meta.onConversation?.()}
          />
        </If>
      </View>
    );
  }
}
