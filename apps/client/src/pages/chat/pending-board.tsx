import type {
  BoardTaskDetail,
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  RoutineSummary,
  RunView,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { Layout } from "../../components";
import type { LoadState } from "../../services/load-status";
import type { PendingKind } from "./pending-row";
import { cleanup, effect, keymap, signal, View } from "nsh";
import {
  Button,
  colors,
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
import { avatar, control, icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { follow, relativeTime, useHost } from "../../services/host";
import { Chip } from "../../ui/chip";
import { routineTime } from "../routines/schedule";
import { TaskReviewDialog } from "../tasks/review-dialog";
import { TaskGlyph } from "../tasks/status";
import {
  MetaLink,
  PendingKeyHint,
  pendingSheetBar,
  pendingSheetBody,
  Proposal,
  Question,
} from "./approvals";
import { pendingKey, PendingRow, PendingSection } from "./pending-row";

/** The list column: as wide as a tablet's conversation list on a desktop, narrower on a tablet. */
const listWidth = { desktop: sizes.tabletList, tablet: 280 } as const;

/** One thing that waits for the user, as the list column shows it. */
type Entry =
  | { kind: "question"; key: string; at: number; item: InteractionView }
  | { kind: "proposal"; key: string; at: number; op: CaptainOperationView }
  | { kind: "task"; key: string; at: number; task: BoardTaskView }
  | { kind: "routine"; key: string; at: number; routine: RoutineSummary };

const kinds: [PendingKind, Parameters<typeof uiText>[0]][] = [
  ["question", "pendingFilterQuestions"],
  ["proposal", "pendingFilterProposals"],
  ["task", "pendingFilterReviews"],
  ["routine", "pendingFilterReports"],
];

/** The newest report or failure a routine has for the user. */
function latestRun(routine: RoutineSummary) {
  return routine.runs.find(
    (run) => run.status === "sent" || run.status === "failed",
  );
}

function proposalTitle(op: CaptainOperationView) {
  return String(
    op.payload.title ?? op.payload.name ?? op.kind.replaceAll("_", " "),
  );
}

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
  reviews: BoardTaskView[];
  /** Absent where routines are not shown. */
  reports?: RoutineSummary[];
  load: LoadState;
  onTask?: (id: string) => void;
  onRoutines?: (id?: string) => void;
  onConversation?: (id: string) => void;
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
    proposal: oldestFirst(
      props.proposals.map((op) => ({
        kind: "proposal" as const,
        key: pendingKey("proposal", op.id),
        at: op.createdAt,
        op,
      })),
    ),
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
        at: latestRun(routine)?.startedAt ?? routine.updatedAt,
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
  keymap.bind(
    { up: () => move(-1), down: () => move(1) },
    { repeat: true, when: "notEditing" },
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
            title={proposalTitle(entry.op)}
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
    onRoutines?: (id?: string) => void;
    onConversation?: (id: string) => void;
  }) {
    const entry = detail.entry;
    const open = (id: string | null | undefined) =>
      id && detail.onConversation
        ? () => detail.onConversation!(id)
        : undefined;
    switch (entry.kind) {
      case "question":
        return (
          <DetailFrame
            title={uiText("questionFromWithCount", {
              value1: host.agent(entry.item.agentId)?.name ?? uiText("agent"),
            })}
            leading={<AgentFace id={entry.item.agentId} size={avatar.md} />}
            layout={detail.layout}
          >
            <Question
              item={entry.item}
              sheet
              wide
              keys
              onConversation={open(entry.item.conversationId)}
            />
          </DetailFrame>
        );
      case "proposal":
        return (
          <DetailFrame
            title={uiText("proposalFromCaptain")}
            leading={<CaptainFace size={avatar.md} />}
            layout={detail.layout}
          >
            <Proposal
              operation={entry.op}
              sheet
              wide
              keys
              onConversation={open(
                entry.op.payload.originConversationId as string | undefined,
              )}
            />
          </DetailFrame>
        );
      case "task":
        return (
          <TaskDetail
            task={entry.task}
            layout={detail.layout}
            onDialog={detail.onDialog}
            onTask={detail.onTask}
            onConversation={open(entry.task.conversationId)}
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
    const full = () => host.section<BoardTaskDetail>(target, "task");
    const review = signal<"done" | "todo" | undefined>(undefined);
    const feedback = signal("");
    const submitting = signal(false);
    const blocked = task.status === "blocked";
    const executor = executorName(task);
    effect(() => view.onDialog(review() !== undefined));
    cleanup(() => view.onDialog(false));
    function openTask() {
      view.onTask?.(task.id);
    }
    async function submit(decision: "done" | "todo") {
      if (submitting()) return;
      submitting.set(true);
      const done = await host.action(() =>
        decision === "done"
          ? host.call("tasks", "update", { taskId: task.id, status: "done" })
          : host.call("tasks", "comment", {
              taskId: task.id,
              body: feedback().trim(),
              clientId: crypto.randomUUID(),
            }),
      );
      submitting.set(false);
      if (done !== undefined) {
        feedback.set("");
        review.set(undefined);
      }
    }
    keymap.bind("mod+enter", () => {
      if (review()) return;
      if (blocked) openTask();
      else review.set("done");
    });
    return (
      <DetailFrame
        title={`#${task.number} ${task.title}`}
        leading={<TaskGlyph status={task.status} size={icon.md} />}
        layout={view.layout}
        actions={
          <>
            <PendingKeyHint
              text={uiText(blocked ? "pendingKeysOpen" : "pendingKeysTask", {
                send: sendShortcut,
              })}
            />
            <Button
              label={uiText("pendingOpenTask")}
              tone={blocked ? "primary" : "plain"}
              size={control.lg}
              shortcut={blocked ? sendShortcut : undefined}
              onPress={openTask}
            />
            <If when={!blocked}>
              <Button
                label={uiText("sendBack")}
                size={control.lg}
                onPress={() => review.set("todo")}
              />
              <Button
                label={uiText("acceptAsDone")}
                tone="primary"
                size={control.lg}
                shortcut={sendShortcut}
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
            {blocked
              ? uiText("pendingTaskBlocked")
              : uiText("pendingTaskWaiting", {
                  executor: executor ?? uiText("executor"),
                })}
          </Label>
        </View>
        <If when={full()?.description}>
          {(text) => <Markdown value={text()} />}
        </If>
        <If when={review()}>
          {(decision) => (
            <TaskReviewDialog
              decision={decision()}
              task={full() ?? (task as BoardTaskDetail)}
              executor={executor}
              phone={false}
              feedback={feedback()}
              submitting={submitting()}
              onFeedback={feedback.set}
              onClose={() => review.set(undefined)}
              onSubmit={() => void submit(decision())}
            />
          )}
        </If>
      </DetailFrame>
    );
  }

  function RoutineDetail(view: {
    routine: RoutineSummary;
    layout: Layout;
    onRoutines?: (id?: string) => void;
  }) {
    const routine = view.routine;
    const target = `routines.${routine.id}`;
    follow(() => target);
    const latest = latestRun(routine);
    const run = () =>
      host.list<RunView>(target, "runs").find((item) => item.id === latest?.id);
    const recent = routine.runs
      .filter((item) => item.status === "sent" || item.status === "failed")
      .slice(0, 3);
    const seeing = signal(false);
    function openReport() {
      view.onRoutines?.(routine.id);
    }
    async function seen() {
      if (seeing()) return;
      seeing.set(true);
      await host.action(() =>
        host.call("routines", "seen", { routineId: routine.id }),
      );
      seeing.set(false);
    }
    keymap.bind("mod+enter", openReport);
    return (
      <DetailFrame
        title={routine.name}
        leading={<Icon name="routines" size={icon.lg} />}
        layout={view.layout}
        actions={
          <>
            <PendingKeyHint
              text={uiText("pendingKeysOpen", { send: sendShortcut })}
            />
            <Button
              label={uiText("pendingMarkSeen")}
              size={control.lg}
              busy={seeing()}
              onPress={() => void seen()}
            />
            <Button
              label={uiText("openReport")}
              tone="primary"
              size={control.lg}
              shortcut={sendShortcut}
              onPress={openReport}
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
        <Label variant="subtitle">{latest?.title ?? uiText("noReport")}</Label>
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
                <View style={{ ...row, gap: space[8] }}>
                  <Label variant="caption" tone="muted">
                    {routineTime(item().startedAt)}
                  </Label>
                  <Label
                    variant="small"
                    tone={item().status === "failed" ? "red" : "ink"}
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {item().title ?? uiText("noReport")}
                  </Label>
                </View>
              )}
            </Each>
          </View>
        </If>
      </DetailFrame>
    );
  }

  /** The detail column's header, its body (or a sheet that draws its own), its action bar. */
  function DetailFrame(frame: {
    title: string;
    leading: JSX.Element;
    layout: Layout;
    actions?: JSX.Element;
    children: JSX.Element;
  }) {
    return (
      <View style={grow}>
        <Header
          title={frame.title}
          leading={frame.leading}
          layout={frame.layout}
        />
        <If when={frame.actions} else={frame.children}>
          <SmoothScroll style={grow} scrollbar={false}>
            <View style={pendingSheetBody(true)}>{frame.children}</View>
          </SmoothScroll>
          <View style={{ ...pendingSheetBar(true), borderColor: c().border }}>
            {frame.actions}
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
