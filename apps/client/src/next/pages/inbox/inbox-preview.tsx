import type {
  ArtifactView,
  InboxResponse,
  MessageView,
  RunView,
  TaskPullRequestState,
  TaskPullRequestView,
  TaskRunChoices,
  TimelineSection,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type {
  NextInboxItem,
  RoutineDeepLink,
} from "../../../shared/inbox-items";
import { draftStatus } from "@eta/client-contracts";
import {
  Clipboard,
  effect,
  fontScale,
  keymap,
  openUrl,
  signal,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { routinesApi } from "../../../api/domains/routines";
import { tasksApi } from "../../../api/domains/tasks";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { useSubscription } from "../../../api/use-subscription";
import { TaskChangesButton } from "../../../app/task-changes";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { taskFaceState } from "../../../shared/avatar-state";
import {
  draftData,
  draftTitle,
  routineDraftData,
  routineDraftTitle,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import {
  draftAsDrafted,
  useAnswerQuestion,
  useOperationDecision,
  useRoutineDraftSubmits,
  useTaskDraftSubmits,
} from "../../../shared/decision-submits";
import {
  buildQuestionResponse,
  extractProposalFields,
  extractRecentTaskActivity,
  extractTaskPulls,
  extractTaskSummaryComment,
  formatPrShortRef,
  isTaskWaitingOnCancelled,
  latestAttentionRun,
  proposalDisplayTitle,
  proposalKindName,
  recentAttentionRuns,
  toggleQuestionOption,
} from "../../../shared/inbox-items";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import { routineModeBadgeLabel } from "../../../shared/routines/automations";
import { routineTime } from "../../../shared/routines/schedule";
import { buildRoutineDraftDryRunSpine } from "../../../shared/routines/spine";
import { buildTaskSharePayload } from "../../../shared/share-format";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import {
  extractActivityArtifactRef,
  taskBlockReason,
} from "../../../shared/task-facts";
import {
  confirmNextTaskMove,
  confirmNextTaskRerun,
  pendingTaskRunConfirm,
} from "../../../shared/task-run-confirm";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  nextElevation,
  nextIconHues,
  nextSansFont,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  CaptainBloomAvatar,
  KubaiIcon,
  NextDetailSkeleton,
  NextEmptyState,
  NextMarkdown,
  NextQuoteSkeleton,
  NextScroll,
  NextStatusBanner,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { PipelineSpine } from "../automations/pipeline-spine";
import {
  NextRoutineDraftModal,
  NextTaskDraftModal,
} from "../chat/decision-cards";
import { NextSpinner } from "../chat/process-step";

// Budget for Pending, Tasks and Open at the default text size, including touch padding.
const phoneLabelWidth = 256;
/** A check's outcome; GitHub's own word for it ("TIMED_OUT") is not for people. */
const checkText = {
  pass: "checkPassed",
  fail: "failed",
  pending: "checkPending",
  skipping: "checkSkipped",
  cancel: "taskCancelled",
} as const;

/** The buttons at the foot of an item: a second line where the pane is narrow. */
const dockRow = { ...row, flexWrap: "wrap", gap: space[8] } as const;
const detailMaxWidth = 680;
const proposalKeyWidth = 88;
const sourceContextLines = 4;
// design-value: concept v73 preview heading is 18px / 1.35
const titleFontSize = 18;
// design-value: concept v73 preview heading line-height
const titleLineHeight = 24;
// design-value: concept v73 .search-input / reply input is 12px
const replyFontSize = 12;

type InboxColors = ReturnType<ReturnType<typeof colors>>;

export function inboxKindSpec(
  item: NextInboxItem,
  text: ReturnType<typeof useText>,
  c: InboxColors,
): {
  label: string;
  tone: "blue" | "red" | "green" | "warningInk";
  dotColor: string;
} {
  switch (item.variant) {
    case "question":
      return {
        label: text("nextAgentQuestion"),
        tone: "blue",
        dotColor: c.blue,
      };
    case "review":
      return {
        label: text("nextInReview"),
        tone: "warningInk",
        dotColor: c.warning,
      };
    case "blocked":
      return {
        label: text("nextBlocked"),
        tone: "red",
        dotColor: c.red,
      };
    case "draft":
      return {
        label: text("nextTaskDraft"),
        tone: "warningInk",
        dotColor: c.warning,
      };
    case "routine_draft":
      return {
        label: uiText("autoDraftLabel"),
        tone: "warningInk",
        dotColor: c.warning,
      };
    case "proposal":
      return {
        label: text("nextCaptainProposal"),
        tone: "green",
        dotColor: c.green,
      };
    case "routine":
      return item.routine.unseenFailures
        ? {
            label: text("nextRoutineFailure"),
            tone: "red",
            dotColor: c.red,
          }
        : {
            label: text("nextRoutineReport"),
            tone: "blue",
            dotColor: c.blue,
          };
  }
}

export function inboxItemTitle(item: NextInboxItem): string {
  switch (item.variant) {
    case "question":
      return item.interaction.prompt;
    case "review":
    case "blocked":
      return item.task.title;
    case "draft":
      return draftTitle(item.message);
    case "routine_draft":
      return routineDraftTitle(item.message);
    case "proposal":
      return proposalDisplayTitle(item.operation);
    case "routine":
      return item.routine.name;
  }
}

export function inboxItemSubtitle(
  item: NextInboxItem,
  text: ReturnType<typeof useText>,
  meta?: { agentName?: string; convName?: string; taskNumber?: number },
): string {
  const join = (...parts: (string | undefined)[]) =>
    parts.filter(Boolean).join(" · ");
  switch (item.variant) {
    case "question": {
      const taskLabel =
        meta?.taskNumber !== undefined
          ? `${text("nextTaskPrefix")} #${meta.taskNumber}`
          : undefined;
      return (
        join(meta?.agentName, taskLabel, meta?.convName) ||
        item.interaction.context?.trim() ||
        text("nextAgentQuestion")
      );
    }
    case "review":
      return join(
        meta?.agentName,
        meta?.convName ?? text("nextInReview"),
        `#${item.task.number}`,
      );
    case "blocked": {
      if (isTaskWaitingOnCancelled(item.task)) {
        return join(
          `#${item.task.number}`,
          uiText("prerequisiteCancelledShort"),
          meta?.convName,
        );
      }
      return join(
        meta?.agentName,
        meta?.convName ?? text("nextBlocked"),
        `#${item.task.number}`,
      );
    }
    case "draft": {
      const targetStatus =
        draftStatus(draftData(item.message)) === "backlog"
          ? text("nextStatusBacklog")
          : text("nextStatusTodo");
      return join(targetStatus, meta?.agentName, meta?.convName);
    }
    case "routine_draft": {
      const data = routineDraftData(item.message);
      return join(
        routineModeBadgeLabel(data.modeBadge),
        data.scheduleText || data.triggerSummary || undefined,
        meta?.convName,
      );
    }
    case "proposal": {
      return join(proposalKindName(item.operation.kind), meta?.convName);
    }
    case "routine":
      return item.routine.unseenFailures
        ? uiText("failedWithCount", {
            unseenFailures: item.routine.unseenFailures,
          })
        : uiText("newReport", {
            unseenReports: item.routine.unseenReports,
          });
  }
}

function InboxAvatar(props: { item: NextInboxItem; size: number }) {
  if (props.item.variant === "routine") {
    return <KubaiIcon name="routines" sm />;
  }
  if (props.item.variant === "routine_draft") {
    return <KubaiIcon name="workflow" sm />;
  }
  if (props.item.variant === "proposal" || !props.item.agentId) {
    return <CaptainBloomAvatar size={props.size} />;
  }
  return (
    <WinkfoldAvatar
      id={props.item.agentId}
      size={props.size}
      shape={props.size <= avatar.sm ? "circle" : "rounded"}
      state={
        props.item.variant === "blocked"
          ? taskFaceState(props.item.task)
          : "idle"
      }
    />
  );
}

function prStateStyle(
  state: TaskPullRequestState,
  c: InboxColors,
  text: ReturnType<typeof useText>,
): { label: string; color: string; glyph: string } {
  const hues = nextIconHues(nextElevation(c).isDark);
  switch (state) {
    case "merged":
      return {
        label: text("nextInboxPrMerged"),
        color: hues.violet,
        glyph: "●",
      };
    case "closed":
      return { label: text("nextInboxPrClosed"), color: c.red, glyph: "×" };
    case "draft":
      return { label: text("nextInboxPrDraft"), color: c.muted, glyph: "○" };
    default:
      return { label: text("nextInboxPrOpen"), color: c.green, glyph: "●" };
  }
}

function InboxDeliverablePrRow(props: {
  pr: TaskPullRequestView;
  primaryRepo?: string;
  showDivider?: boolean;
  onOpenUrl: (url: string) => void;
}) {
  const c = colors();
  const text = useText();
  const canShare = useShareAvailable();
  let sharePrBtnRef: ViewRef | undefined;
  const checksOpen = signal(false);
  const copiedBranch = signal(false);

  const stateInfo = () => prStateStyle(props.pr.state, c(), text);
  const shortRef = () => formatPrShortRef(props.pr, props.primaryRepo);

  const checksPill = () => {
    const summary = props.pr.checksSummary;
    if (!summary || summary.total === 0) return null;
    if (summary.fail > 0) {
      return {
        label: `× ${summary.fail}/${summary.total}`,
        bg: c().redFill,
        tone: "red" as const,
      };
    }
    if (summary.pending > 0) {
      return {
        label: `… ${summary.pass}/${summary.total}`,
        bg: c().warningFill,
        tone: "warningInk" as const,
      };
    }
    // All of them skipped or cancelled: nothing passed, and nothing is wrong.
    if (summary.pass === 0) return null;
    return {
      label: `✓ ${summary.pass}/${summary.total}`,
      bg: c().greenFill,
      tone: "green" as const,
    };
  };

  const hasSubMeta = () =>
    Boolean(
      props.pr.headBranch ||
        props.pr.additions != null ||
        props.pr.deletions != null ||
        props.pr.repo,
    );

  const hasExpandableChecks = () => (props.pr.checks?.length ?? 0) > 0;

  function copyBranch() {
    const branch = props.pr.headBranch;
    if (!branch) return;
    void Clipboard.writeText(branch);
    copiedBranch.set(true);
    setTimeout(() => copiedBranch.set(false), 1500);
  }

  return (
    <View
      testID={`next-inbox-pr-${props.pr.number}`}
      style={{
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        gap: space[4],
        borderTopWidth: props.showDivider ? border.hair : 0,
        borderColor: nextElevation(c()).isDark
          ? nextElevation(c()).surfaceBorder
          : c().border,
      }}
    >
      {/* Line 1: State glyph + #number + PR title + CI pill + Open PR trigger */}
      <View style={{ ...row, gap: space[8], minWidth: 0 }}>
        <NextText
          variant="caption"
          weight={weight.bold}
          mono
          style={{ color: stateInfo().color, flexShrink: 0 }}
        >
          {stateInfo().glyph}
        </NextText>

        <NextText
          variant="small"
          weight={weight.strong}
          mono
          tabular
          style={{ flexShrink: 0 }}
        >
          {shortRef()}
        </NextText>

        <NextText
          variant="small"
          tone={props.pr.title ? "ink" : "muted"}
          weight={weight.medium}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.pr.title ?? stateInfo().label}
        </NextText>

        <If when={checksPill()}>
          {(pill) => (
            <View
              testID={`next-inbox-pr-ci-${props.pr.number}`}
              role={hasExpandableChecks() ? "button" : undefined}
              focusable={hasExpandableChecks()}
              accessibilityState={
                hasExpandableChecks() ? { expanded: checksOpen() } : undefined
              }
              onPress={() => {
                if (hasExpandableChecks()) checksOpen.set(!checksOpen());
              }}
              hoverStyle={
                hasExpandableChecks() ? { opacity: opacity.hover } : undefined
              }
              focusVisibleStyle={
                hasExpandableChecks() ? focusRing(c(), "inset") : undefined
              }
              style={{
                ...row,
                gap: space[2],
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: pill().bg,
                flexShrink: 0,
                cursor: hasExpandableChecks() ? "pointer" : "default",
              }}
            >
              <NextText
                variant="caption"
                tone={pill().tone}
                weight={weight.medium}
                mono
                tabular
              >
                {pill().label}
              </NextText>
            </View>
          )}
        </If>

        <If when={canShare()}>
          <View
            ref={(node) => {
              sharePrBtnRef = node;
            }}
            testID={`next-inbox-pr-share-${props.pr.number}`}
            role="button"
            focusable
            accessibilityLabel={uiText("sharePullRequest", {
              ref: shortRef(),
            })}
            onPress={() =>
              void showShare({
                title: props.pr.title
                  ? `${shortRef()} ${props.pr.title}`
                  : shortRef(),
                url: props.pr.url,
                anchor: sharePrBtnRef,
              }).catch(() => undefined)
            }
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              width: control.sm,
              height: control.sm,
              justifyContent: "center",
              borderRadius: radius.md,
              ...nextElevation(c()).cardStyle,
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="share" sm tone="mutedInk" />
          </View>
        </If>

        <View
          testID={`next-inbox-pr-open-${props.pr.number}`}
          role="button"
          focusable
          accessibilityLabel={`${text("nextInboxOpenPr")} ${shortRef()}`}
          onPress={() => props.onOpenUrl(props.pr.url)}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            gap: space[4],
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            ...nextElevation(c()).cardStyle,
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <NextText variant="caption" tone="ink" weight={weight.medium}>
            {text("nextInboxOpenPr")}
          </NextText>
          <KubaiIcon name="external" sm tone="mutedInk" />
        </View>
      </View>

      {/* Line 2: head -> base branch + diffstat + repo */}
      <If when={hasSubMeta()}>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[8],
            paddingLeft: space[16],
          }}
        >
          <If when={props.pr.headBranch}>
            {(head) => (
              <View
                role="button"
                focusable
                accessibilityLabel={text("nextInboxCopyBranch")}
                onPress={copyBranch}
                hoverStyle={{ opacity: opacity.hover }}
                style={{ ...row, gap: space[4], cursor: "pointer" }}
              >
                <NextText variant="caption" tone="muted" mono>
                  {props.pr.baseBranch
                    ? `${head()} → ${props.pr.baseBranch}`
                    : head()}
                </NextText>
                <If when={copiedBranch()}>
                  <NextText variant="caption" tone="green" mono>
                    {text("nextInboxCopied")}
                  </NextText>
                </If>
              </View>
            )}
          </If>

          <If when={props.pr.additions != null || props.pr.deletions != null}>
            <View style={{ ...row, gap: space[4] }}>
              <If when={props.pr.additions != null}>
                <NextText variant="caption" tone="green" mono tabular>
                  {`+${props.pr.additions}`}
                </NextText>
              </If>
              <If when={props.pr.deletions != null}>
                <NextText variant="caption" tone="red" mono tabular>
                  {`−${props.pr.deletions}`}
                </NextText>
              </If>
            </View>
          </If>

          <NextText variant="caption" tone="faint" mono>
            {props.pr.repo}
          </NextText>
        </View>
      </If>

      {/* Expandable CI checks drawer */}
      <If when={checksOpen() && hasExpandableChecks()}>
        <View
          testID={`next-inbox-pr-checks-${props.pr.number}`}
          style={{
            marginLeft: space[16],
            marginTop: space[2],
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: nextElevation(c()).recessed,
            borderWidth: border.hair,
            borderColor: c().border,
            gap: space[4],
          }}
        >
          <Each
            of={props.pr.checks ?? []}
            key={(chk) => `${chk.workflow ?? ""}:${chk.name}`}
          >
            {(chk) => {
              const tone = () =>
                chk().bucket === "fail"
                  ? ("red" as const)
                  : chk().bucket === "pass"
                    ? ("green" as const)
                    : chk().bucket === "pending"
                      ? ("warningInk" as const)
                      : ("muted" as const);
              const sym = () =>
                chk().bucket === "fail"
                  ? "×"
                  : chk().bucket === "pass"
                    ? "✓"
                    : chk().bucket === "pending"
                      ? "…"
                      : "–";
              return (
                <View
                  role={chk().url ? "button" : undefined}
                  onPress={() => {
                    const url = chk().url;
                    if (url) props.onOpenUrl(url);
                  }}
                  hoverStyle={
                    chk().url
                      ? { backgroundColor: c().selectedSoft }
                      : undefined
                  }
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[2],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    cursor: chk().url ? "pointer" : "default",
                  }}
                >
                  <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
                    <NextText
                      variant="caption"
                      tone={tone()}
                      weight={weight.bold}
                      mono
                    >
                      {sym()}
                    </NextText>
                    <NextText
                      variant="caption"
                      tone="mutedInk"
                      mono
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {chk().workflow
                        ? `${chk().workflow} / ${chk().name}`
                        : chk().name}
                    </NextText>
                  </View>
                  <NextText variant="caption" tone={tone()} mono>
                    {uiText(checkText[chk().bucket])}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}

function InboxQuestionSourceContext(props: {
  conversationId: string;
  replyId: string;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();

  const convLoad = useSubscription(() => ({
    target: `conversations.${props.conversationId}`,
    ready: (reader) =>
      Boolean(reader.section<TimelineSection>("timeline")) || reader.exists,
    select: (reader) => reader.section<TimelineSection>("timeline"),
  }));

  const sourceLines = () => {
    const timeline = convLoad.data();
    const sourceMsg = timeline?.messages.find((m) => m.id === props.replyId);
    if (!sourceMsg) return [];
    const wokeMsg = sourceMsg.replyToId
      ? timeline?.messages.find((m) => m.id === sourceMsg.replyToId)
      : undefined;
    const authorName = (msg: MessageView) => {
      if (msg.author === "user") return text("nextYou");
      if (msg.author === "captain") return host.captain()?.name ?? "Captain";
      return host.agent(msg.agentId)?.name ?? text("nextAgent");
    };
    const lines: { who: string; body: string }[] = [];
    if (wokeMsg?.text.trim()) {
      lines.push({ who: authorName(wokeMsg), body: wokeMsg.text.trim() });
    }
    if (sourceMsg.text.trim()) {
      lines.push({ who: authorName(sourceMsg), body: sourceMsg.text.trim() });
    }
    return lines;
  };

  return (
    <If
      when={convLoad.status() === "ready"}
      else={
        <NextEmptyState
          testID="next-inbox-question-source-error"
          size="row"
          load={convLoad}
          loading={
            <NextQuoteSkeleton
              testID="next-inbox-question-source-loading"
              label={uiText("loadingConversation")}
            />
          }
          empty={{ title: "" }}
          style={{
            paddingLeft: space[12],
            paddingRight: 0,
            paddingVertical: space[2],
            borderLeftWidth: border.thick,
            borderColor: c().border,
          }}
        />
      }
    >
      <If when={sourceLines().length > 0}>
        <View
          testID="next-inbox-question-source"
          style={{
            gap: space[8],
            paddingLeft: space[12],
            borderLeftWidth: border.thick,
            borderColor: c().border,
          }}
        >
          <Each of={sourceLines()}>
            {(line) => (
              <View style={{ gap: space[2] }}>
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.medium}
                >
                  {line().who}
                </NextText>
                <NextText
                  variant="small"
                  tone="mutedInk"
                  lines={sourceContextLines}
                >
                  {line().body}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </If>
    </If>
  );
}

function InboxTaskPreviewBody(props: {
  item: Extract<NextInboxItem, { variant: "review" | "blocked" }>;
  agentName: string;
  onReadyChange: (ready: boolean) => void;
  onPrimaryPrChange: (pr: TaskPullRequestView | undefined) => void;
  onSharePayloadChange?: (
    payload: { title: string; text: string; url?: string } | undefined,
  ) => void;
  onPreviewArtifact: (art: {
    id: string;
    title: string;
    version?: number;
  }) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const activityExpanded = signal(false);

  const taskLoad = useSubscription(() =>
    tasksApi.subscriptions.detail(props.item.task.id),
  );
  // Artifacts resolve link titles without blocking task detail readiness.
  follow(() => "artifacts");

  const taskDetail = () => taskLoad.data()?.detail;
  const taskActivity = () => taskLoad.data()?.activity ?? [];

  const taskSummary = () =>
    extractTaskSummaryComment(taskActivity(), props.item.task);

  const recentTaskEntries = () =>
    extractRecentTaskActivity(taskActivity(), taskSummary()?.id);

  const pullGroups = () => {
    const summaryId = taskSummary()?.id;
    const otherComments = taskActivity()
      .filter((ev) => ev.kind === "comment" && ev.id !== summaryId)
      .map((ev) => ev.body);
    return extractTaskPulls({
      detail: taskDetail(),
      summary: taskSummary()?.body,
      description: taskDetail()?.description,
      comments: otherComments,
    });
  };

  const deliverables = () => pullGroups().deliverables;
  const referencedPrs = () => pullGroups().referenced;
  const primaryRepo = () => deliverables()[0]?.repo;

  effect(() => {
    const ready = taskLoad.status() === "ready";
    props.onReadyChange(ready);
    props.onPrimaryPrChange(ready ? deliverables()[0] : undefined);
    props.onSharePayloadChange?.(
      ready
        ? buildTaskSharePayload({
            number: props.item.task.number,
            title: props.item.task.title,
            statusLabel: taskStatusLabel(props.item.task.status),
            summary: taskSummary()?.body,
            description: taskDetail()?.description,
            primaryPrUrl: deliverables()[0]?.url,
          })
        : undefined,
    );
  });

  const taskArtifacts = () => {
    const allArtifacts =
      host.section<ArtifactView[]>("artifacts", "list") ?? [];
    return (taskDetail()?.artifacts ?? []).map((ref) => {
      const found = allArtifacts.find((art) => art.id === ref.artifactId);
      return {
        id: ref.artifactId,
        title: found?.title ?? ref.title,
        version: ref.version,
      };
    });
  };

  const blockedError = () => {
    if (props.item.variant !== "blocked") return "";
    return taskBlockReason(props.item.task, taskDetail()) ?? "";
  };

  const openPrUrl = (url: string) => void host.action(() => openUrl(url));

  return (
    <If
      when={taskLoad.status() === "ready"}
      else={
        <NextEmptyState
          testID="next-inbox-task-load-state"
          size="card"
          load={taskLoad}
          loading={
            <NextDetailSkeleton
              label={uiText("loadingTask")}
              style={{ padding: 0 }}
            />
          }
          empty={{ title: uiText("loadFailedMissing") }}
        />
      }
    >
      <View
        testID={
          props.item.variant === "review"
            ? "next-inbox-review-controls"
            : "next-inbox-blocked-controls"
        }
        style={{ gap: space[16] }}
      >
        {/* Blocked reason banner */}
        <If when={props.item.variant === "blocked" && blockedError()}>
          {(err) => (
            <NextStatusBanner
              testID="next-inbox-blocked-reason"
              tone="danger"
              role="alert"
              lead={text("nextBlockReason")}
              message={String(err())}
            />
          )}
        </If>

        {/* Structured Deliverables Strip (PRs + Artifacts) directly below task title */}
        <If when={deliverables().length + taskArtifacts().length > 0}>
          <View
            testID="next-inbox-deliverables"
            style={{
              borderRadius: radius.lg,
              ...nextElevation(c()).surfaceStyle,
              overflow: "hidden",
            }}
          >
            <Each of={deliverables()} key={(pr) => `${pr.repo}#${pr.number}`}>
              {(pull, idx) => (
                <InboxDeliverablePrRow
                  pr={pull()}
                  primaryRepo={primaryRepo()}
                  showDivider={idx() > 0}
                  onOpenUrl={openPrUrl}
                />
              )}
            </Each>

            <Each of={taskArtifacts()} key={(art) => art.id}>
              {(art, idx) => (
                <View
                  testID={`next-inbox-artifact-${art().id}`}
                  role="button"
                  focusable
                  accessibilityLabel={art().title}
                  onPress={() =>
                    props.onPreviewArtifact({
                      id: art().id,
                      title: art().title,
                      version: art().version,
                    })
                  }
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderTopWidth:
                      deliverables().length > 0 || idx() > 0 ? border.hair : 0,
                    borderColor: nextElevation(c()).isDark
                      ? nextElevation(c()).surfaceBorder
                      : c().border,
                    cursor: "pointer",
                  }}
                >
                  <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
                    <KubaiIcon name="artifact" sm />
                    <NextText
                      variant="small"
                      weight={weight.medium}
                      lines={1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {art().title}
                    </NextText>
                  </View>
                  <If when={art().version}>
                    {(ver) => (
                      <NextText variant="caption" tone="faint" mono tabular>
                        {`v${ver()}`}
                      </NextText>
                    )}
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>

        {/* Executor finish_task summary (Markdown) or fallback description */}
        <If
          when={taskSummary()}
          else={
            <If when={taskDetail()?.description?.trim()}>
              {(desc) => (
                <NextMarkdown
                  text={{ text: desc() }}
                  variant="small"
                  primaryRepo={primaryRepo()}
                  selectable
                />
              )}
            </If>
          }
        >
          {(summary) => (
            <View testID="next-inbox-task-summary" style={{ gap: space[8] }}>
              <NextMarkdown
                text={{ text: summary().body ?? "" }}
                variant="small"
                primaryRepo={primaryRepo()}
                selectable
              />
            </View>
          )}
        </If>

        <TaskChangesButton task={taskDetail()} next />

        {/* Quiet Referenced PRs caption for historical/superseded PRs */}
        <If when={referencedPrs().length > 0}>
          <View
            testID="next-inbox-referenced-prs"
            style={{ ...row, flexWrap: "wrap", gap: space[8] }}
          >
            <NextText variant="caption" tone="faint">
              {`${text("nextInboxReferenced")}:`}
            </NextText>
            <Each of={referencedPrs()} key={(pr) => `${pr.repo}#${pr.number}`}>
              {(pr) => (
                <View
                  testID={`next-inbox-ref-pr-${pr().number}`}
                  role="button"
                  focusable
                  accessibilityLabel={pr().url}
                  onPress={() => openPrUrl(pr().url)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="muted" mono tabular>
                    {formatPrShortRef(pr(), primaryRepo())}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
        </If>

        {/* Collapsed-by-default Recent Activity disclosure */}
        <If when={recentTaskEntries().length > 0}>
          <View style={{ gap: space[8] }}>
            <View
              testID="next-inbox-recent-activity-toggle"
              role="button"
              focusable
              accessibilityState={{ expanded: activityExpanded() }}
              onPress={() => activityExpanded.set(!activityExpanded())}
              hoverStyle={{ opacity: opacity.hover }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                alignSelf: "flex-start",
                gap: space[4],
                paddingVertical: space[2],
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" tone="muted" weight={weight.medium}>
                {`${activityExpanded() ? "▾" : "▸"} ${text("nextInboxRecentActivity")}`}
              </NextText>
            </View>

            <If when={activityExpanded()}>
              <View
                testID="next-inbox-recent-activity"
                style={{
                  paddingVertical: space[12],
                  paddingHorizontal: space[12],
                  borderRadius: radius.lg,
                  ...nextElevation(c()).surfaceStyle,
                  gap: space[8],
                }}
              >
                <Each of={recentTaskEntries()} key={(ev) => ev.id}>
                  {(ev) => {
                    const artRef = () => extractActivityArtifactRef(ev());
                    const who = () => {
                      const actor = ev().actor;
                      if (actor.kind === "user") return text("nextYou");
                      if (actor.kind === "agent" && actor.agentId) {
                        return host.agent(actor.agentId)?.name ?? actor.agentId;
                      }
                      return actor.kind;
                    };
                    return (
                      <If
                        when={artRef()}
                        else={
                          <View style={{ gap: space[2] }}>
                            <NextText variant="caption" tone="muted" tabular>
                              {`${who()} · ${relativeTime(ev().createdAt)}`}
                            </NextText>
                            <NextMarkdown
                              text={{ text: ev().body ?? "" }}
                              variant="small"
                              primaryRepo={primaryRepo()}
                              selectable
                            />
                          </View>
                        }
                      >
                        {(art) => (
                          <View
                            role="button"
                            onPress={() =>
                              props.onPreviewArtifact({
                                id: art().artifactId,
                                title: art().title,
                                version: art().version,
                              })
                            }
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              gap: space[8],
                              paddingVertical: space[4],
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              cursor: "pointer",
                            }}
                          >
                            <KubaiIcon name="artifact" sm />
                            <NextText
                              variant="small"
                              weight={weight.medium}
                              style={{ flex: 1 }}
                            >
                              {art().title}
                            </NextText>
                            <NextText variant="caption" tone="faint" mono>
                              {relativeTime(ev().createdAt)}
                            </NextText>
                          </View>
                        )}
                      </If>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}

function InboxRoutinePreviewBody(props: {
  item: Extract<NextInboxItem, { variant: "routine" }>;
  onReadyChange: (ready: boolean) => void;
  onOpenRoutines: (target?: RoutineDeepLink) => void;
}) {
  const c = colors();

  const routineLoad = useSubscription(() => ({
    target: `routines.${props.item.routine.id}`,
    ready: (reader) => reader.exists,
    select: (reader) => reader.list<RunView>("runs"),
  }));

  effect(() => {
    props.onReadyChange(routineLoad.status() === "ready");
  });

  const routineLatest = () => latestAttentionRun(props.item.routine);
  const routineFullRun = () => {
    const latest = routineLatest();
    if (!latest) return undefined;
    return (routineLoad.data() ?? []).find((item) => item.id === latest.id);
  };
  const routineRecent = () => recentAttentionRuns(props.item.routine, 3);

  return (
    <View testID="next-inbox-routine-controls" style={{ gap: space[12] }}>
      {/* Latest run headline stays immediately visible */}
      <If when={routineLatest()}>
        {(latest) => (
          <View style={{ ...row, gap: space[8] }}>
            <If when={latest().status === "failed"}>
              <KubaiIcon name="warning" sm />
            </If>
            <NextText
              variant="body"
              weight={weight.medium}
              tone={latest().status === "failed" ? "red" : "ink"}
            >
              {latest().status === "failed"
                ? (latest().title ?? uiText("pendingRunFailed"))
                : (latest().title ?? uiText("noReport"))}
            </NextText>
          </View>
        )}
      </If>

      {/* Gate report body and recent runs behind routines.<id> readiness */}
      <If
        when={routineLoad.status() === "ready"}
        else={
          <NextEmptyState
            testID="next-inbox-routine-load-state"
            size="card"
            load={routineLoad}
            loading={
              <NextDetailSkeleton
                label={uiText("loadingRoutine")}
                style={{ padding: 0 }}
              />
            }
            empty={{ title: uiText("loadFailedMissing") }}
          />
        }
      >
        <If when={routineFullRun()?.report ?? routineFullRun()?.error}>
          {(content) => (
            <View
              testID="next-inbox-routine-report"
              style={{
                paddingVertical: space[12],
                paddingHorizontal: space[12],
                borderRadius: radius.lg,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <NextMarkdown
                text={{ text: content() }}
                variant="small"
                selectable
              />
            </View>
          )}
        </If>

        <If when={routineRecent().length > 1}>
          <View style={{ gap: space[4] }}>
            <NextText variant="caption" tone="muted">
              {uiText("pendingRoutineReports")}
            </NextText>
            <Each of={routineRecent()} key={(item) => item.id}>
              {(runItem) => (
                <View
                  role="button"
                  onPress={() =>
                    props.onOpenRoutines({
                      routineId: props.item.routine.id,
                      runId: runItem().id,
                    })
                  }
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="muted" mono tabular>
                    {routineTime(runItem().startedAt)}
                  </NextText>
                  <NextText
                    variant="small"
                    tone={runItem().status === "failed" ? "red" : "ink"}
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {runItem().title ??
                      (runItem().status === "failed"
                        ? uiText("pendingRunFailed")
                        : uiText("noReport"))}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}

export function NextInboxPreview(props: {
  item: NextInboxItem;
  onBack?: () => void;
  onOpenTarget: (item: NextInboxItem) => void;
  onOpenTaskPage: (taskId: string) => void;
  onOpenRoutines: (target?: RoutineDeepLink) => void;
  onModalOpenChange?: (open: boolean) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const selectedOptions = signal<string[]>([]);
  const replyText = signal("");
  const lock = createSubmitLock();
  const answer = useAnswerQuestion(lock);
  const proposal = useOperationDecision(lock);
  const taskDraft = useTaskDraftSubmits(lock);
  const routineDraft = useRoutineDraftSubmits(lock);
  const markDone = useSubmit(tasksApi.mutations.update, {
    errorPolicy: "banner",
    lock,
  });
  const rerun = useSubmit(tasksApi.mutations.rerun, {
    errorPolicy: "banner",
    lock,
  });
  const seen = useSubmit(routinesApi.mutations.seen, {
    errorPolicy: "banner",
    lock,
  });
  /** Marking done is asking the host what the move stops, or the user whether to go on. */
  const checkingDone = signal(false);
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const editingDraft = signal(false);
  const taskReady = signal(false);
  const routineReady = signal(false);
  const primaryPr = signal<TaskPullRequestView | undefined>(undefined);
  const taskSharePayload = signal<
    { title: string; text: string; url?: string } | undefined
  >(undefined);
  const canShare = useShareAvailable();
  let shareTaskDockRef: ViewRef | undefined;

  const busy = () => lock.pending();

  effect(() => {
    props.onModalOpenChange?.(editingDraft() || Boolean(previewArtifact()));
  });

  const modalBlocked = () =>
    Boolean(pendingTaskRunConfirm()) ||
    editingDraft() ||
    Boolean(previewArtifact());

  const shadowSet = () => nextShadowFor(c());

  const questionSourceTargets = () => {
    if (
      props.item.variant !== "question" ||
      !props.item.conversationId ||
      !props.item.interaction.replyId
    ) {
      return [];
    }
    return [
      {
        key: `${props.item.conversationId}:${props.item.interaction.replyId}`,
        conversationId: props.item.conversationId,
        replyId: props.item.interaction.replyId,
      },
    ];
  };

  const taskItems = () =>
    props.item.variant === "review" || props.item.variant === "blocked"
      ? [props.item]
      : [];

  const routineItems = () =>
    props.item.variant === "routine" ? [props.item] : [];

  // A cached detail can report ready on mount. Only reset when changing items.
  let lastItemId = props.item.id;
  effect(() => {
    const cur = props.item;
    if (cur.id !== lastItemId) {
      lastItemId = cur.id;
      replyText.set("");
      selectedOptions.set([]);
      editingDraft.set(false);
      taskReady.set(false);
      routineReady.set(false);
      primaryPr.set(undefined);
      taskSharePayload.set(undefined);
    }
  });

  const agentName = () => {
    if (props.item.variant === "proposal") {
      return host.captain()?.name ?? "Captain";
    }
    if (props.item.variant === "routine") {
      return uiText("routines2");
    }
    if (props.item.agentId) {
      return host.agent(props.item.agentId)?.name ?? props.item.agentId;
    }
    return host.captain()?.name ?? "Captain";
  };

  const kind = () => inboxKindSpec(props.item, text, c());

  // Proposal fields
  const proposalRows = () => {
    if (props.item.variant !== "proposal") return [];
    return extractProposalFields(
      props.item.operation,
      (id) => host.agent(id)?.name,
    );
  };

  const proposalDescription = () => {
    if (props.item.variant !== "proposal") return "";
    const desc =
      props.item.operation.payload.description ??
      props.item.operation.payload.reason ??
      props.item.operation.payload.summary;
    return typeof desc === "string" ? desc.trim() : "";
  };

  const waitsOnCancelled = () =>
    props.item.variant === "blocked" &&
    isTaskWaitingOnCancelled(props.item.task);

  // Actions
  async function answerQuestion(response: InboxResponse) {
    if (props.item.variant !== "question" || busy()) return;
    await answer.run(
      { id: props.item.interaction.id, response },
      {
        onSuccess: () => {
          replyText.set("");
          selectedOptions.set([]);
        },
      },
    );
  }

  async function submitQuestion() {
    const response = buildQuestionResponse(selectedOptions(), replyText());
    if (!response) return;
    await answerQuestion(response);
  }

  async function requestMarkTaskDone() {
    if (props.item.variant !== "review") return;
    const task = props.item.task;
    const release = lock.acquire();
    if (!release) return;
    checkingDone.set(true);
    let choices: TaskRunChoices;
    try {
      const res = await confirmNextTaskMove({
        host,
        task,
        targetStatus: "done",
        targetStatusLabel: taskStatusLabel("done"),
        executorName: agentName(),
        testID: "next-inbox-done-confirm-modal",
        submitTestID: "next-inbox-done-confirm-submit",
      });
      if (!res.confirmed) return;
      choices = res.choices;
    } finally {
      checkingDone.set(false);
      release();
    }
    await markDone.run({ taskId: task.id, status: "done", ...choices });
  }

  async function requestRerunBlockedTask() {
    if (props.item.variant !== "blocked" || busy()) return;
    const task = props.item.task;
    const ok = await confirmNextTaskRerun({
      task,
      executorName: agentName(),
      testID: "next-inbox-rerun-confirm-modal",
      submitTestID: "next-inbox-rerun-confirm-submit",
    });
    if (!ok) return;
    await rerun.run({ taskId: task.id });
  }

  async function decideProposal(decision: "approve" | "reject") {
    if (props.item.variant !== "proposal") return;
    await proposal.run({ operationId: props.item.operation.id, decision });
  }

  async function confirmDraft() {
    if (props.item.variant !== "draft") return;
    await taskDraft.confirm.run(draftAsDrafted(props.item.message));
  }

  async function discardDraft() {
    if (props.item.variant !== "draft") return;
    const msg = props.item.message;
    await taskDraft.discard.run({
      conversationId: msg.conversationId,
      messageId: msg.id,
    });
  }

  async function decideRoutineDraft(submit: typeof routineDraft.discard) {
    if (props.item.variant !== "routine_draft") return;
    const { conversationId, id } = props.item.message;
    await submit.run({ conversationId, messageId: id });
  }

  async function markRoutineSeen() {
    if (props.item.variant !== "routine") return;
    await seen.run({ routineId: props.item.routine.id });
  }

  const canSubmitQuestion = () =>
    !busy() && (selectedOptions().length > 0 || replyText().trim().length > 0);

  async function handleShortcutSubmit() {
    if (modalBlocked() || busy()) return;
    switch (props.item.variant) {
      case "question":
        if (canSubmitQuestion()) await submitQuestion();
        return;
      case "proposal":
        await decideProposal("approve");
        return;
      case "review":
        if (!taskReady()) return;
        await requestMarkTaskDone();
        return;
      case "blocked":
        return;
      case "draft":
        await confirmDraft();
        return;
      case "routine_draft":
        await decideRoutineDraft(routineDraft.confirm);
        return;
      case "routine":
        if (!routineReady()) return;
        await markRoutineSeen();
    }
  }

  keymap.bind(
    Object.fromEntries(
      ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit, idx) => [
        digit,
        () => {
          if (modalBlocked() || props.item.variant !== "question") return;
          const opt = props.item.interaction.options[idx];
          if (!opt) return;
          selectedOptions.set(
            toggleQuestionOption(
              selectedOptions(),
              opt,
              props.item.interaction.multi,
            ),
          );
        },
      ]),
    ),
    { when: "notEditing" },
  );

  keymap.bind(
    "o",
    () => {
      if (modalBlocked()) return;
      const pr = primaryPr();
      if (pr?.url) void host.action(() => openUrl(pr.url));
    },
    { when: "notEditing" },
  );

  keymap.bind(
    "mod+enter",
    () => {
      if (modalBlocked()) return;
      void handleShortcutSubmit();
    },
    { when: "always" },
  );

  const dockReady = () => {
    if (props.item.variant === "review" || props.item.variant === "blocked") {
      return taskReady();
    }
    if (props.item.variant === "routine") {
      return routineReady();
    }
    return true;
  };

  const isTablet = () => {
    const width = windowSize().width;
    return width >= NEXT_PHONE_WIDTH && width < NEXT_DESKTOP_WIDTH;
  };
  // Task-origin questions rely on Open alone, even when they have a task ID.
  const taskPageId = () =>
    props.item.variant === "question" ? null : props.item.taskId;

  const phoneHeader = () =>
    Boolean(props.onBack) && windowSize().width < NEXT_PHONE_WIDTH;
  const hasTarget = () =>
    props.item.taskId ||
    props.item.conversationId ||
    props.item.routineId ||
    (props.item.variant === "proposal" && host.captainConversation()?.id);

  function renderPreviewActions(phone: boolean) {
    const iconsOnly = () =>
      phone && windowSize().width < phoneLabelWidth * fontScale();
    const buttonStyle = () => ({
      ...row,
      gap: space[4],
      height: phone ? control.touch : control.sm,
      paddingHorizontal: space[8],
      borderRadius: radius.md,
      ...(phone
        ? { minWidth: control.touch, justifyContent: "center" as const }
        : nextElevation(c()).cardStyle),
      cursor: "pointer" as const,
    });
    return (
      <>
        <If when={taskPageId()}>
          {(tid) => (
            <View
              testID="next-inbox-open-tasks-btn"
              role="button"
              focusable
              accessibilityLabel={text("nextTasksPageBtn")}
              onPress={() => props.onOpenTaskPage(tid())}
              hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
              activeStyle={
                phone ? { backgroundColor: c().selected } : undefined
              }
              focusVisibleStyle={focusRing(c())}
              style={buttonStyle()}
            >
              <If when={!iconsOnly()} else={<KubaiIcon name="tasks" />}>
                <NextText
                  variant={phone ? "small" : "caption"}
                  weight={weight.medium}
                  lines={1}
                >
                  {text("nextTasksPageBtn")}
                </NextText>
              </If>
            </View>
          )}
        </If>
        <View
          testID="next-inbox-open-btn"
          role="button"
          focusable
          accessibilityLabel={
            props.item.variant === "question" && props.item.taskId
              ? uiText("pendingOpenTask")
              : text("nextInboxOpenInChat")
          }
          onPress={() => props.onOpenTarget(props.item)}
          hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
          activeStyle={phone ? { backgroundColor: c().selected } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={buttonStyle()}
        >
          <If when={!iconsOnly()}>
            <NextText
              variant={phone ? "small" : "caption"}
              weight={weight.medium}
              lines={1}
            >
              {text("nextOpen")}
            </NextText>
          </If>
          <KubaiIcon name="external" sm={!iconsOnly()} tone="mutedInk" />
        </View>
      </>
    );
  }

  return (
    <View
      testID="next-inbox-preview"
      style={{
        ...grow,
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
      <If when={props.onBack}>
        <View
          testID="next-inbox-phone-back-bar"
          style={{
            ...row,
            justifyContent: "space-between",
            height: control.touch,
            paddingHorizontal: space[8],
            backgroundColor: c().canvas,
            borderBottomWidth: border.hair,
            borderColor: nextElevation(c()).railBorder,
            flexShrink: 0,
          }}
        >
          <View
            role="button"
            focusable
            accessibilityLabel={text("back")}
            onPress={props.onBack}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.touch,
              paddingHorizontal: space[8],
              flexShrink: 1,
              minWidth: control.touch,
              gap: space[4],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="back" sm />
            <NextText
              variant="small"
              weight={weight.medium}
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {text("pending")}
            </NextText>
          </View>
          <If when={phoneHeader() && hasTarget()}>
            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              {renderPreviewActions(true)}
            </View>
          </If>
        </View>
      </If>
      <If when={!phoneHeader() && (!taskPageId() || !isTablet())}>
        <View
          testID="next-inbox-preview-bar"
          style={{
            ...row,
            justifyContent: "flex-end",
            gap: space[8],
            height: control.touch,
            paddingHorizontal: space[20],
            borderBottomWidth: border.hair,
            borderColor: c().border,
            backgroundColor: c().canvas,
            flexShrink: 0,
          }}
        >
          {renderPreviewActions(false)}
        </View>
      </If>

      {/* Scrollable Preview Body */}
      <NextScroll
        testID="next-inbox-preview-body"
        style={{
          ...grow,
          paddingVertical: space[24],
          paddingHorizontal: space[24],
        }}
        scrollbar={false}
      >
        <View
          style={{
            maxWidth: detailMaxWidth,
            width: "100%",
            gap: space[16],
          }}
        >
          {/* Quiet Actor Eyebrow (no repeated pill box or tutorial hints) */}
          <View style={{ ...row, gap: space[8] }}>
            <InboxAvatar item={props.item} size={space[20]} />
            <NextText variant="small" weight={weight.strong}>
              {agentName()}
            </NextText>
            <NextText variant="caption" tone="faint">
              ·
            </NextText>
            <NextText
              variant="caption"
              tone={kind().tone}
              weight={weight.medium}
            >
              {kind().label}
            </NextText>
            <NextText variant="caption" tone="faint">
              ·
            </NextText>
            <NextText variant="caption" tone="faint" mono tabular>
              {relativeTime(props.item.timestamp)}
            </NextText>
          </View>

          {/* Title */}
          <NextText
            variant="body"
            weight={weight.bold}
            tracking="tight"
            style={{
              fontSize: titleFontSize,
              lineHeight: titleLineHeight,
            }}
          >
            {inboxItemTitle(props.item)}
          </NextText>

          {/* Variant 1: Agent Question */}
          <If when={props.item.variant === "question"}>
            <View
              testID="next-inbox-question-controls"
              style={{ gap: space[12] }}
            >
              <If
                when={
                  props.item.variant === "question"
                    ? props.item.interaction.context?.trim()
                    : undefined
                }
              >
                {(ctx) => (
                  <NextMarkdown
                    text={{ text: ctx() }}
                    variant="small"
                    selectable
                  />
                )}
              </If>

              {/* Conversation SourceContext (what led to this question) */}
              <Each of={questionSourceTargets()} key={(src) => src.key}>
                {(src) => (
                  <InboxQuestionSourceContext
                    conversationId={src().conversationId}
                    replyId={src().replyId}
                  />
                )}
              </Each>

              <View style={{ gap: space[8] }}>
                <Each
                  of={
                    props.item.variant === "question"
                      ? props.item.interaction.options
                      : []
                  }
                >
                  {(opt) => {
                    const active = () => selectedOptions().includes(opt());
                    return (
                      <View
                        testID={`next-inbox-opt-${opt()}`}
                        role="button"
                        focusable
                        accessibilityState={{ selected: active() }}
                        onPress={() =>
                          selectedOptions.set(
                            toggleQuestionOption(
                              selectedOptions(),
                              opt(),
                              props.item.variant === "question"
                                ? props.item.interaction.multi
                                : false,
                            ),
                          )
                        }
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[12],
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          borderRadius: radius.lg,
                          backgroundColor: active()
                            ? nextElevation(c()).cardActive
                            : nextElevation(c()).card,
                          borderWidth: border.hair,
                          borderColor: active()
                            ? c().ink
                            : nextElevation(c()).cardBorder,
                          boxShadow: active() ? [] : [...shadowSet().btn],
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="small"
                          weight={weight.medium}
                          style={{ flex: 1 }}
                        >
                          {opt()}
                        </NextText>
                        <View
                          style={{ opacity: active() ? 1 : 0, flexShrink: 0 }}
                        >
                          <KubaiIcon name="check" sm />
                        </View>
                      </View>
                    );
                  }}
                </Each>

                <Input
                  testID="next-inbox-reply-input"
                  accessibilityLabel={text("nextCustomAnswerPlaceholder")}
                  value={replyText()}
                  onChange={({ value }) => replyText.set(value)}
                  submitBehavior="submit"
                  onSubmit={() => void submitQuestion()}
                  placeholder={text("nextCustomAnswerPlaceholder")}
                  style={{
                    width: "100%",
                    height: control.lg,
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    backgroundColor: nextElevation(c()).input,
                    borderWidth: border.hair,
                    borderColor: nextElevation(c()).isDark
                      ? nextElevation(c()).cardBorder
                      : c().border,
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    fontSize: replyFontSize,
                    color: c().ink,
                    placeholderColor: c().faint,
                    caretColor: c().ink,
                  }}
                />
              </View>
            </View>
          </If>

          {/* Variant 2 & 3: Task In Review or Blocked */}
          <Each of={taskItems()} key={(it) => it.task.id}>
            {(taskItem) => (
              <InboxTaskPreviewBody
                item={taskItem()}
                agentName={agentName()}
                onReadyChange={(ready) => taskReady.set(ready)}
                onPrimaryPrChange={(pr) => primaryPr.set(pr)}
                onSharePayloadChange={(payload) =>
                  taskSharePayload.set(payload)
                }
                onPreviewArtifact={(art) => previewArtifact.set(art)}
              />
            )}
          </Each>

          {/* Variant 4: Task Draft */}
          <If
            when={
              props.item.variant === "draft" ? props.item.message : undefined
            }
          >
            {(draftMsg) => {
              const data = () => draftData(draftMsg());
              const targetStatusLabel = () =>
                draftStatus(data()) === "backlog"
                  ? text("nextStatusBacklog")
                  : text("nextStatusTodo");
              const workspaceLabel = () =>
                data().workspace === "worktree"
                  ? uiText("draftWorktree")
                  : uiText("draftLocal");
              return (
                <View
                  testID="next-inbox-draft-controls"
                  style={{ gap: space[12] }}
                >
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <NextText variant="caption" tone="muted">
                      {`${targetStatusLabel()} · ${workspaceLabel()}`}
                    </NextText>
                    <If when={data().branch}>
                      {(branch) => (
                        <View style={{ ...row, gap: space[8] }}>
                          <NextText variant="caption" tone="faint">
                            ·
                          </NextText>
                          <NextText variant="caption" tone="muted" mono>
                            {`${uiText("draftBranch")}: ${branch()}`}
                          </NextText>
                        </View>
                      )}
                    </If>
                    <If when={data().base}>
                      {(base) => (
                        <View style={{ ...row, gap: space[8] }}>
                          <NextText variant="caption" tone="faint">
                            ·
                          </NextText>
                          <NextText variant="caption" tone="muted" mono>
                            {`${uiText("draftBase")}: ${base()}`}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>

                  <If when={data().autoFailure}>
                    {(err) => (
                      <NextStatusBanner
                        tone="warning"
                        role="alert"
                        message={err()}
                      />
                    )}
                  </If>

                  <If when={data().description?.trim()}>
                    {(desc) => (
                      <View testID="next-inbox-draft-description">
                        <NextMarkdown
                          text={{ text: desc() }}
                          variant="small"
                          selectable
                        />
                      </View>
                    )}
                  </If>
                </View>
              );
            }}
          </If>

          {/* Variant 4b: Routine Draft */}
          <If
            when={
              props.item.variant === "routine_draft"
                ? props.item.message
                : undefined
            }
          >
            {(draftMsg) => {
              const data = () => routineDraftData(draftMsg());
              const scopeLabel = () => {
                const cid = data().conversationId;
                if (!cid) return uiText("autoDraftGlobalScope");
                const name = host.conversation(cid)?.name;
                return uiText("autoDraftGroupScope", { name: name ?? cid });
              };
              const whenText = () =>
                data().scheduleText || data().triggerSummary || "";
              return (
                <View
                  testID="next-inbox-routine-draft-controls"
                  style={{ gap: space[12] }}
                >
                  <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                    <View
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        backgroundColor: c().blueFill,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="blue"
                        weight={weight.strong}
                      >
                        {routineModeBadgeLabel(data().modeBadge)}
                      </NextText>
                    </View>
                    <View
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {scopeLabel()}
                      </NextText>
                    </View>
                    <If when={whenText()}>
                      <View
                        style={{
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          ...nextElevation(c()).surfaceStyle,
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono>
                          {whenText()}
                        </NextText>
                      </View>
                    </If>
                  </View>

                  <If when={data().brief?.trim()}>
                    {(desc) => (
                      <View
                        testID="next-inbox-routine-draft-brief"
                        style={{
                          paddingVertical: space[12],
                          paddingHorizontal: space[12],
                          borderRadius: radius.lg,
                          ...nextElevation(c()).surfaceStyle,
                        }}
                      >
                        <NextMarkdown
                          text={{ text: desc() }}
                          variant="small"
                          selectable
                        />
                      </View>
                    )}
                  </If>

                  <If when={(data().dryRunSteps?.length ?? 0) > 0}>
                    <View
                      testID="next-inbox-routine-draft-spine"
                      style={{
                        gap: space[8],
                        padding: space[12],
                        borderRadius: radius.lg,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="muted"
                          weight={weight.medium}
                        >
                          {uiText("autoDryRunPreviewTitle")}
                        </NextText>
                        <If when={(data().proposedWrites?.length ?? 0) > 0}>
                          <NextText variant="caption" tone="warningInk" mono>
                            {uiText("autoDraftWritesCount", {
                              count: data().proposedWrites?.length ?? 0,
                            })}
                          </NextText>
                        </If>
                      </View>
                      <PipelineSpine
                        testID="next-inbox-routine-draft-pipeline-spine"
                        idPrefix={`next-inbox-rd-${draftMsg().id}`}
                        spine={buildRoutineDraftDryRunSpine(data())}
                      />
                    </View>
                  </If>
                </View>
              );
            }}
          </If>

          {/* Variant 5: Captain Proposal */}
          <If when={props.item.variant === "proposal"}>
            <View
              testID="next-inbox-proposal-controls"
              style={{ gap: space[12] }}
            >
              <If when={proposalDescription()}>
                {(desc) => (
                  <NextMarkdown
                    text={{ text: desc() }}
                    variant="small"
                    selectable
                  />
                )}
              </If>

              <If when={proposalRows().length > 0}>
                <View
                  style={{
                    paddingVertical: space[12],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    ...nextElevation(c()).surfaceStyle,
                    gap: space[8],
                  }}
                >
                  <Each
                    of={proposalRows()}
                    key={(r) => r.key ?? r.rawKey ?? r.value}
                  >
                    {(entry) => (
                      <View
                        style={{
                          ...row,
                          alignItems: "flex-start",
                          gap: space[12],
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="muted"
                          style={{ width: proposalKeyWidth, flexShrink: 0 }}
                        >
                          {entry().key
                            ? uiText(entry().key!)
                            : (entry().rawKey ?? "")}
                        </NextText>
                        <NextText
                          variant="small"
                          tone="ink"
                          mono={entry().mono}
                          style={{ flex: 1 }}
                        >
                          {entry().value}
                        </NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* Variant 6: Routine Alert / Report */}
          <Each of={routineItems()} key={(it) => it.routine.id}>
            {(routineItem) => (
              <InboxRoutinePreviewBody
                item={routineItem()}
                onReadyChange={(ready) => routineReady.set(ready)}
                onOpenRoutines={props.onOpenRoutines}
              />
            )}
          </Each>
        </View>
      </NextScroll>

      {/* Pinned Bottom Triage Dock (single primary CTA per variant, always visible) */}
      <If when={dockReady()}>
        <View
          testID="next-inbox-triage-dock"
          style={{
            borderTopWidth: border.hair,
            borderColor: c().border,
            backgroundColor: c().canvas,
            paddingVertical: space[12],
            paddingHorizontal: space[24],
            flexShrink: 0,
          }}
        >
          <View
            style={{ maxWidth: detailMaxWidth, width: "100%", gap: space[8] }}
          >
            {/* Question dock */}
            <If when={props.item.variant === "question"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-skip-question"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("skip")}
                  accessibilityState={{
                    disabled: busy(),
                    busy: answer.busy() === "skip",
                  }}
                  onPress={() => void answerQuestion({ kind: "none" })}
                  hoverStyle={
                    busy()
                      ? undefined
                      : { backgroundColor: nextElevation(c()).cardHover }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("skip")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-submit-answer"
                  role="button"
                  focusable
                  accessibilityLabel={text("nextSubmitAnswer")}
                  accessibilityState={{
                    disabled: !canSubmitQuestion(),
                    busy: answer.busy() === "answer",
                  }}
                  onPress={() => {
                    if (canSubmitQuestion()) void submitQuestion();
                  }}
                  hoverStyle={
                    canSubmitQuestion() ? { opacity: opacity.hover } : undefined
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity: canSubmitQuestion() ? 1 : opacity.disabled,
                    cursor: canSubmitQuestion() ? "pointer" : "default",
                  }}
                >
                  <KubaiIcon name="check" sm tone="buttonInk" />
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {text("nextSubmitAnswer")}
                  </NextText>
                </View>
              </View>
            </If>

            {/* Review task dock: safe actions only (no inline rework/send-back input) */}
            <If when={props.item.variant === "review"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-mark-done"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: checkingDone() || markDone.pending(),
                  }}
                  onPress={() => void requestMarkTaskDone()}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="check" sm tone="buttonInk" />
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {text("nextInboxMarkDone")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-review-open-task"
                  role="button"
                  focusable
                  onPress={() => {
                    if (props.item.variant === "review") {
                      props.onOpenTaskPage(props.item.task.id);
                    }
                  }}
                  hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" tone="ink" weight={weight.medium}>
                    {uiText("pendingOpenTask")}
                  </NextText>
                  <KubaiIcon name="external" sm tone="mutedInk" />
                </View>

                <If when={canShare()}>
                  <View
                    ref={(node) => {
                      shareTaskDockRef = node;
                    }}
                    testID="next-inbox-share-task"
                    role="button"
                    focusable
                    accessibilityLabel={uiText("shareTask")}
                    onPress={() => {
                      if (props.item.variant !== "review") return;
                      const payload =
                        taskSharePayload() ??
                        buildTaskSharePayload({
                          number: props.item.task.number,
                          title: props.item.task.title,
                          statusLabel: taskStatusLabel(props.item.task.status),
                          primaryPrUrl: primaryPr()?.url,
                        });
                      void showShare({
                        ...payload,
                        anchor: shareTaskDockRef,
                      }).catch(() => undefined);
                    }}
                    hoverStyle={{
                      backgroundColor: nextElevation(c()).cardHover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...nextElevation(c()).cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="share" sm />
                    <NextText variant="small" tone="ink" weight={weight.medium}>
                      {uiText("share")}
                    </NextText>
                  </View>
                </If>
              </View>
            </If>

            {/* Blocked task dock: safe actions only (no inline wake/rework input) */}
            <If when={props.item.variant === "blocked"}>
              <If
                when={waitsOnCancelled()}
                else={
                  <View style={dockRow}>
                    <View
                      testID="next-inbox-blocked-open-task"
                      role="button"
                      focusable
                      onPress={() => {
                        if (props.item.variant === "blocked") {
                          props.onOpenTaskPage(props.item.task.id);
                        }
                      }}
                      hoverStyle={{ opacity: opacity.hover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        boxShadow: [...shadowSet().primary],
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {uiText("pendingOpenTask")}
                      </NextText>
                      <KubaiIcon name="external" sm tone="buttonInk" />
                    </View>

                    <View
                      testID="next-inbox-rerun"
                      role="button"
                      focusable
                      accessibilityState={{
                        disabled: busy(),
                        busy: rerun.pending(),
                      }}
                      onPress={() => void requestRerunBlockedTask()}
                      hoverStyle={
                        busy()
                          ? undefined
                          : { backgroundColor: nextElevation(c()).cardHover }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        opacity: busy() ? opacity.disabled : 1,
                        cursor: busy() ? "default" : "pointer",
                      }}
                    >
                      <KubaiIcon name="refresh" sm />
                      <NextText variant="small" weight={weight.medium}>
                        {text("nextInboxRerun")}
                      </NextText>
                    </View>

                    <If when={canShare()}>
                      <View
                        ref={(node) => {
                          shareTaskDockRef = node;
                        }}
                        testID="next-inbox-share-task"
                        role="button"
                        focusable
                        accessibilityLabel={uiText("shareTask")}
                        onPress={() => {
                          if (props.item.variant !== "blocked") return;
                          const payload =
                            taskSharePayload() ??
                            buildTaskSharePayload({
                              number: props.item.task.number,
                              title: props.item.task.title,
                              statusLabel: taskStatusLabel(
                                props.item.task.status,
                              ),
                              primaryPrUrl: primaryPr()?.url,
                            });
                          void showShare({
                            ...payload,
                            anchor: shareTaskDockRef,
                          }).catch(() => undefined);
                        }}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          ...nextElevation(c()).cardStyle,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="share" sm />
                        <NextText
                          variant="small"
                          tone="ink"
                          weight={weight.medium}
                        >
                          {uiText("share")}
                        </NextText>
                      </View>
                    </If>
                  </View>
                }
              >
                <View style={dockRow}>
                  <View
                    testID="next-inbox-decide-on-task"
                    role="button"
                    focusable
                    onPress={() => {
                      if (props.item.variant === "blocked") {
                        props.onOpenTaskPage(props.item.task.id);
                      }
                    }}
                    hoverStyle={{ opacity: opacity.hover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().button,
                      boxShadow: [...shadowSet().primary],
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {uiText("pendingDecideOnTask")}
                    </NextText>
                  </View>

                  <If when={canShare()}>
                    <View
                      ref={(node) => {
                        shareTaskDockRef = node;
                      }}
                      testID="next-inbox-share-task"
                      role="button"
                      focusable
                      accessibilityLabel={uiText("shareTask")}
                      onPress={() => {
                        if (props.item.variant !== "blocked") return;
                        const payload =
                          taskSharePayload() ??
                          buildTaskSharePayload({
                            number: props.item.task.number,
                            title: props.item.task.title,
                            statusLabel: taskStatusLabel(
                              props.item.task.status,
                            ),
                            primaryPrUrl: primaryPr()?.url,
                          });
                        void showShare({
                          ...payload,
                          anchor: shareTaskDockRef,
                        }).catch(() => undefined);
                      }}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="share" sm />
                      <NextText
                        variant="small"
                        tone="ink"
                        weight={weight.medium}
                      >
                        {uiText("share")}
                      </NextText>
                    </View>
                  </If>
                </View>
              </If>
            </If>

            {/* Draft dock */}
            <If when={props.item.variant === "draft"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-draft-confirm"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: taskDraft.confirm.pending(),
                  }}
                  onPress={() => void confirmDraft()}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity:
                      busy() && !taskDraft.confirm.pending()
                        ? opacity.disabled
                        : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <If
                    when={taskDraft.confirm.pending()}
                    else={<KubaiIcon name="check" sm tone="buttonInk" />}
                  >
                    <NextSpinner
                      tone="buttonInk"
                      testID="next-inbox-draft-confirm-spinner"
                    />
                  </If>
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {text("nextInboxConfirmTask")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-draft-edit"
                  role="button"
                  focusable
                  accessibilityState={{ disabled: busy() }}
                  onPress={() => {
                    if (!busy()) editingDraft.set(true);
                  }}
                  hoverStyle={
                    busy()
                      ? undefined
                      : { backgroundColor: nextElevation(c()).cardHover }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="pencil" sm />
                  <NextText variant="small" weight={weight.medium}>
                    {text("nextEdit")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-draft-discard"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: taskDraft.discard.pending(),
                  }}
                  onPress={() => void discardDraft()}
                  hoverStyle={
                    busy() ? undefined : { backgroundColor: c().redFill }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    opacity:
                      busy() && !taskDraft.discard.pending()
                        ? opacity.disabled
                        : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <If when={taskDraft.discard.pending()}>
                    <NextSpinner
                      tone="red"
                      testID="next-inbox-draft-discard-spinner"
                    />
                  </If>
                  <NextText variant="small" tone="red" weight={weight.medium}>
                    {text("nextDiscard")}
                  </NextText>
                </View>
              </View>
            </If>

            {/* Routine Draft dock */}
            <If when={props.item.variant === "routine_draft"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-routine-draft-confirm"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: routineDraft.confirm.pending(),
                  }}
                  onPress={() => void decideRoutineDraft(routineDraft.confirm)}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity:
                      busy() && !routineDraft.confirm.pending()
                        ? opacity.disabled
                        : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <If
                    when={routineDraft.confirm.pending()}
                    else={<KubaiIcon name="check" sm tone="buttonInk" />}
                  >
                    <NextSpinner
                      tone="buttonInk"
                      testID="next-inbox-routine-draft-confirm-spinner"
                    />
                  </If>
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("autoDraftConfirmSave")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-routine-draft-edit"
                  role="button"
                  focusable
                  accessibilityState={{ disabled: busy() }}
                  onPress={() => {
                    if (!busy()) editingDraft.set(true);
                  }}
                  hoverStyle={
                    busy()
                      ? undefined
                      : { backgroundColor: nextElevation(c()).cardHover }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="pencil" sm />
                  <NextText variant="small" weight={weight.medium}>
                    {text("nextEdit")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-routine-draft-discard"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: routineDraft.discard.pending(),
                  }}
                  onPress={() => void decideRoutineDraft(routineDraft.discard)}
                  hoverStyle={
                    busy() ? undefined : { backgroundColor: c().redFill }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    opacity:
                      busy() && !routineDraft.discard.pending()
                        ? opacity.disabled
                        : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <If when={routineDraft.discard.pending()}>
                    <NextSpinner
                      tone="red"
                      testID="next-inbox-routine-draft-discard-spinner"
                    />
                  </If>
                  <NextText variant="small" tone="red" weight={weight.medium}>
                    {text("nextDiscard")}
                  </NextText>
                </View>
              </View>
            </If>

            {/* Proposal dock */}
            <If when={props.item.variant === "proposal"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-proposal-approve"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: proposal.busy() === "approve",
                  }}
                  onPress={() => void decideProposal("approve")}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="check" sm tone="buttonInk" />
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {text("nextApprove")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-proposal-reject"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: proposal.busy() === "reject",
                  }}
                  onPress={() => void decideProposal("reject")}
                  hoverStyle={
                    busy() ? undefined : { backgroundColor: c().redFill }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <NextText variant="small" tone="red" weight={weight.medium}>
                    {text("nextReject")}
                  </NextText>
                </View>
              </View>
            </If>

            {/* Routine dock */}
            <If when={props.item.variant === "routine"}>
              <View style={dockRow}>
                <View
                  testID="next-inbox-routine-seen"
                  role="button"
                  focusable
                  accessibilityState={{
                    disabled: busy(),
                    busy: seen.pending(),
                  }}
                  onPress={() => void markRoutineSeen()}
                  hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    boxShadow: [...shadowSet().primary],
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: busy() ? "default" : "pointer",
                  }}
                >
                  <KubaiIcon name="check" sm tone="buttonInk" />
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {text("nextMarkRead")}
                  </NextText>
                </View>

                <View
                  testID="next-inbox-routine-open"
                  role="button"
                  focusable
                  onPress={() => {
                    if (props.item.variant === "routine") {
                      const latest = latestAttentionRun(props.item.routine);
                      props.onOpenRoutines(
                        latest
                          ? {
                              routineId: props.item.routine.id,
                              runId: latest.id,
                            }
                          : { routineId: props.item.routine.id },
                      );
                    }
                  }}
                  hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" tone="ink" weight={weight.medium}>
                    {text("nextInboxOpenRoutine")}
                  </NextText>
                  <KubaiIcon name="external" sm tone="mutedInk" />
                </View>
              </View>
            </If>
          </View>
        </View>
      </If>

      {/* Edit & Confirm Task Draft Modal */}
      <If
        when={
          editingDraft() && props.item.variant === "draft"
            ? props.item.message
            : undefined
        }
      >
        {(draftMsg) => (
          <NextTaskDraftModal
            draft={draftMsg()}
            initialMode="edit"
            onClose={() => editingDraft.set(false)}
          />
        )}
      </If>

      {/* Edit & Confirm Routine Draft Modal */}
      <If
        when={
          editingDraft() && props.item.variant === "routine_draft"
            ? props.item.message
            : undefined
        }
      >
        {(draftMsg) => (
          <NextRoutineDraftModal
            draft={draftMsg()}
            onClose={() => editingDraft.set(false)}
          />
        )}
      </If>

      {/* Artifact Preview Modal */}
      <If when={previewArtifact()}>
        {(art) => (
          <ArtifactPreviewModal
            artifact={{ id: art().id, title: art().title }}
            version={art().version}
            onClose={() => previewArtifact.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
