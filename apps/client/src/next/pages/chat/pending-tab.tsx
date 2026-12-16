import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  RoutineSummary,
} from "@eta/client-contracts";
import { Each, If, View } from "nsh";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { colors, focusRing, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextEmptyState,
  NextListSkeleton,
  NextText,
} from "../../ui";
import { NextProposalCard, NextQuestionCard } from "./decision-cards";

/**
 * Whether a task requires the user's decision: in review without subtasks to carry the review, or
 * blocked (with no subtasks to wait through, or a task it waited for was cancelled). Matches the
 * legacy Pending panel's row list.
 */
function taskNeedsAttention(task: BoardTaskView): boolean {
  return (
    !task.archivedAt &&
    ((task.status === "in_review" && !task.subtasks?.total) ||
      (task.status === "blocked" &&
        (!task.subtasks?.total ||
          !!task.waitingOn?.some((edge) => edge.state === "cancelled"))))
  );
}

/**
 * The conversation's right-sidebar pending tab: questions its members asked, Captain proposals
 * that were born here, tasks waiting for the user's check, and routines with unseen reports.
 * Questions and proposals decide in place with the same cards the stream uses.
 */
export function NextPendingTab(props: {
  hidden?: boolean;
  conversationId: string;
  onOpenTask: (taskId: string) => void;
  onOpenRoutines?: (routineId?: string) => void;
}) {
  const host = useHost();
  const c = colors();
  follow(() => "routines");
  const load = useLoadState({ targets: () => ["inbox", "tasks"] });

  const questions = (): InteractionView[] =>
    host
      .pending()
      .filter((entry) => entry.conversationId === props.conversationId);
  const proposals = (): CaptainOperationView[] =>
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter(
        (op) =>
          op.requiresApproval &&
          op.status === "pending" &&
          op.payload.originConversationId === props.conversationId,
      );
  const reviews = (): BoardTaskView[] =>
    host
      .tasks()
      .filter(
        (item) =>
          taskNeedsAttention(item) &&
          item.conversationId === props.conversationId,
      );
  const reports = (): RoutineSummary[] =>
    host
      .list<RoutineSummary>("routines")
      .filter((item) => item.unseenReports || item.unseenFailures);

  const asks = () => questions().length + proposals().length;
  const total = () => asks() + reviews().length + reports().length;

  function SectionHeading(props: { label: string; count: number }) {
    return (
      <View
        style={{
          ...row,
          gap: space[8],
          paddingHorizontal: space[8],
          paddingTop: space[4],
        }}
      >
        <NextText variant="caption" tone="muted" weight={weight.strong}>
          {props.label}
        </NextText>
        <View
          style={{
            ...row,
            justifyContent: "center",
            paddingVertical: 0,
            paddingHorizontal: space[4],
            minWidth: space[16],
            height: space[16],
            borderRadius: radius.pill,
            backgroundColor: c().selected,
          }}
        >
          <NextText variant="caption" tone="mutedInk" tabular>
            {props.count}
          </NextText>
        </View>
      </View>
    );
  }

  function ReviewRow(props: {
    task: BoardTaskView;
    onOpen: (taskId: string) => void;
  }) {
    const blocked = () => props.task.status === "blocked";
    return (
      <View
        testID={`next-pending-review-${props.task.id}`}
        role="button"
        accessibilityLabel={`#${props.task.number} ${props.task.title}`}
        onPress={() => props.onOpen(props.task.id)}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          cursor: "pointer",
        }}
      >
        <KubaiIcon
          name={blocked() ? "warning" : "tasks"}
          sm
          tone={blocked() ? "red" : "muted"}
        />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <NextText variant="small" lines={1}>
            {`#${props.task.number} ${props.task.title}`}
          </NextText>
          <NextText
            variant="caption"
            tone={blocked() ? "ink" : "warningInk"}
            lines={1}
          >
            {blocked()
              ? uiText("prerequisiteCancelledShort")
              : uiText("taskInReview")}
          </NextText>
        </View>
        <NextText
          variant="caption"
          tone="ink"
          lines={1}
          style={{ textDecorationLine: "underline", flexShrink: 0 }}
        >
          {blocked() ? uiText("decideAction") : uiText("reviewAction")}
        </NextText>
      </View>
    );
  }

  function ReportRow(props: { routine: RoutineSummary; onOpen: () => void }) {
    const failing = () => props.routine.unseenFailures > 0;
    return (
      <View
        testID={`next-pending-report-${props.routine.id}`}
        role="button"
        accessibilityLabel={props.routine.name}
        onPress={props.onOpen}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          cursor: "pointer",
        }}
      >
        <KubaiIcon name="bell" sm tone={failing() ? "red" : "muted"} />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <NextText variant="small" lines={1}>
            {props.routine.name}
          </NextText>
          <NextText
            variant="caption"
            tone={failing() ? "ink" : "muted"}
            lines={1}
          >
            {failing()
              ? uiText("failureCount", { count: props.routine.unseenFailures })
              : uiText("newReport", {
                  unseenReports: props.routine.unseenReports,
                })}
          </NextText>
        </View>
        <NextText
          variant="caption"
          tone={failing() ? "ink" : "muted"}
          lines={1}
          style={{ flexShrink: 0 }}
        >
          {failing() ? uiText("failed") : uiText("newBadge")}
        </NextText>
      </View>
    );
  }

  return (
    <View
      testID="next-tab-pending"
      style={{
        width: "100%",
        minWidth: 0,
        gap: space[8],
        ...(props.hidden ? { display: "none" } : {}),
      }}
    >
      <If
        when={total() > 0}
        else={
          <NextEmptyState
            testID="next-pending-tab-empty"
            size="card"
            load={load}
            loading={
              <NextListSkeleton
                label={uiText("loadingPending")}
                compact
                rows={3}
              />
            }
            empty={{
              icon: "check",
              title: uiText("nothingIsWaitingForYou"),
              description: uiText("nothingIsWaitingForYouDescription"),
            }}
          />
        }
      >
        <View style={{ gap: space[4] }}>
          <If when={asks() > 0}>
            <SectionHeading
              label={uiText("waitingForYouCaption")}
              count={asks()}
            />
            <Each of={questions()} key={(entry) => entry.id}>
              {(entry) => (
                <NextQuestionCard interaction={entry()} showAgentHeader />
              )}
            </Each>
            <Each of={proposals()} key={(op) => op.id}>
              {(op) => <NextProposalCard operation={op()} />}
            </Each>
          </If>
          <If when={reviews().length > 0}>
            <SectionHeading
              label={uiText("tasksToCheckCaption")}
              count={reviews().length}
            />
            <Each of={reviews()} key={(item) => item.id}>
              {(item) => <ReviewRow task={item()} onOpen={props.onOpenTask} />}
            </Each>
          </If>
          <If when={Boolean(props.onOpenRoutines) && reports().length > 0}>
            <SectionHeading
              label={uiText("routines2")}
              count={reports().length}
            />
            <Each of={reports()} key={(routine) => routine.id}>
              {(routine) => (
                <ReportRow
                  routine={routine()}
                  onOpen={() => props.onOpenRoutines?.(routine().id)}
                />
              )}
            </Each>
          </If>
        </View>
      </If>
    </View>
  );
}
