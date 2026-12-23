import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  MessageView,
  RoutineSummary,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { Layout, TextVariant } from "../../components";
import { signal, View } from "nsh";
import {
  colors,
  grow,
  Header,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { EmptyState } from "../../components/empty-state";
import { ListSkeleton } from "../../components/loading-skeleton";
import { CloseButton } from "../../components/navigation-buttons";
import { avatar, control, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { CaptainFace } from "../../navigation/captain";
import { follow, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { routineDraftData, routineDraftTitle } from "../../shared/chat-helpers";
import { proposalKindName } from "../../shared/inbox-items";
import { routineModeBadgeLabel } from "../../shared/routines/automations";
import { RoutineEditor } from "../routines/editor";
import { TaskGlyph, taskNeedsAttention } from "../tasks/status";
import { Proposal, Question } from "./approvals";
import { PendingBoard } from "./pending-board";
import { PendingRow, PendingSection } from "./pending-row";
import { SectionHeading } from "./section-heading";

/** The dialog a question is answered in, wherever the question was opened from. */
/** The question dialog, and Captain's proposal as a phone sheet. */
const questionDialogHeight = 476;
const proposalSheetHeight = 620;

/** What waits for you: a row in the conversation panel, its action's column. */
const rowHeight = 52;
const actionWidth = 56;

export function QuestionDialog(props: {
  item: InteractionView;
  phone: boolean;
  onClose: () => void;
  onTask?: () => void;
  onConversation?: () => void;
  onSource?: () => void;
}) {
  const host = useHost();
  const name = () => host.agent(props.item.agentId)?.name ?? "Agent";
  return (
    <Modal
      title={uiText("questionFromWithCount", { value1: name() })}
      height={questionDialogHeight}
      phone={props.phone}
      sheet={props.phone}
      hideHeader
      overPhoneNavigation
      onClose={props.onClose}
    >
      <View
        style={{
          ...row,
          height: control.touch,
          paddingLeft: space[16],
          paddingRight: space[8],
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <AgentFace
          id={props.item.agentId}
          size={avatar.md}
          state={props.item.status === "pending" ? "waiting" : "idle"}
        />
        <Label weight={weight.strong} style={{ flex: 1 }}>
          {uiText("questionFromWithCount", { value1: name() })}
        </Label>
        <CloseButton
          size={control.lg}
          iconSize={icon.md}
          onPress={props.onClose}
        />
      </View>
      <Question
        item={props.item}
        sheet
        onDone={props.onClose}
        onTask={props.onTask}
        onConversation={props.onConversation}
        onSource={props.onSource}
      />
    </Modal>
  );
}

export function Pending(props: {
  conversationId?: string;
  layout: Layout;
  /** The item to select on arrival on a desktop or tablet (`pendingKey`). */
  focus?: string;
  onTask?: (id: string) => void;
  onRoutines?: (id?: string, run?: string) => void;
  onConversation?: (id: string) => void;
  /** Opens a conversation at a message (by its `seq`): where a question or proposal came from. */
  onMessage?: (conversationId: string, seq: number) => void;
}) {
  const host = useHost();
  const c = colors();
  const chosenId = signal("");
  const chosen = () => host.pending().find((entry) => entry.id === chosenId());
  const proposalId = signal("");
  const routineDraftId = signal("");
  const phone = () => props.layout === "phone";
  follow(() => "routines");
  const load = useLoadState({ targets: () => ["inbox", "tasks"] });
  const taskLabel = (taskId: string | undefined) => {
    if (!taskId) return undefined;
    const found =
      host.tasks().find((t) => t.id === taskId) ??
      host
        .list<BoardTaskView>("tasks", "archived")
        .find((t) => t.id === taskId);
    return found ? uiText("task", { number: found.number }) : undefined;
  };
  /** Nothing waits for the user: or not yet known, or it did not load. */
  function Nothing(nothing: { width?: "narrow" | "wide" }) {
    return (
      <EmptyState
        size="page"
        width={nothing.width}
        status={load.shown()}
        loading={<ListSkeleton label={uiText("loadingPending")} />}
        error={{
          title: uiText("pendingDidNotLoad"),
          description: load.why(),
          retry: load.retry,
          retrying: load.retrying(),
        }}
        empty={{
          art: "done",
          title: uiText("nothingIsWaitingForYou"),
          description: uiText("nothingIsWaitingForYouDescription"),
        }}
      />
    );
  }
  const items = () =>
    host
      .pending()
      .filter(
        (entry) =>
          !props.conversationId ||
          entry.conversationId === props.conversationId,
      );
  const operations = () =>
    host.list<CaptainOperationView>("captain", "operations");
  const proposals = () =>
    operations().filter(
      (op) =>
        op.requiresApproval &&
        op.status === "pending" &&
        (!props.conversationId ||
          op.payload.originConversationId === props.conversationId),
    );
  const proposal = () => operations().find((op) => op.id === proposalId());
  const routineDrafts = () =>
    host
      .list<MessageView>("routines", "drafts")
      .filter(
        (m) =>
          m.kind === "routine_draft" &&
          !routineDraftData(m).discarded &&
          (!props.conversationId || m.conversationId === props.conversationId),
      );
  const selectedRoutineDraft = () =>
    routineDrafts().find((m) => m.id === routineDraftId());
  const reviews = () =>
    host
      .tasks()
      .filter(
        (item) =>
          taskNeedsAttention(item) &&
          (!props.conversationId ||
            item.conversationId === props.conversationId),
      );
  const routines = () => host.list<RoutineSummary>("routines");
  const reports = () =>
    routines().filter((item) => item.unseenReports || item.unseenFailures);
  function PanelRow(props: {
    title: string;
    detail: string;
    detailTone?: "warning" | "ink" | "muted";
    detailVariant?: TextVariant;
    action: string;
    actionLink?: boolean;
    actionTone?: "ink" | "muted";
    children?: JSX.Element;
    onPress: () => void;
  }) {
    return (
      <View
        role="button"
        accessibilityLabel={props.title}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        style={{
          ...row,
          height: rowHeight,
          gap: space[8],
          paddingHorizontal: space[12],
          flexShrink: 0,
          borderBottomWidth: 1,
          borderColor: c().border,
          cursor: "pointer",
        }}
      >
        <View
          style={{
            ...row,
            justifyContent: "center",
            width: space[16],
            height: space[16],
            flexShrink: 0,
          }}
        >
          {props.children}
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label variant="small" lines={1}>
            {props.title}
          </Label>
          <Label
            variant={props.detailVariant ?? "caption"}
            tone={props.detailTone ?? "muted"}
            lines={1}
          >
            {props.detail}
          </Label>
        </View>
        <Label
          variant="caption"
          tone={props.actionTone ?? "ink"}
          style={{
            width: actionWidth,
            flexShrink: 0,
            textAlign: "right",
            textDecorationLine: props.actionLink ? "underline" : "none",
          }}
        >
          {props.action}
        </Label>
        <Icon name="right" size={icon.sm} tone="muted" />
      </View>
    );
  }
  function PanelPending() {
    const asks = () =>
      items().length + proposals().length + routineDrafts().length;
    return (
      <If
        when={asks() + reviews().length + reports().length}
        else={<Nothing width="narrow" />}
      >
        <SmoothScroll style={grow} scrollbar={false}>
          <If when={asks()}>
            <SectionHeading
              label={uiText("waitingForYouCaption")}
              count={asks()}
            />
            <Each of={items()} key={(entry) => entry.id}>
              {(entry) => (
                <AskRow
                  caption={uiText("confirmationRequestFrom", {
                    name: host.agent(entry().agentId)?.name ?? uiText("agent"),
                  })}
                  text={entry().prompt}
                  onPress={() => chosenId.set(entry().id)}
                />
              )}
            </Each>
            <Each of={proposals()} key={(op) => op.id}>
              {(op) => (
                <AskRow
                  caption={uiText("proposalFromCaptain")}
                  text={String(
                    op().payload.title ??
                      op().payload.name ??
                      proposalKindName(op().kind),
                  )}
                  onPress={() => proposalId.set(op().id)}
                />
              )}
            </Each>
            <Each of={routineDrafts()} key={(draft) => draft.id}>
              {(draft) => (
                <AskRow
                  caption={uiText("autoDraftLabel")}
                  text={routineDraftTitle(draft())}
                  onPress={() => routineDraftId.set(draft().id)}
                />
              )}
            </Each>
          </If>
          <If when={reviews().length}>
            <SectionHeading
              label={uiText("tasksToCheckCaption")}
              count={reviews().length}
            />
            <Each of={reviews()} key={(item) => item.id}>
              {(item) => (
                <PanelRow
                  title={`#${item().number} ${item().title}`}
                  detail={
                    item().status === "blocked"
                      ? uiText("prerequisiteCancelledShort")
                      : uiText("taskInReview")
                  }
                  detailTone={item().status === "blocked" ? "ink" : "warning"}
                  detailVariant={
                    item().status === "blocked" ? "caption" : "small"
                  }
                  action={
                    item().status === "blocked"
                      ? uiText("decideAction")
                      : uiText("reviewAction")
                  }
                  actionLink
                  onPress={() => props.onTask?.(item().id)}
                >
                  <TaskGlyph status={item().status} size={icon.md} />
                </PanelRow>
              )}
            </Each>
          </If>
          <If when={props.onRoutines && reports().length}>
            <SectionHeading
              label={uiText("routines2")}
              count={reports().length}
            />
            <Each of={reports()} key={(routine) => routine.id}>
              {(routine) => (
                <PanelRow
                  title={routine().name}
                  detail={
                    routine().unseenFailures
                      ? uiText("failureCount", {
                          count: routine().unseenFailures,
                        })
                      : uiText("newReport", {
                          unseenReports: routine().unseenReports,
                        })
                  }
                  detailTone={routine().unseenFailures ? "ink" : "muted"}
                  action={
                    routine().unseenFailures
                      ? uiText("failed")
                      : uiText("newBadge")
                  }
                  actionTone={routine().unseenFailures ? "ink" : "muted"}
                  onPress={() => props.onRoutines?.(routine().id)}
                >
                  <Icon
                    name="routines"
                    size={icon.md}
                    tone={routine().unseenFailures ? "red" : "muted"}
                  />
                </PanelRow>
              )}
            </Each>
          </If>
        </SmoothScroll>
      </If>
    );
  }
  function AskRow(props: {
    caption: string;
    text: string;
    onPress: () => void;
  }) {
    return (
      <View
        role="button"
        accessibilityLabel={props.text}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        style={{
          gap: space[2],
          paddingVertical: space[12],
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
          cursor: "pointer",
        }}
      >
        <Label
          tracking="caps"
          variant="caption"
          tone="warning"
          lines={1}
          style={{ textTransform: "uppercase" }}
        >
          {props.caption}
        </Label>
        <Label variant="small">{props.text}</Label>
      </View>
    );
  }
  return (
    <View
      style={{
        ...grow,
        // Standalone page keeps the canvas; inside the conversation panel it inherits the panel surface.
        ...(props.conversationId ? {} : { backgroundColor: c().canvas }),
      }}
    >
      <If when={!props.conversationId && phone()}>
        <Header title={uiText("pending")} layout={props.layout}>
          <Label variant="caption" tone="muted">
            {uiText("waitingForYou", {
              value1:
                items().length +
                proposals().length +
                routineDrafts().length +
                reviews().length,
            })}
          </Label>
        </Header>
      </If>
      <If when={props.conversationId}>
        <PanelPending />
      </If>
      <If
        when={!props.conversationId && phone()}
        else={
          <If when={!props.conversationId}>
            <PendingBoard
              layout={props.layout}
              focus={props.focus}
              questions={items()}
              proposals={proposals()}
              routineDrafts={routineDrafts()}
              reviews={reviews()}
              reports={props.onRoutines ? reports() : undefined}
              load={load}
              onTask={props.onTask}
              onRoutines={props.onRoutines}
              onConversation={props.onConversation}
              onMessage={props.onMessage}
            />
          </If>
        }
      >
        <SmoothScroll style={grow} scrollbar={false}>
          <If
            when={items().length + proposals().length + routineDrafts().length}
          >
            <PendingSection
              label={uiText("confirmationRequestCaption")}
              count={
                items().length + proposals().length + routineDrafts().length
              }
            />
          </If>
          <Each of={items()} key={(entry) => entry.id}>
            {(entry, index) => (
              <PendingRow
                title={entry().prompt}
                detail={uiText("questionFrom", {
                  value1: host.agent(entry().agentId)?.name ?? uiText("agent"),
                  value2: [
                    taskLabel(entry().taskId),
                    entry().conversationId
                      ? (host.conversation(entry().conversationId)?.name ??
                        uiText("conversation"))
                      : undefined,
                  ]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)
                    .join(""),
                })}
                agent={entry().agentId}
                attention
                first={index() === 0}
                when={entry().createdAt}
                onPress={() => chosenId.set(entry().id)}
              />
            )}
          </Each>
          <Each of={proposals()} key={(item) => item.id}>
            {(item, index) => (
              <PendingRow
                title={String(
                  item().payload.title ??
                    item().payload.name ??
                    proposalKindName(item().kind),
                )}
                detail={uiText("proposalFromCaptain")}
                agent={host.captain()?.id}
                attention
                first={index() === 0 && !items().length}
                when={item().createdAt}
                onPress={() => proposalId.set(item().id)}
              />
            )}
          </Each>
          <Each of={routineDrafts()} key={(draft) => draft.id}>
            {(draft, index) => (
              <PendingRow
                title={routineDraftTitle(draft())}
                detail={routineModeBadgeLabel(
                  routineDraftData(draft()).modeBadge,
                )}
                routines
                attention
                first={index() === 0 && !items().length && !proposals().length}
                when={draft().updatedAt || draft().createdAt}
                onPress={() => routineDraftId.set(draft().id)}
              />
            )}
          </Each>
          <If when={reviews().length}>
            <PendingSection
              label={uiText("tasks2")}
              count={reviews().length}
              gap={
                items().length + proposals().length + routineDrafts().length > 0
              }
            />
          </If>
          <Each of={reviews()} key={(item) => item.id}>
            {(item, index) => (
              <PendingRow
                title={`#${item().number} ${item().title}`}
                detail={`${
                  item().status === "blocked"
                    ? uiText("taskNeedsDecision")
                    : uiText("forYouToCheck2")
                }${
                  item().conversationId
                    ? ` · ${
                        host.conversation(item().conversationId)?.name ??
                        uiText("conversation")
                      }`
                    : ""
                }`}
                task={item().status}
                attention
                first={index() === 0}
                when={item().updatedAt}
                onPress={() => props.onTask?.(item().id)}
              />
            )}
          </Each>
          <PendingRow
            title={uiText("routines2")}
            routines
            strong
            detail={uiText("routinesNewReportsFailures", {
              length: routines().length,
              reduce: routines().reduce(
                (sum, item) => sum + item.unseenReports,
                0,
              ),
              value3: routines().reduce(
                (sum, item) => sum + item.unseenFailures,
                0,
              ),
            })}
            attention={routines().some((item) => item.unseenFailures > 0)}
            first={!reviews().length}
            onPress={() => props.onRoutines?.()}
          />
          <If
            when={
              !items().length &&
              !proposals().length &&
              !routineDrafts().length &&
              !reviews().length
            }
          >
            <Nothing />
          </If>
        </SmoothScroll>
      </If>
      <If when={chosen()}>
        {(entry) => (
          <QuestionDialog
            item={entry()}
            phone={phone()}
            onClose={() => chosenId.set("")}
            onTask={
              entry().taskId && props.onTask
                ? () => {
                    const taskId = entry().taskId!;
                    chosenId.set("");
                    props.onTask!(taskId);
                  }
                : undefined
            }
            onConversation={
              entry().conversationId && props.onConversation
                ? () => props.onConversation!(entry().conversationId!)
                : undefined
            }
          />
        )}
      </If>
      <If when={selectedRoutineDraft()}>
        {(draft) => (
          <RoutineEditor
            phone={phone()}
            draftConfirm={{
              conversationId: draft().conversationId,
              messageId: draft().id,
              draft: routineDraftData(draft()),
            }}
            onClose={() => {
              routineDraftId.set("");
            }}
            onSave={() => {
              routineDraftId.set("");
            }}
          />
        )}
      </If>
      <If when={proposal()}>
        {(entry) => (
          <Modal
            title={uiText("proposalFromCaptain")}
            height={phone() ? proposalSheetHeight : undefined}
            phone={phone()}
            sheet={phone()}
            hideHeader
            overPhoneNavigation
            onClose={() => proposalId.set("")}
          >
            <View
              style={{
                ...row,
                height: control.touch,
                paddingLeft: space[16],
                paddingRight: space[8],
                gap: space[8],
                flexShrink: 0,
              }}
            >
              <CaptainFace size={avatar.md} />
              <Label weight={weight.strong} style={{ flex: 1 }}>
                {uiText("proposalFromCaptain")}
              </Label>
              <CloseButton
                size={control.lg}
                iconSize={icon.md}
                onPress={() => proposalId.set("")}
              />
            </View>
            <Proposal
              operation={entry()}
              sheet
              onConversation={
                typeof entry().payload.originConversationId === "string" &&
                props.onConversation
                  ? () =>
                      props.onConversation!(
                        entry().payload.originConversationId as string,
                      )
                  : undefined
              }
            />
          </Modal>
        )}
      </If>
    </View>
  );
}
