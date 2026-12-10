import type {
  BoardTaskDetail,
  InboxResponse,
  TaskActivityView,
} from "@eta/client-contracts";
import type { NextInboxItem } from "../../../shared/inbox-items";
import { effect, signal, View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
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
  CaptainBloomAvatar,
  KubaiIcon,
  NextScroll,
  NextText,
  WinkfoldAvatar,
} from "../../ui";

const previewBarHeight = 44;
const detailMaxWidth = 680;
const proposalKeyWidth = 72;
// design-value: concept v73 preview heading is 18px / 1.35
const titleFontSize = 18;
// design-value: concept v73 preview heading line-height
const titleLineHeight = 24;
// design-value: concept v73 .search-input / reply input is 12px
const replyFontSize = 12;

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
    case "proposal":
      return String(
        item.operation.payload.title ??
          item.operation.payload.name ??
          item.operation.kind.replaceAll("_", " "),
      );
    case "routine":
      return item.routine.name;
  }
}

export function inboxItemSubtitle(
  item: NextInboxItem,
  text: ReturnType<typeof useText>,
): string {
  switch (item.variant) {
    case "question":
      return item.interaction.context?.trim() || text("nextAgentQuestion");
    case "review":
      return `#${item.task.number} · ${text("nextInReview")}`;
    case "blocked": {
      const cancelled = item.task.waitingOn?.find(
        (w) => w.state === "cancelled",
      );
      if (cancelled) return `#${item.task.number} · #${cancelled.number}`;
      return `#${item.task.number} · ${item.task.runStatus === "failed" ? "run_failed" : text("nextBlocked")}`;
    }
    case "proposal":
      return item.operation.kind.replaceAll("_", " ");
    case "routine":
      return item.routine.unseenFailures
        ? `${text("nextRoutineFailure")} · ${item.routine.unseenFailures}`
        : `${text("nextRoutineReport")} · ${item.routine.unseenReports}`;
  }
}

function InboxAvatar(props: { item: NextInboxItem; size: number }) {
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
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const selectedOptions = signal<string[]>([]);
  const replyText = signal("");
  const busy = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  // Follow the task target when previewing a review or blocked task
  const taskTarget = () =>
    props.item.taskId ? `tasks.${props.item.taskId}` : undefined;
  follow(taskTarget);

  const taskDetail = () => {
    const t = taskTarget();
    return t ? host.section<BoardTaskDetail>(t, "task") : undefined;
  };
  const taskActivity = () => {
    const t = taskTarget();
    return t ? host.list<TaskActivityView>(t, "activity") : [];
  };

  let lastItemId = "";
  effect(() => {
    const cur = props.item;
    if (cur.id !== lastItemId) {
      lastItemId = cur.id;
      replyText.set("");
      if (cur.variant === "question" && cur.interaction.options.length > 0) {
        selectedOptions.set([cur.interaction.options[0]!]);
      } else {
        selectedOptions.set([]);
      }
    }
  });

  const agentName = () => {
    if (props.item.variant === "proposal") return "Captain";
    if (props.item.agentId) {
      return host.agent(props.item.agentId)?.name ?? props.item.agentId;
    }
    return "Captain";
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
      parts.push(props.item.routine.name);
    }
    parts.push(relativeTime(props.item.timestamp));
    return parts.join(" · ");
  };

  const pill = () => pillSpec(props.item, text);

  const bodyText = () => {
    const item = props.item;
    switch (item.variant) {
      case "question":
        return item.interaction.context?.trim() || "";
      case "review":
      case "blocked":
        return taskDetail()?.description?.trim() || "";
      case "proposal": {
        const desc =
          item.operation.payload.description ??
          item.operation.payload.reason ??
          item.operation.payload.summary;
        return typeof desc === "string" ? desc : "";
      }
      case "routine":
        return inboxItemSubtitle(item, text);
    }
  };

  const recentComments = () =>
    taskActivity()
      .filter((ev) => ev.kind === "comment" && ev.body)
      .slice(-3);

  const blockedError = () => {
    const detail = taskDetail();
    const failedRun = detail?.runs
      ? [...detail.runs].reverse().find((r) => r.error)
      : undefined;
    if (failedRun?.error) return failedRun.error;
    if (props.item.variant === "blocked") {
      const cancelled = props.item.task.waitingOn?.find(
        (w) => w.state === "cancelled",
      );
      if (cancelled) return `#${cancelled.number} ${cancelled.title}`;
    }
    return "";
  };

  const proposalRows = () => {
    if (props.item.variant !== "proposal") return [];
    const payload = props.item.operation.payload;
    const rows: { key: string; value: string; mono?: boolean }[] = [];
    for (const [k, v] of Object.entries(payload)) {
      if (
        v === null ||
        v === undefined ||
        k === "originConversationId" ||
        k === "description" ||
        k === "reason"
      )
        continue;
      const val = Array.isArray(v)
        ? v.join(", ")
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
      if (!val.trim()) continue;
      rows.push({
        key: k,
        value: val,
        mono: k === "path" || k === "dir" || k === "projectPath",
      });
    }
    return rows.slice(0, 6);
  };

  function toggleOption(opt: string, multi: boolean) {
    if (multi) {
      const cur = selectedOptions();
      selectedOptions.set(
        cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt],
      );
    } else {
      selectedOptions.set([opt]);
    }
  }

  async function submitQuestionSelection() {
    if (props.item.variant !== "question" || busy()) return;
    const chosen = selectedOptions();
    if (!chosen.length) return;
    busy.set(true);
    const response: InboxResponse = { kind: "selection", selections: chosen };
    await host.action(() =>
      host.call("inbox", "answer", {
        id: props.item.variant === "question" ? props.item.interaction.id : "",
        response,
      }),
    );
    busy.set(false);
  }

  async function submitQuestionFreeform() {
    if (props.item.variant !== "question" || busy()) return;
    const content = replyText().trim();
    if (!content) return;
    busy.set(true);
    const response: InboxResponse = { kind: "freeform", text: content };
    const res = await host.action(() =>
      host.call("inbox", "answer", {
        id: props.item.variant === "question" ? props.item.interaction.id : "",
        response,
      }),
    );
    if (res !== undefined) replyText.set("");
    busy.set(false);
  }

  async function markTaskDone() {
    if (props.item.variant !== "review" || busy()) return;
    const taskId = props.item.task.id;
    busy.set(true);
    await host.action(() =>
      host.optimistic(taskId, { status: "done" }, () =>
        host.call("tasks", "update", { taskId, status: "done" }),
      ),
    );
    busy.set(false);
  }

  async function sendTaskFeedback(reopenToProgress: boolean) {
    if (
      (props.item.variant !== "review" && props.item.variant !== "blocked") ||
      busy()
    )
      return;
    const content = replyText().trim();
    if (!content) return;
    const taskId = props.item.task.id;
    busy.set(true);
    const res = await host.action(async () => {
      await host.call("tasks", "comment", { taskId, body: content });
      if (reopenToProgress) {
        await host.call("tasks", "update", { taskId, status: "in_progress" });
      }
      return true;
    });
    if (res !== undefined) replyText.set("");
    busy.set(false);
  }

  async function rerunBlockedTask() {
    if (props.item.variant !== "blocked" || busy()) return;
    const taskId = props.item.task.id;
    busy.set(true);
    await host.action(() => host.call("tasks", "rerun", { taskId }));
    busy.set(false);
  }

  async function decideProposal(decision: "approve" | "reject") {
    if (props.item.variant !== "proposal" || busy()) return;
    const operationId = props.item.operation.id;
    busy.set(true);
    await host.action(() =>
      host.call("captain", "decideOperation", { operationId, decision }),
    );
    busy.set(false);
  }

  async function markRoutineSeen() {
    if (props.item.variant !== "routine" || busy()) return;
    const routineId = props.item.routine.id;
    busy.set(true);
    await host.action(() => host.call("routines", "seen", { routineId }));
    busy.set(false);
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
                hoverStyle={{ backgroundColor: c().surface }}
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

          {/* Body / Description */}
          <If when={bodyText()}>
            {(body) => (
              <NextText variant="body" tone="mutedInk">
                {body()}
              </NextText>
            )}
          </If>

          {/* Variant 1: Agent Question */}
          <If when={props.item.variant === "question"}>
            <View
              testID="next-inbox-question-controls"
              style={{ gap: space[8] }}
            >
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
                            toggleOption(
                              opt(),
                              props.item.variant === "question"
                                ? props.item.interaction.multi
                                : false,
                            )
                          }
                          hoverStyle={{ backgroundColor: c().surface }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[12],
                            paddingVertical: space[8],
                            paddingHorizontal: space[12],
                            borderRadius: radius.lg,
                            backgroundColor: c().canvas,
                            borderWidth: active() ? border.thick : border.hair,
                            borderColor: active() ? c().ink : "transparent",
                            boxShadow: active() ? [] : [...shadowSet().btn],
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="small"
                            weight={active() ? weight.strong : weight.regular}
                            style={{ flex: 1 }}
                          >
                            {opt()}
                          </NextText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <If
                  when={
                    props.item.variant === "question" &&
                    props.item.interaction.options.length > 0
                  }
                >
                  <View
                    testID="next-inbox-submit-answer"
                    role="button"
                    accessibilityLabel={text("nextSubmitAnswer")}
                    onPress={() => void submitQuestionSelection()}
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
                    <KubaiIcon name="check" sm tone="buttonInk" />
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {text("nextSubmitAnswer")}
                    </NextText>
                  </View>
                </If>

                <Input
                  testID="next-inbox-reply-input"
                  accessibilityLabel={text("nextCustomAnswerPlaceholder")}
                  value={replyText()}
                  onChange={({ value }) => replyText.set(value)}
                  submitBehavior="submit"
                  onSubmit={() => void submitQuestionFreeform()}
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

                <If when={replyText().trim().length > 0}>
                  <View
                    testID="next-inbox-send-reply"
                    role="button"
                    onPress={() => void submitQuestionFreeform()}
                    hoverStyle={{ backgroundColor: c().surface }}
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
                    <NextText variant="small" weight={weight.medium}>
                      {text("nextSend")}
                    </NextText>
                  </View>
                </If>
              </View>
            </View>
          </If>

          {/* Variant 2: Task In Review */}
          <If when={props.item.variant === "review"}>
            <View
              testID="next-inbox-review-controls"
              style={{ gap: space[12] }}
            >
              <If when={recentComments().length > 0}>
                <View
                  style={{
                    paddingVertical: space[12],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    backgroundColor: c().surface,
                    gap: space[8],
                  }}
                >
                  <NextText variant="caption" tone="faint" mono>
                    {text("nextRecentComments")}
                  </NextText>
                  <Each of={recentComments()} key={(ev) => ev.id}>
                    {(ev) => {
                      const who = () => {
                        const actor = ev().actor;
                        if (actor.kind === "user") return text("nextYou");
                        if (actor.kind === "agent" && actor.agentId)
                          return (
                            host.agent(actor.agentId)?.name ?? actor.agentId
                          );
                        return actor.kind;
                      };
                      return (
                        <NextText variant="small" tone="mutedInk">
                          {`${who()}：${ev().body ?? ""}`}
                        </NextText>
                      );
                    }}
                  </Each>
                </View>
              </If>

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <View
                  testID="next-inbox-mark-done"
                  role="button"
                  onPress={() => void markTaskDone()}
                  hoverStyle={{ backgroundColor: c().surface }}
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
                  <KubaiIcon name="check" sm />
                  <NextText variant="small" weight={weight.medium}>
                    {text("nextQuickMarkDone")}
                  </NextText>
                </View>

                <Input
                  testID="next-inbox-review-input"
                  accessibilityLabel={text("nextSendBackPlaceholder")}
                  value={replyText()}
                  onChange={({ value }) => replyText.set(value)}
                  submitBehavior="submit"
                  onSubmit={() => void sendTaskFeedback(true)}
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
                    role="button"
                    onPress={() => void sendTaskFeedback(true)}
                    hoverStyle={{ backgroundColor: c().surface }}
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
                    <NextText variant="small" weight={weight.medium}>
                      {text("nextSendBack")}
                    </NextText>
                  </View>
                </If>
              </View>
            </View>
          </If>

          {/* Variant 3: Blocked Task */}
          <If when={props.item.variant === "blocked"}>
            <View
              testID="next-inbox-blocked-controls"
              style={{ gap: space[12] }}
            >
              <If when={blockedError()}>
                {(err) => (
                  <View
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

              <View style={{ ...row, gap: space[8], paddingTop: space[4] }}>
                <View
                  testID="next-inbox-rerun"
                  role="button"
                  onPress={() => void rerunBlockedTask()}
                  hoverStyle={{ backgroundColor: c().surface }}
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
                  onSubmit={() => void sendTaskFeedback(false)}
                  placeholder={text("nextWakeExecutorPlaceholder")}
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
                    role="button"
                    onPress={() => void sendTaskFeedback(false)}
                    hoverStyle={{ backgroundColor: c().surface }}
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
                    <NextText variant="small" weight={weight.medium}>
                      {text("nextReply")}
                    </NextText>
                  </View>
                </If>
              </View>
            </View>
          </If>

          {/* Variant 4: Captain Proposal */}
          <If when={props.item.variant === "proposal"}>
            <View
              testID="next-inbox-proposal-controls"
              style={{ gap: space[12] }}
            >
              <If when={proposalRows().length > 0}>
                <View
                  style={{
                    paddingVertical: space[12],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    backgroundColor: c().surface,
                    gap: space[8],
                  }}
                >
                  <Each of={proposalRows()} key={(r) => r.key}>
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
                          {entry().key}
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
                  onPress={() => void decideProposal("approve")}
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
                  onPress={() => void decideProposal("reject")}
                  hoverStyle={{ backgroundColor: c().redFill }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    cursor: "pointer",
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
              style={{ ...row, gap: space[8], paddingTop: space[4] }}
            >
              <View
                testID="next-inbox-routine-seen"
                role="button"
                onPress={() => void markRoutineSeen()}
                hoverStyle={{ backgroundColor: c().surface }}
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
                <NextText variant="small" weight={weight.medium}>
                  {text("nextMarkRead")}
                </NextText>
              </View>
            </View>
          </If>
        </View>
      </NextScroll>
    </View>
  );
}
