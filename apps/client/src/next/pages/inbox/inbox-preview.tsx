import type {
  ArtifactView,
  BoardTaskDetail,
  InboxResponse,
  MessageView,
  RunView,
  TaskActivityView,
  TaskMoveAnswer,
  TaskMoveCause,
  TaskResults,
  TaskRunChoices,
  TimelineSection,
} from "@eta/client-contracts";
import type { NextInboxItem } from "../../../shared/inbox-items";
import { draftStatus } from "@eta/client-contracts";
import { effect, openUrl, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import {
  draftData,
  draftTitle,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import {
  buildQuestionResponse,
  extractProposalFields,
  extractPullRequests,
  extractRecentTaskActivity,
  extractTaskSummaryComment,
  isTaskWaitingOnCancelled,
  latestAttentionRun,
  proposalDisplayTitle,
  proposalKindKey,
  recentAttentionRuns,
  taskMoveNeedsConfirm,
  toggleQuestionOption,
} from "../../../shared/inbox-items";
import { routineTime } from "../../../shared/routines/schedule";
import {
  extractActivityArtifactRef,
  taskBlockReason,
} from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  ArtifactPreviewModal,
  CaptainBloomAvatar,
  KubaiIcon,
  Modal,
  NextMarkdown,
  NextScroll,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextTaskDraftModal } from "../chat/decision-cards";
import { NextSpinner } from "../chat/process-step";

const previewBarHeight = 44;
const detailMaxWidth = 680;
const proposalKeyWidth = 88;
const confirmModalWidth = 440;
const sourceContextLines = 4;
// design-value: concept v73 preview heading is 18px / 1.35
const titleFontSize = 18;
// design-value: concept v73 preview heading line-height
const titleLineHeight = 24;
// design-value: concept v73 .search-input / reply input is 12px
const replyFontSize = 12;

const moveCauseKeys = {
  run_going: "moveCauseRunGoing",
  run_queued: "moveCauseRunQueued",
  background: "moveCauseBackground",
  waiting: "moveCauseWaiting",
  run_would_start: "moveWouldStart",
  run_would_continue: "moveWouldContinue",
} as const satisfies Record<TaskMoveCause, Parameters<typeof uiText>[0]>;

export function pillSpec(
  item: NextInboxItem,
  text: ReturnType<typeof useText>,
): {
  label: string;
  bg: "selected" | "blueFill" | "redFill" | "greenFill" | "warningFill";
  tone: "mutedInk" | "blue" | "red" | "green" | "warningInk";
} {
  switch (item.variant) {
    case "question":
      return {
        label: text("nextAgentQuestion"),
        bg: "selected",
        tone: "mutedInk",
      };
    case "review":
      return { label: text("nextInReview"), bg: "blueFill", tone: "blue" };
    case "blocked":
      return { label: text("nextBlocked"), bg: "redFill", tone: "red" };
    case "draft":
      return {
        label: text("nextTaskDraft"),
        bg: "warningFill",
        tone: "warningInk",
      };
    case "proposal":
      return {
        label: text("nextCaptainProposal"),
        bg: "greenFill",
        tone: "green",
      };
    case "routine":
      return item.routine.unseenFailures
        ? {
            label: text("nextRoutineFailure"),
            bg: "warningFill",
            tone: "warningInk",
          }
        : {
            label: text("nextRoutineReport"),
            bg: "blueFill",
            tone: "blue",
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
    case "proposal":
      return proposalDisplayTitle(item.operation);
    case "routine":
      return item.routine.name;
  }
}

export function inboxItemSubtitle(
  item: NextInboxItem,
  text: ReturnType<typeof useText>,
  meta?: { agentName?: string; convName?: string },
): string {
  const join = (...parts: (string | undefined)[]) =>
    parts.filter(Boolean).join(" · ");
  switch (item.variant) {
    case "question":
      return (
        join(meta?.agentName, meta?.convName) ||
        item.interaction.context?.trim() ||
        text("nextAgentQuestion")
      );
    case "review":
      return join(
        `#${item.task.number}`,
        meta?.agentName,
        meta?.convName ?? text("nextInReview"),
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
        `#${item.task.number}`,
        meta?.agentName,
        meta?.convName ?? text("nextBlocked"),
      );
    }
    case "draft": {
      const targetStatus =
        draftStatus(draftData(item.message)) === "backlog"
          ? text("nextStatusBacklog")
          : text("nextStatusTodo");
      return join(targetStatus, meta?.agentName, meta?.convName);
    }
    case "proposal": {
      const kindKey = proposalKindKey(item.operation.kind);
      const kindLabel = kindKey
        ? uiText(kindKey)
        : item.operation.kind.replaceAll("_", " ");
      return join(kindLabel, meta?.convName);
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
    return <KubaiIcon name="routines" />;
  }
  if (props.item.variant === "proposal" || !props.item.agentId) {
    return <CaptainBloomAvatar size={props.size} />;
  }
  return (
    <WinkfoldAvatar
      seed={props.item.agentId}
      size={props.size}
      shape={props.size <= avatar.sm ? "circle" : "rounded"}
    />
  );
}

export function NextInboxPreview(props: {
  item: NextInboxItem;
  onOpenTarget: (item: NextInboxItem) => void;
  onOpenTaskPage: (taskId: string) => void;
  onOpenRoutines: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const selectedOptions = signal<string[]>([]);
  const replyText = signal("");
  const busyAction = signal("");
  const previewArtifact = signal<
    { id: string; title: string; version?: number } | undefined
  >(undefined);
  const doneConfirm = signal<TaskMoveAnswer | undefined>(undefined);
  const rerunConfirm = signal(false);
  const editingDraft = signal(false);

  const busy = () => !!busyAction();

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  // Follow task + artifacts when previewing a review or blocked task
  const taskTarget = () =>
    props.item.taskId ? `tasks.${props.item.taskId}` : undefined;
  follow(taskTarget);
  follow(() => (props.item.taskId ? "artifacts" : undefined));

  // Follow conversation timeline for question source context
  const questionConvTarget = () =>
    props.item.variant === "question" && props.item.conversationId
      ? `conversations.${props.item.conversationId}`
      : undefined;
  follow(questionConvTarget);

  // Follow routine detail runs for routine report / error body
  const routineTarget = () =>
    props.item.routineId ? `routines.${props.item.routineId}` : undefined;
  follow(routineTarget);

  const taskDetail = () => {
    const t = taskTarget();
    return t ? host.section<BoardTaskDetail>(t, "task") : undefined;
  };
  const taskActivity = () => {
    const t = taskTarget();
    return t ? host.list<TaskActivityView>(t, "activity") : [];
  };

  // Reset per-item local drafts when switching items
  let lastItemId = "";
  effect(() => {
    const cur = props.item;
    if (cur.id !== lastItemId) {
      lastItemId = cur.id;
      replyText.set("");
      selectedOptions.set([]);
      doneConfirm.set(undefined);
      rerunConfirm.set(false);
      editingDraft.set(false);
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

  const sourceLabel = () => {
    const parts: string[] = [];
    if (props.item.conversationId) {
      const conv = host.conversation(props.item.conversationId);
      if (conv?.name) parts.push(`${text("nextGroupChatPrefix")} ${conv.name}`);
    }
    if (props.item.variant === "review" || props.item.variant === "blocked") {
      parts.push(`${text("nextTaskPrefix")} #${props.item.task.number}`);
    } else if (props.item.variant === "routine") {
      const latest = latestAttentionRun(props.item.routine);
      parts.push(
        latest
          ? routineTime(latest.startedAt)
          : relativeTime(props.item.timestamp),
      );
      return parts.join(" · ");
    }
    parts.push(relativeTime(props.item.timestamp));
    return parts.join(" · ");
  };

  const pill = () => pillSpec(props.item, text);

  // Question source context (conversation messages leading up to the question)
  const questionSourceLines = () => {
    if (props.item.variant !== "question") return [];
    const target = questionConvTarget();
    const replyId = props.item.interaction.replyId;
    if (!target || !replyId) return [];
    const timeline = host.section<TimelineSection>(target, "timeline");
    const sourceMsg = timeline?.messages.find((m) => m.id === replyId);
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

  // Task summary, PRs, artifacts, recent activity, and blocked reason
  const taskSummary = () => {
    if (props.item.variant !== "review" && props.item.variant !== "blocked") {
      return undefined;
    }
    return extractTaskSummaryComment(taskActivity(), props.item.task);
  };

  const recentTaskEntries = () => {
    if (props.item.variant !== "review" && props.item.variant !== "blocked") {
      return [];
    }
    return extractRecentTaskActivity(taskActivity(), taskSummary()?.id);
  };

  const taskPulls = () => {
    if (props.item.variant !== "review" && props.item.variant !== "blocked") {
      return [];
    }
    const comments = taskActivity().filter((ev) => ev.kind === "comment");
    return extractPullRequests([
      taskSummary()?.body,
      taskDetail()?.description,
      ...comments.map((ev) => ev.body),
    ]);
  };

  const taskArtifacts = () => {
    if (props.item.variant !== "review" && props.item.variant !== "blocked") {
      return [];
    }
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

  const waitsOnCancelled = () =>
    props.item.variant === "blocked" &&
    isTaskWaitingOnCancelled(props.item.task);

  const blockedError = () => {
    if (props.item.variant !== "blocked") return "";
    return taskBlockReason(props.item.task, taskDetail()) ?? "";
  };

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

  // Routine latest run + full report/error
  const routineLatest = () =>
    props.item.variant === "routine"
      ? latestAttentionRun(props.item.routine)
      : undefined;

  const routineFullRun = () => {
    const target = routineTarget();
    const latest = routineLatest();
    if (!target || !latest) return undefined;
    return host
      .list<RunView>(target, "runs")
      .find((item) => item.id === latest.id);
  };

  const routineRecent = () =>
    props.item.variant === "routine"
      ? recentAttentionRuns(props.item.routine, 3)
      : [];

  // Actions
  async function answerQuestion(response: InboxResponse, actionKey: string) {
    if (props.item.variant !== "question" || busy()) return;
    const id = props.item.interaction.id;
    busyAction.set(actionKey);
    const res = await host.action(() =>
      host.call("inbox", "answer", { id, response }),
    );
    if (res !== undefined) {
      replyText.set("");
      selectedOptions.set([]);
    }
    busyAction.set("");
  }

  async function submitQuestion() {
    const response = buildQuestionResponse(selectedOptions(), replyText());
    if (!response) return;
    await answerQuestion(response, "answer");
  }

  async function executeMarkDone(choices: TaskRunChoices = {}) {
    if (props.item.variant !== "review" || busy()) return;
    const taskId = props.item.task.id;
    busyAction.set("done");
    const res = await host.action(() =>
      host.optimistic(taskId, { status: "done" }, () =>
        host.call("tasks", "update", { taskId, status: "done", ...choices }),
      ),
    );
    if (res !== undefined) doneConfirm.set(undefined);
    busyAction.set("");
  }

  async function requestMarkTaskDone() {
    if (props.item.variant !== "review" || busy()) return;
    const taskId = props.item.task.id;
    if (host.can("tasks.moveAnswer")) {
      busyAction.set("done-check");
      try {
        const { answer } = await host.call<{ answer: TaskMoveAnswer }>(
          "tasks",
          "moveAnswer",
          { taskId, status: "done" },
        );
        busyAction.set("");
        if (taskMoveNeedsConfirm(answer)) {
          doneConfirm.set(answer);
          return;
        }
      } catch {
        busyAction.set("");
      }
    }
    await executeMarkDone();
  }

  async function sendTaskComment() {
    if (
      (props.item.variant !== "review" && props.item.variant !== "blocked") ||
      busy()
    ) {
      return;
    }
    const content = replyText().trim();
    if (!content) return;
    const taskId = props.item.task.id;
    busyAction.set("comment");
    const res = await host.action(() =>
      host.call("tasks", "comment", {
        taskId,
        body: content,
        clientId: crypto.randomUUID(),
      }),
    );
    if (res !== undefined) replyText.set("");
    busyAction.set("");
  }

  async function executeRerunBlockedTask() {
    if (props.item.variant !== "blocked" || busy()) return;
    const taskId = props.item.task.id;
    busyAction.set("rerun");
    const res = await host.action(() =>
      host.call("tasks", "rerun", { taskId }),
    );
    if (res !== undefined) rerunConfirm.set(false);
    busyAction.set("");
  }

  async function decideProposal(decision: "approve" | "reject") {
    if (props.item.variant !== "proposal" || busy()) return;
    const operationId = props.item.operation.id;
    busyAction.set(decision);
    await host.action(() =>
      host.call("captain", "decideOperation", { operationId, decision }),
    );
    busyAction.set("");
  }

  async function confirmDraft() {
    if (props.item.variant !== "draft" || busy()) return;
    const msg = props.item.message;
    const data = draftData(msg);
    busyAction.set("confirm-draft");
    try {
      await host.action(() =>
        host.call<TaskResults["confirmDraft"]>("tasks", "confirmDraft", {
          conversationId: msg.conversationId,
          messageId: msg.id,
          edits: {
            title: draftTitle(msg),
            description: data.description ?? "",
            status: draftStatus(data),
          },
        }),
      );
    } finally {
      busyAction.set("");
    }
  }

  async function discardDraft() {
    if (props.item.variant !== "draft" || busy()) return;
    const msg = props.item.message;
    busyAction.set("discard-draft");
    try {
      await host.action(() =>
        host.call<TaskResults["discardDraft"]>("tasks", "discardDraft", {
          conversationId: msg.conversationId,
          messageId: msg.id,
        }),
      );
    } finally {
      busyAction.set("");
    }
  }

  async function markRoutineSeen() {
    if (props.item.variant !== "routine" || busy()) return;
    const routineId = props.item.routine.id;
    busyAction.set("seen");
    await host.action(() => host.call("routines", "seen", { routineId }));
    busyAction.set("");
  }

  const canSubmitQuestion = () =>
    !busy() && (selectedOptions().length > 0 || replyText().trim().length > 0);

  return (
    <View
      testID="next-inbox-preview"
      style={{
        ...grow,
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
      {/* Sticky Preview Bar with Fast Jump into Group Chat + Docked Task Sidebar */}
      <View
        testID="next-inbox-preview-bar"
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[12],
          height: previewBarHeight,
          paddingHorizontal: space[20],
          borderBottomWidth: border.hair,
          borderColor: c().border,
          backgroundColor: c().canvas,
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
          <View
            style={{
              paddingVertical: space[1],
              paddingHorizontal: space[4],
              borderRadius: radius.sm,
              backgroundColor: c().selected,
            }}
          >
            <NextText variant="caption" tone="mutedInk" mono>
              {text("nextPreview")}
            </NextText>
          </View>
          <NextText variant="caption" tone="muted" mono lines={1}>
            {sourceLabel()}
          </NextText>
        </View>

        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <View
            testID="next-inbox-open-btn"
            role="button"
            accessibilityLabel={text("nextOpen")}
            onPress={() => props.onOpenTarget(props.item)}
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
            <KubaiIcon name="external" sm tone="buttonInk" />
            <NextText variant="small" tone="buttonInk" weight={weight.strong}>
              {text("nextOpen")}
            </NextText>
          </View>

          <If when={props.item.taskId}>
            {(tid) => (
              <View
                testID="next-inbox-open-tasks-btn"
                role="button"
                accessibilityLabel={text("nextTasksPageBtn")}
                onPress={() => props.onOpenTaskPage(tid())}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().canvas,
                  boxShadow: [...shadowSet().btn],
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  {text("nextTasksPageBtn")}
                </NextText>
              </View>
            )}
          </If>
        </View>
      </View>

      {/* Scrollable Preview Body */}
      <NextScroll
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
          {/* Agent + Kind Header */}
          <View style={{ ...row, gap: space[8] }}>
            <InboxAvatar item={props.item} size={avatar.md} />
            <View style={{ gap: space[2], flex: 1, minWidth: 0 }}>
              <View style={{ ...row, gap: space[8] }}>
                <NextText variant="small" weight={weight.strong}>
                  {agentName()}
                </NextText>
                <View
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: c()[pill().bg],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={pill().tone}
                    weight={weight.strong}
                    mono
                  >
                    {pill().label}
                  </NextText>
                </View>
              </View>
              <NextText variant="caption" tone="muted" lines={1}>
                {props.item.taskId
                  ? text("nextInboxTaskHint")
                  : text("nextInboxSourceHint")}
              </NextText>
            </View>
          </View>

          {/* Title */}
          <NextText
            variant="body"
            weight={weight.bold}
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
              <If when={questionSourceLines().length > 0}>
                <View
                  testID="next-inbox-question-source"
                  style={{
                    gap: space[8],
                    paddingLeft: space[12],
                    borderLeftWidth: border.thick,
                    borderColor: c().border,
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {uiText("pendingFromConversation")}
                  </NextText>
                  <Each of={questionSourceLines()}>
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

              <If
                when={
                  props.item.variant === "question" &&
                  props.item.interaction.options.length > 0
                }
              >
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
                </View>
              </If>

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <Input
                  testID="next-inbox-reply-input"
                  accessibilityLabel={text("nextCustomAnswerPlaceholder")}
                  value={replyText()}
                  onChange={({ value }) => replyText.set(value)}
                  submitBehavior="submit"
                  onSubmit={() => void submitQuestion()}
                  placeholder={text("nextCustomAnswerPlaceholder")}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: control.md,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    fontSize: replyFontSize,
                    color: c().ink,
                    placeholderColor: c().faint,
                  }}
                />

                <View
                  testID="next-inbox-skip-question"
                  role="button"
                  accessibilityLabel={uiText("skip")}
                  accessibilityState={{
                    disabled: busy(),
                    busy: busyAction() === "skip",
                  }}
                  onPress={() => void answerQuestion({ kind: "none" }, "skip")}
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
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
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
                  accessibilityLabel={text("nextSubmitAnswer")}
                  accessibilityState={{
                    disabled: !canSubmitQuestion(),
                    busy: busyAction() === "answer",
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
            </View>
          </If>

          {/* Variant 2 & 3: Task In Review or Blocked */}
          <If
            when={
              props.item.variant === "review" ||
              props.item.variant === "blocked"
            }
          >
            <View
              testID={
                props.item.variant === "review"
                  ? "next-inbox-review-controls"
                  : "next-inbox-blocked-controls"
              }
              style={{ gap: space[12] }}
            >
              {/* Blocked reason banner */}
              <If when={props.item.variant === "blocked" && blockedError()}>
                {(err) => (
                  <View
                    testID="next-inbox-blocked-reason"
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="small" tone="red">
                      {`${text("nextBlockReason")} · ${err()}`}
                    </NextText>
                  </View>
                )}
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
                        selectable
                      />
                    )}
                  </If>
                }
              >
                {(summary) => (
                  <View
                    testID="next-inbox-task-summary"
                    style={{
                      paddingVertical: space[12],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      ...nextElevation(c()).surfaceStyle,
                      gap: space[8],
                    }}
                  >
                    <NextText variant="caption" tone="muted" mono>
                      {uiText("pendingSummaryFrom", {
                        executor: agentName(),
                        when: relativeTime(summary().createdAt),
                      })}
                    </NextText>
                    <NextMarkdown
                      text={{ text: summary().body ?? "" }}
                      variant="small"
                      selectable
                    />
                  </View>
                )}
              </If>

              {/* GitHub Pull Request links & Task Artifacts */}
              <If when={taskPulls().length + taskArtifacts().length > 0}>
                <View
                  testID="next-inbox-task-links"
                  style={{ ...row, flexWrap: "wrap", gap: space[8] }}
                >
                  <Each of={taskPulls()} key={(pr) => pr.url}>
                    {(pull) => (
                      <View
                        testID={`next-inbox-pr-${pull().number}`}
                        role="button"
                        accessibilityLabel={pull().url}
                        onPress={() =>
                          void host.action(() => openUrl(pull().url))
                        }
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
                          backgroundColor: c().canvas,
                          boxShadow: [...shadowSet().btn],
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="link" sm />
                        <NextText variant="small" weight={weight.medium} mono>
                          {uiText("pendingPullRequest", {
                            number: pull().number,
                          })}
                        </NextText>
                        <KubaiIcon name="external" sm />
                      </View>
                    )}
                  </Each>

                  <Each of={taskArtifacts()} key={(art) => art.id}>
                    {(art) => (
                      <View
                        testID={`next-inbox-artifact-${art().id}`}
                        role="button"
                        accessibilityLabel={art().title}
                        onPress={() =>
                          previewArtifact.set({
                            id: art().id,
                            title: art().title,
                            version: art().version,
                          })
                        }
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
                          backgroundColor: c().canvas,
                          boxShadow: [...shadowSet().btn],
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="artifact" sm />
                        <NextText variant="small" weight={weight.medium}>
                          {art().title}
                        </NextText>
                      </View>
                    )}
                  </Each>
                </View>
              </If>

              {/* Recent comments / artifact publications (excluding summary) */}
              <If when={recentTaskEntries().length > 0}>
                <View
                  style={{
                    paddingVertical: space[12],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    ...nextElevation(c()).surfaceStyle,
                    gap: space[8],
                  }}
                >
                  <NextText variant="caption" tone="faint" mono>
                    {text("nextRecentComments")}
                  </NextText>
                  <Each of={recentTaskEntries()} key={(ev) => ev.id}>
                    {(ev) => {
                      const artRef = () => extractActivityArtifactRef(ev());
                      const who = () => {
                        const actor = ev().actor;
                        if (actor.kind === "user") return text("nextYou");
                        if (actor.kind === "agent" && actor.agentId) {
                          return (
                            host.agent(actor.agentId)?.name ?? actor.agentId
                          );
                        }
                        return actor.kind;
                      };
                      return (
                        <If
                          when={artRef()}
                          else={
                            <View style={{ gap: space[2] }}>
                              <NextText variant="caption" tone="muted">
                                {`${who()} · ${relativeTime(ev().createdAt)}`}
                              </NextText>
                              <NextMarkdown
                                text={{ text: ev().body ?? "" }}
                                variant="small"
                                selectable
                              />
                            </View>
                          }
                        >
                          {(art) => (
                            <View
                              role="button"
                              onPress={() =>
                                previewArtifact.set({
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

              {/* Review Action Bar */}
              <If when={props.item.variant === "review"}>
                <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                  <View
                    testID="next-inbox-mark-done"
                    role="button"
                    accessibilityState={{
                      disabled: busy(),
                      busy:
                        busyAction() === "done" ||
                        busyAction() === "done-check",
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
                      {text("nextQuickMarkDone")}
                    </NextText>
                  </View>

                  <Input
                    testID="next-inbox-review-input"
                    accessibilityLabel={text("nextSendBackPlaceholder")}
                    value={replyText()}
                    onChange={({ value }) => replyText.set(value)}
                    submitBehavior="submit"
                    onSubmit={() => void sendTaskComment()}
                    placeholder={text("nextSendBackPlaceholder")}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      fontFamily: fontFamily(fonts().interface, nextSansFont),
                      fontSize: replyFontSize,
                      color: c().ink,
                      placeholderColor: c().faint,
                    }}
                  />

                  <If when={replyText().trim().length > 0}>
                    <View
                      testID="next-inbox-send-back"
                      role="button"
                      accessibilityState={{
                        disabled: busy(),
                        busy: busyAction() === "comment",
                      }}
                      onPress={() => void sendTaskComment()}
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
                        backgroundColor: c().canvas,
                        boxShadow: [...shadowSet().btn],
                        opacity: busy() ? opacity.disabled : 1,
                        cursor: busy() ? "default" : "pointer",
                      }}
                    >
                      <NextText variant="small" weight={weight.medium}>
                        {text("nextSendBack")}
                      </NextText>
                    </View>
                  </If>
                </View>
              </If>

              {/* Blocked Action Bar */}
              <If when={props.item.variant === "blocked"}>
                <If
                  when={waitsOnCancelled()}
                  else={
                    <View
                      style={{ ...row, gap: space[8], paddingTop: space[4] }}
                    >
                      <View
                        testID="next-inbox-rerun"
                        role="button"
                        accessibilityState={{
                          disabled: busy(),
                          busy: busyAction() === "rerun",
                        }}
                        onPress={() => {
                          if (!busy()) rerunConfirm.set(true);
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
                          backgroundColor: c().canvas,
                          boxShadow: [...shadowSet().btn],
                          opacity: busy() ? opacity.disabled : 1,
                          cursor: busy() ? "default" : "pointer",
                        }}
                      >
                        <KubaiIcon name="refresh" sm />
                        <NextText variant="small" weight={weight.medium}>
                          {text("nextQuickRerun")}
                        </NextText>
                      </View>

                      <Input
                        testID="next-inbox-blocked-input"
                        accessibilityLabel={text("nextWakeExecutorPlaceholder")}
                        value={replyText()}
                        onChange={({ value }) => replyText.set(value)}
                        submitBehavior="submit"
                        onSubmit={() => void sendTaskComment()}
                        placeholder={text("nextWakeExecutorPlaceholder")}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: c().canvas,
                          boxShadow: [...shadowSet().btn],
                          fontFamily: fontFamily(
                            fonts().interface,
                            nextSansFont,
                          ),
                          fontSize: replyFontSize,
                          color: c().ink,
                          placeholderColor: c().faint,
                        }}
                      />

                      <If when={replyText().trim().length > 0}>
                        <View
                          testID="next-inbox-blocked-reply"
                          role="button"
                          accessibilityState={{
                            disabled: busy(),
                            busy: busyAction() === "comment",
                          }}
                          onPress={() => void sendTaskComment()}
                          hoverStyle={
                            busy()
                              ? undefined
                              : {
                                  backgroundColor: nextElevation(c()).cardHover,
                                }
                          }
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                            opacity: busy() ? opacity.disabled : 1,
                            cursor: busy() ? "default" : "pointer",
                          }}
                        >
                          <NextText variant="small" weight={weight.medium}>
                            {text("nextReply")}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  }
                >
                  <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                    <View
                      testID="next-inbox-decide-on-task"
                      role="button"
                      onPress={() => {
                        if (props.item.taskId) {
                          props.onOpenTaskPage(props.item.taskId);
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
                  </View>
                </If>
              </If>
            </View>
          </If>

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
                    <View
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <NextText variant="caption" tone="mutedInk">
                        {`${text("nextInitialStatus")}: ${targetStatusLabel()}`}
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
                        {workspaceLabel()}
                      </NextText>
                    </View>
                    <If when={data().base}>
                      {(base) => (
                        <View
                          style={{
                            paddingVertical: space[2],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            ...nextElevation(c()).surfaceStyle,
                          }}
                        >
                          <NextText variant="caption" tone="muted" mono>
                            {`${uiText("draftBase")}: ${base()}`}
                          </NextText>
                        </View>
                      )}
                    </If>
                  </View>

                  <If when={data().autoFailure}>
                    {(err) => (
                      <View
                        style={{
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          borderRadius: radius.lg,
                          backgroundColor: c().warningFill,
                        }}
                      >
                        <NextText variant="small" tone="warningInk">
                          {err()}
                        </NextText>
                      </View>
                    )}
                  </If>

                  <If when={data().description?.trim()}>
                    {(desc) => (
                      <View
                        testID="next-inbox-draft-description"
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

                  <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                    <View
                      testID="next-inbox-draft-confirm"
                      role="button"
                      accessibilityState={{
                        disabled: busy(),
                        busy: busyAction() === "confirm-draft",
                      }}
                      onPress={() => void confirmDraft()}
                      hoverStyle={
                        busy() ? undefined : { opacity: opacity.hover }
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
                        opacity:
                          busy() && busyAction() !== "confirm-draft"
                            ? opacity.disabled
                            : 1,
                        cursor: busy() ? "default" : "pointer",
                      }}
                    >
                      <If
                        when={busyAction() === "confirm-draft"}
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
                        {text("nextConfirm")}
                      </NextText>
                    </View>
                    <View
                      testID="next-inbox-draft-edit"
                      role="button"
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
                        backgroundColor: c().canvas,
                        boxShadow: [...shadowSet().btn],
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
                      accessibilityState={{
                        disabled: busy(),
                        busy: busyAction() === "discard-draft",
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
                          busy() && busyAction() !== "discard-draft"
                            ? opacity.disabled
                            : 1,
                        cursor: busy() ? "default" : "pointer",
                      }}
                    >
                      <If when={busyAction() === "discard-draft"}>
                        <NextSpinner
                          tone="red"
                          testID="next-inbox-draft-discard-spinner"
                        />
                      </If>
                      <NextText
                        variant="small"
                        tone="red"
                        weight={weight.medium}
                      >
                        {text("nextDiscard")}
                      </NextText>
                    </View>
                  </View>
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

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <View
                  testID="next-inbox-proposal-approve"
                  role="button"
                  accessibilityState={{
                    disabled: busy(),
                    busy: busyAction() === "approve",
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
                  accessibilityState={{
                    disabled: busy(),
                    busy: busyAction() === "reject",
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
            </View>
          </If>

          {/* Variant 5: Routine Alert / Report */}
          <If when={props.item.variant === "routine"}>
            <View
              testID="next-inbox-routine-controls"
              style={{ gap: space[12] }}
            >
              {/* Latest run headline */}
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

              {/* Full Markdown report or error from routines.<id> subscription */}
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

              {/* Recent runs list when multiple reports/failures exist */}
              <If when={routineRecent().length > 1}>
                <View style={{ gap: space[4] }}>
                  <NextText variant="caption" tone="muted">
                    {uiText("pendingRoutineReports")}
                  </NextText>
                  <Each of={routineRecent()} key={(item) => item.id}>
                    {(runItem) => (
                      <View
                        role="button"
                        onPress={() => props.onOpenRoutines()}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        style={{
                          ...row,
                          gap: space[8],
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono>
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

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <View
                  testID="next-inbox-routine-seen"
                  role="button"
                  accessibilityState={{
                    disabled: busy(),
                    busy: busyAction() === "seen",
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
              </View>
            </View>
          </If>
        </View>
      </NextScroll>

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

      {/* Confirm Mark Done when active runs would be stopped */}
      <If when={doneConfirm() && props.item.variant === "review"}>
        <Modal
          testID="next-inbox-done-confirm-modal"
          title={uiText("moveTaskTitle", {
            number:
              props.item.variant === "review" ? props.item.task.number : 0,
            status: taskStatusLabel("done"),
          })}
          width={confirmModalWidth}
          onClose={() => doneConfirm.set(undefined)}
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {uiText("moveStops")}
            </NextText>
            <View style={{ gap: space[4] }}>
              <Each of={doneConfirm()?.causes ?? []} key={(cause) => cause}>
                {(cause) => (
                  <NextText variant="small">
                    {`· ${uiText(moveCauseKeys[cause()], { agent: agentName() })}`}
                  </NextText>
                )}
              </Each>
            </View>
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                gap: space[8],
                paddingTop: space[8],
              }}
            >
              <View
                role="button"
                onPress={() => doneConfirm.set(undefined)}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="mutedInk">
                  {text("nextCancel")}
                </NextText>
              </View>
              <View
                testID="next-inbox-done-confirm-submit"
                role="button"
                onPress={() => void executeMarkDone({})}
                hoverStyle={{ opacity: opacity.hover }}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().red,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("moveAndStop")}
                </NextText>
              </View>
            </View>
          </View>
        </Modal>
      </If>

      {/* Confirm Rerun (forgets executor session) */}
      <If when={rerunConfirm() && props.item.variant === "blocked"}>
        <Modal
          testID="next-inbox-rerun-confirm-modal"
          title={uiText("rerunTitle", {
            number:
              props.item.variant === "blocked" ? props.item.task.number : 0,
          })}
          width={confirmModalWidth}
          onClose={() => rerunConfirm.set(false)}
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {uiText("rerunBody", { agent: agentName() })}
            </NextText>
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                gap: space[8],
                paddingTop: space[8],
              }}
            >
              <View
                role="button"
                onPress={() => rerunConfirm.set(false)}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" tone="mutedInk">
                  {text("nextCancel")}
                </NextText>
              </View>
              <View
                testID="next-inbox-rerun-confirm-submit"
                role="button"
                onPress={() => void executeRerunBlockedTask()}
                hoverStyle={{ opacity: opacity.hover }}
                style={{
                  ...row,
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().red,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="small"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {uiText("rerun")}
                </NextText>
              </View>
            </View>
          </View>
        </Modal>
      </If>
    </View>
  );
}
