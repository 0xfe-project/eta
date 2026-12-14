import type {
  CaptainOperationStatus,
  CaptainOperationView,
  InboxResponse,
  InteractionStatus,
  InteractionView,
  MessageView,
  TaskDraftStatus,
  TaskResults,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type {
  PendingChatDecision,
  PendingDecisionKind,
} from "../../../shared/chat-decisions";
import { draftStatus } from "@eta/client-contracts";
import { batch, effect, signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { chatMaxWidth } from "../../../shared/appearance-types";
import { draftData, draftTitle } from "../../../shared/chat-helpers";
import {
  buildQuestionResponse,
  extractProposalFields,
  proposalDisplayTitle,
  proposalKindKey,
  toggleQuestionOption,
} from "../../../shared/inbox-items";
import { messageTime } from "../../../shared/message-time";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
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
  Modal,
  NextMarkdown,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
import { NextSpinner } from "./process-step";

const proposalKeyWidth = 88;
const draftModalDescriptionMinHeight = 144;
const draftModalPreviewMaxHeight = 280;

type PillTone = "mutedInk" | "blue" | "red" | "green" | "warningInk";
type PillBg = "selected" | "blueFill" | "redFill" | "greenFill" | "warningFill";

function StatusPill(props: { label: string; bg: PillBg; tone: PillTone }) {
  const c = colors();
  return (
    <View
      style={{
        paddingVertical: space[1],
        paddingHorizontal: space[4],
        borderRadius: radius.sm,
        backgroundColor: c()[props.bg],
        flexShrink: 0,
      }}
    >
      <NextText variant="caption" tone={props.tone} weight={weight.strong} mono>
        {props.label}
      </NextText>
    </View>
  );
}

function proposalStatusSpec(
  status: CaptainOperationStatus,
  text: ReturnType<typeof useText>,
): { label: string; bg: PillBg; tone: PillTone } {
  switch (status) {
    case "pending":
      return {
        label: text("nextDraftPending"),
        bg: "warningFill",
        tone: "warningInk",
      };
    case "approved":
      return {
        label: uiText("proposalApproved"),
        bg: "greenFill",
        tone: "green",
      };
    case "applied":
      return {
        label: text("nextProposalExecuted"),
        bg: "greenFill",
        tone: "green",
      };
    case "rejected":
      return {
        label: uiText("proposalRejected"),
        bg: "selected",
        tone: "mutedInk",
      };
    case "failed":
      return {
        label: uiText("proposalFailed"),
        bg: "redFill",
        tone: "red",
      };
    case "expired":
      return {
        label: uiText("proposalExpired"),
        bg: "selected",
        tone: "mutedInk",
      };
  }
}

function questionStatusSpec(
  status: InteractionStatus,
  text: ReturnType<typeof useText>,
): { label: string; bg: PillBg; tone: PillTone } {
  switch (status) {
    case "pending":
      return {
        label: text("nextDraftPending"),
        bg: "warningFill",
        tone: "warningInk",
      };
    case "answered":
      return {
        label: text("nextQuestionAnswered"),
        bg: "greenFill",
        tone: "green",
      };
    case "canceled":
      return {
        label: text("nextQuestionSkipped"),
        bg: "selected",
        tone: "mutedInk",
      };
    case "expired":
      return {
        label: uiText("proposalExpired"),
        bg: "selected",
        tone: "mutedInk",
      };
  }
}

function formatInteractionAnswer(
  answer: InboxResponse | null,
  status: InteractionStatus,
  text: ReturnType<typeof useText>,
): string {
  if (!answer || answer.kind === "none") {
    return status === "expired"
      ? uiText("proposalExpired")
      : text("nextQuestionSkipped");
  }
  if (answer.kind === "selection") {
    const joined = answer.selections.join(", ");
    return answer.comment?.trim()
      ? `${joined} · ${answer.comment.trim()}`
      : joined;
  }
  return answer.text;
}

/**
 * Inline Captain proposal card rendered directly in `NextMessageStream` (both Group Chat and
 * Captain Chat) for `kind: "system"` proposal rows (`captainProposalOf`) and unattached
 * stream-tail pending proposals.
 */
export function NextProposalCard(props: {
  operation: CaptainOperationView;
  time?: string;
  action?: JSX.Element;
  highlighted?: boolean;
  highlightId?: string;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const busy = signal<"" | "approve" | "reject">("");

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const kindLabel = () => {
    const key = proposalKindKey(props.operation.kind);
    return key ? uiText(key) : props.operation.kind.replaceAll("_", " ");
  };
  const statusPill = () => proposalStatusSpec(props.operation.status, text);
  const fields = () =>
    extractProposalFields(props.operation, (id) => host.agent(id)?.name);
  const description = () => {
    const raw =
      props.operation.payload.description ??
      props.operation.payload.reason ??
      props.operation.payload.summary;
    return typeof raw === "string" ? raw.trim() : "";
  };
  const canDecide = () =>
    props.operation.status === "pending" && props.operation.requiresApproval;

  async function decide(decision: "approve" | "reject") {
    if (busy() || !canDecide()) return;
    busy.set(decision);
    await host.action(() =>
      host.call("captain", "decideOperation", {
        operationId: props.operation.id,
        decision,
      }),
    );
    busy.set("");
  }

  return (
    <View
      testID={`next-proposal-card-${props.operation.id}`}
      style={{
        position: "relative",
        padding: space[16],
        borderRadius: radius.lg,
        gap: space[12],
        ...nextElevation(c()).cardStyle,
        ...(props.highlighted
          ? {
              borderWidth: border.thick,
              borderColor: c().blue,
            }
          : {}),
      }}
    >
      <If when={props.highlighted}>
        <View
          testID={`next-jump-highlight-${props.highlightId ?? `p:${props.operation.id}`}`}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            pointerEvents: "none",
          }}
        />
      </If>

      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <CaptainBloomAvatar size={avatar.md} />
          <NextText variant="small" weight={weight.strong}>
            {text("nextCaptainProposal")}
          </NextText>
          <StatusPill label={kindLabel()} bg="selected" tone="mutedInk" />
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <StatusPill
            label={statusPill().label}
            bg={statusPill().bg}
            tone={statusPill().tone}
          />
          {props.action}
          <If when={props.time}>
            {(t) => (
              <NextText variant="caption" tone="faint" mono tabular>
                {t()}
              </NextText>
            )}
          </If>
        </View>
      </View>

      <NextText variant="body" weight={weight.strong}>
        {proposalDisplayTitle(props.operation)}
      </NextText>

      <If when={description()}>
        {(desc) => (
          <NextMarkdown text={{ text: desc() }} variant="small" selectable />
        )}
      </If>

      <If when={fields().length > 0}>
        <View
          style={{
            paddingVertical: space[8],
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            ...nextElevation(c()).surfaceStyle,
            gap: space[8],
          }}
        >
          <Each of={fields()} key={(r) => r.key ?? r.rawKey ?? r.value}>
            {(entry) => (
              <View
                style={{
                  ...row,
                  alignItems: "flex-start",
                  gap: space[12],
                }}
              >
                <NextText
                  variant="caption"
                  tone="muted"
                  style={{ width: proposalKeyWidth, flexShrink: 0 }}
                >
                  {entry().key ? uiText(entry().key!) : (entry().rawKey ?? "")}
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

      <If when={props.operation.status === "failed" && props.operation.error}>
        {(err) => (
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
            }}
          >
            <NextText variant="small" tone="red">
              {err()}
            </NextText>
          </View>
        )}
      </If>

      <If when={canDecide()}>
        <View style={{ ...row, gap: space[8] }}>
          <View
            testID={`next-proposal-approve-${props.operation.id}`}
            role="button"
            accessibilityLabel={text("nextApprove")}
            accessibilityState={{
              disabled: Boolean(busy()),
              busy: busy() === "approve",
            }}
            onPress={() => void decide("approve")}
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
            <NextText variant="small" tone="buttonInk" weight={weight.strong}>
              {text("nextApprove")}
            </NextText>
          </View>
          <View
            testID={`next-proposal-reject-${props.operation.id}`}
            role="button"
            accessibilityLabel={text("nextReject")}
            accessibilityState={{
              disabled: Boolean(busy()),
              busy: busy() === "reject",
            }}
            onPress={() => void decide("reject")}
            hoverStyle={busy() ? undefined : { backgroundColor: c().redFill }}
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
    </View>
  );
}

/**
 * Inline `ask_user` interaction card rendered directly inside `NextMessageStream` (attached to
 * its `replyId` turn or rendered at the stream tail when unattached).
 */
export function NextQuestionCard(props: {
  interaction: InteractionView;
  showAgentHeader?: boolean;
  highlighted?: boolean;
  highlightId?: string;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const type = textFaces();

  const selected = signal<string[]>([]);
  const reply = signal("");
  const busy = signal<"" | "skip" | "answer">("");

  let lastId = props.interaction.id;
  effect(() => {
    const id = props.interaction.id;
    if (id !== lastId) {
      lastId = id;
      selected.set([]);
      reply.set("");
      busy.set("");
    }
  });

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const isPending = () => props.interaction.status === "pending";
  const canSubmit = () =>
    isPending() &&
    !busy() &&
    (selected().length > 0 || reply().trim().length > 0);
  const statusPill = () => questionStatusSpec(props.interaction.status, text);

  const agent = () => host.agent(props.interaction.agentId);
  const agentDisplayName = () =>
    agent()?.name ??
    (agent()?.systemRole === "captain" ? "Captain" : text("nextAgentQuestion"));

  async function sendAnswer(response: InboxResponse, kind: "skip" | "answer") {
    if (busy() || !isPending()) return;
    busy.set(kind);
    const res = await host.action(() =>
      host.call("inbox", "answer", { id: props.interaction.id, response }),
    );
    if (res !== undefined) {
      selected.set([]);
      reply.set("");
    }
    busy.set("");
  }

  function submit() {
    const response = buildQuestionResponse(selected(), reply());
    if (!response) return;
    void sendAnswer(response, "answer");
  }

  return (
    <View
      testID={`next-question-card-${props.interaction.id}`}
      style={{
        position: "relative",
        padding: space[12],
        borderRadius: radius.lg,
        gap: space[12],
        ...nextElevation(c()).cardStyle,
        ...(props.highlighted
          ? {
              borderWidth: border.thick,
              borderColor: c().blue,
            }
          : {}),
      }}
    >
      <If when={props.highlighted}>
        <View
          testID={`next-jump-highlight-${props.highlightId ?? `q:${props.interaction.id}`}`}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            pointerEvents: "none",
          }}
        />
      </If>

      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <If when={props.showAgentHeader}>
            <If
              when={
                !props.interaction.agentId || agent()?.systemRole === "captain"
              }
              else={
                <WinkfoldAvatar
                  id={props.interaction.agentId}
                  seed={props.interaction.agentId ? undefined : "question"}
                  size={avatar.sm}
                  shape="circle"
                />
              }
            >
              <CaptainBloomAvatar size={avatar.sm} />
            </If>
            <If when={agent()?.name}>
              {(name) => (
                <NextText variant="small" weight={weight.strong} lines={1}>
                  {name()}
                </NextText>
              )}
            </If>
          </If>
          <StatusPill
            label={text("nextAgentQuestion")}
            bg="blueFill"
            tone="blue"
          />
          <If when={isPending() && props.interaction.multi}>
            <StatusPill
              label={text("nextMultiSelect")}
              bg="selected"
              tone="mutedInk"
            />
          </If>
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <StatusPill
            label={statusPill().label}
            bg={statusPill().bg}
            tone={statusPill().tone}
          />
          <If when={props.showAgentHeader}>
            <NextText variant="caption" tone="faint" mono tabular>
              {messageTime(props.interaction.createdAt, false)}
            </NextText>
          </If>
        </View>
      </View>

      <NextText variant="small" weight={weight.strong}>
        {props.interaction.prompt}
      </NextText>

      <If when={props.interaction.context?.trim()}>
        {(ctx) => (
          <NextMarkdown text={{ text: ctx() }} variant="small" selectable />
        )}
      </If>

      <If
        when={isPending()}
        else={
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <NextText variant="small" tone="mutedInk">
              {formatInteractionAnswer(
                props.interaction.answer,
                props.interaction.status,
                text,
              )}
            </NextText>
          </View>
        }
      >
        <View style={{ gap: space[8] }}>
          <If when={props.interaction.options.length > 0}>
            <View style={{ gap: space[4] }}>
              <Each of={props.interaction.options}>
                {(opt) => {
                  const active = () => selected().includes(opt());
                  return (
                    <View
                      testID={`next-question-opt-${props.interaction.id}-${opt()}`}
                      role="button"
                      accessibilityLabel={opt()}
                      accessibilityState={{ selected: active() }}
                      onPress={() =>
                        selected.set(
                          toggleQuestionOption(
                            selected(),
                            opt(),
                            props.interaction.multi,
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
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: active()
                          ? nextElevation(c()).cardActive
                          : nextElevation(c()).recessed,
                        borderWidth: active() ? border.thick : border.hair,
                        borderColor: active()
                          ? c().ink
                          : nextElevation(c()).surfaceBorder,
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
                      <If when={active()}>
                        <KubaiIcon name="check" sm />
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          <View
            onKeyDown={(e) => {
              if (
                (e.modifiers.platform || e.modifiers.control) &&
                e.key === "Enter"
              ) {
                submit();
              }
            }}
            style={{ ...row, gap: space[8] }}
          >
            <Input
              testID={`next-question-input-${props.interaction.id}`}
              accessibilityLabel={
                props.showAgentHeader
                  ? `${agentDisplayName()}: ${text("nextCustomAnswerPlaceholder")}`
                  : text("nextCustomAnswerPlaceholder")
              }
              value={reply()}
              onChange={({ value }) => reply.set(value)}
              submitBehavior="submit"
              onSubmit={submit}
              placeholder={text("nextCustomAnswerPlaceholder")}
              style={{
                flex: 1,
                minWidth: 0,
                height: control.md,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: nextElevation(c()).input,
                ...(nextElevation(c()).isDark
                  ? {
                      borderWidth: border.hair,
                      borderColor: nextElevation(c()).cardBorder,
                    }
                  : { boxShadow: [...shadowSet().btn] }),
                fontFamily: fontFamily(fonts().interface, nextSansFont),
                ...textStyle(type("small")),
                color: c().ink,
                placeholderColor: c().faint,
              }}
            />

            <View
              testID={`next-question-skip-${props.interaction.id}`}
              role="button"
              accessibilityLabel={uiText("skip")}
              accessibilityState={{
                disabled: Boolean(busy()),
                busy: busy() === "skip",
              }}
              onPress={() => void sendAnswer({ kind: "none" }, "skip")}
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
              <NextText variant="small" tone="mutedInk" weight={weight.medium}>
                {uiText("skip")}
              </NextText>
            </View>

            <View
              testID={`next-question-submit-${props.interaction.id}`}
              role="button"
              accessibilityLabel={text("nextSubmitAnswer")}
              accessibilityState={{
                disabled: !canSubmit(),
                busy: busy() === "answer",
              }}
              onPress={submit}
              hoverStyle={canSubmit() ? { opacity: opacity.hover } : undefined}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: canSubmit() ? c().button : c().selected,
                ...(canSubmit() ? { boxShadow: [...shadowSet().primary] } : {}),
                opacity: canSubmit() ? 1 : opacity.disabled,
                cursor: canSubmit() ? "pointer" : "default",
              }}
            >
              <KubaiIcon
                name="check"
                sm
                tone={canSubmit() ? "buttonInk" : "muted"}
              />
              <NextText
                variant="small"
                tone={canSubmit() ? "buttonInk" : "muted"}
                weight={weight.strong}
              >
                {text("nextSubmitAnswer")}
              </NextText>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}

/**
 * Edit & Confirm modal for `task_draft` cards across Message Stream and Pending / Inbox.
 * Allows inspecting/editing title, Markdown description (Edit / Preview), and target status (`todo`/`backlog`).
 */
export function NextTaskDraftModal(props: {
  draft: MessageView;
  initialMode?: "edit" | "preview";
  onClose: () => void;
  onUpdated?: (message: MessageView) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const type = textFaces();

  const data = () => draftData(props.draft);
  const title = signal(draftTitle(props.draft));
  const description = signal(data().description ?? "");
  const status = signal<TaskDraftStatus>(draftStatus(data()));
  const descMode = signal<"edit" | "preview">(props.initialMode ?? "edit");
  const busy = signal<"" | "confirm" | "discard">("");

  let lastKey = `${props.draft.id}:${props.draft.revision}`;
  effect(() => {
    const key = `${props.draft.id}:${props.draft.revision}`;
    if (key !== lastKey) {
      lastKey = key;
      const next = draftData(props.draft);
      title.set(draftTitle(props.draft));
      description.set(next.description ?? "");
      status.set(draftStatus(next));
      busy.set("");
    }
  });

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const assigneeId = () => data().assignee ?? props.draft.agentId;
  const assigneeName = () =>
    assigneeId()
      ? (host.agent(assigneeId())?.name ?? assigneeId()!)
      : text("nextUnassigned");
  const workspaceLabel = () =>
    data().workspace === "worktree"
      ? uiText("draftWorktree")
      : uiText("draftLocal");
  const isDecidable = () =>
    props.draft.kind === "task_draft" && data().discarded !== true;
  const canConfirm = () =>
    isDecidable() && !busy() && title().trim().length > 0;
  const showPrimaryConfirm = () => canConfirm() || busy() === "confirm";

  async function confirm() {
    if (!canConfirm()) return;
    busy.set("confirm");
    try {
      const res = await host.action(() =>
        host.call<TaskResults["confirmDraft"]>("tasks", "confirmDraft", {
          conversationId: props.draft.conversationId,
          messageId: props.draft.id,
          edits: {
            title: title().trim(),
            description: description(),
            status: status(),
          },
        }),
      );
      batch(() => {
        busy.set("");
        if (res !== undefined) {
          const settled =
            res.message &&
            res.task?.assigneeAgentId &&
            res.message.data?.assigneeAgentId === undefined
              ? {
                  ...res.message,
                  data: {
                    ...res.message.data,
                    assigneeAgentId: res.task.assigneeAgentId,
                  },
                }
              : res.message;
          if (settled) props.onUpdated?.(settled);
          props.onClose();
        }
      });
    } finally {
      if (busy() !== "") busy.set("");
    }
  }

  async function discard() {
    if (!isDecidable() || busy()) return;
    busy.set("discard");
    try {
      const res = await host.action(() =>
        host.call<TaskResults["discardDraft"]>("tasks", "discardDraft", {
          conversationId: props.draft.conversationId,
          messageId: props.draft.id,
        }),
      );
      batch(() => {
        busy.set("");
        if (res !== undefined) {
          if (res.message) props.onUpdated?.(res.message);
          props.onClose();
        }
      });
    } finally {
      if (busy() !== "") busy.set("");
    }
  }

  return (
    <Modal
      testID="next-task-draft-modal"
      title={uiText("draftConfirmTitle")}
      subtitle={uiText("draftConfirmHint")}
      onClose={props.onClose}
      footer={
        <>
          <If when={isDecidable()} else={<View />}>
            <View
              testID="next-draft-modal-discard"
              role="button"
              accessibilityLabel={text("nextDiscard")}
              accessibilityState={{
                disabled: Boolean(busy()),
                busy: busy() === "discard",
              }}
              onPress={() => void discard()}
              hoverStyle={busy() ? undefined : { backgroundColor: c().redFill }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                opacity: busy() && busy() !== "discard" ? opacity.disabled : 1,
                cursor: busy() ? "default" : "pointer",
              }}
            >
              <If when={busy() === "discard"}>
                <NextSpinner
                  tone="red"
                  testID="next-draft-modal-discard-spinner"
                />
              </If>
              <NextText variant="small" tone="red" weight={weight.medium}>
                {text("nextDiscard")}
              </NextText>
            </View>
          </If>

          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-draft-modal-cancel"
              role="button"
              accessibilityLabel={text("nextCancel")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
              focusVisibleStyle={focusRing(c())}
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
            <If when={isDecidable()}>
              <View
                testID="next-draft-modal-confirm"
                role="button"
                accessibilityLabel={text("nextConfirm")}
                accessibilityState={{
                  disabled: !canConfirm(),
                  busy: busy() === "confirm",
                }}
                onPress={() => void confirm()}
                hoverStyle={
                  canConfirm() ? { opacity: opacity.hover } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: showPrimaryConfirm()
                    ? c().button
                    : c().selected,
                  ...(showPrimaryConfirm()
                    ? { boxShadow: [...shadowSet().primary] }
                    : {}),
                  opacity: showPrimaryConfirm() ? 1 : opacity.disabled,
                  cursor: canConfirm() ? "pointer" : "default",
                }}
              >
                <If
                  when={busy() === "confirm"}
                  else={
                    <KubaiIcon
                      name="check"
                      sm
                      tone={showPrimaryConfirm() ? "buttonInk" : "muted"}
                    />
                  }
                >
                  <NextSpinner
                    tone="buttonInk"
                    testID="next-draft-modal-confirm-spinner"
                  />
                </If>
                <NextText
                  variant="small"
                  tone={showPrimaryConfirm() ? "buttonInk" : "muted"}
                  weight={weight.strong}
                >
                  {text("nextConfirm")}
                </NextText>
              </View>
            </If>
          </View>
        </>
      }
    >
      <View style={{ gap: space[12] }}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
          <View
            style={{
              ...row,
              gap: space[4],
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.sm,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <If when={assigneeId()}>
              {(aid) => (
                <WinkfoldAvatar id={aid()} size={avatar.sm} shape="circle" />
              )}
            </If>
            <NextText variant="caption" tone="mutedInk">
              {assigneeName()}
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
                borderRadius: radius.md,
                backgroundColor: c().warningFill,
              }}
            >
              <NextText variant="small" tone="warningInk">
                {err()}
              </NextText>
            </View>
          )}
        </If>

        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextTitle")}
          </NextText>
          <Input
            testID="next-draft-modal-title"
            accessibilityLabel={text("nextTitle")}
            value={title()}
            onChange={({ value }) => title.set(value)}
            placeholder={text("nextTaskTitlePlaceholder")}
            readonly={!isDecidable()}
            style={{
              height: control.lg,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: nextElevation(c()).input,
              ...(nextElevation(c()).isDark
                ? {
                    borderWidth: border.hair,
                    borderColor: nextElevation(c()).cardBorder,
                  }
                : { boxShadow: [...shadowSet().btn] }),
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              ...textStyle(type("small")),
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>

        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextInitialStatus")}
          </NextText>
          <SegControl<TaskDraftStatus>
            testID="next-draft-modal-status"
            value={status()}
            options={[
              { value: "todo", label: text("nextStatusTodo") },
              { value: "backlog", label: text("nextStatusBacklog") },
            ]}
            onChange={(next) => {
              if (isDecidable()) status.set(next);
            }}
          />
        </View>

        <View style={{ gap: space[4] }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <NextText variant="caption" tone="muted" weight={weight.medium}>
              {text("nextDescription")}
            </NextText>
            <SegControl<"edit" | "preview">
              testID="next-draft-modal-desc-mode"
              value={descMode()}
              options={[
                { value: "edit", label: text("nextEdit") },
                { value: "preview", label: text("nextPreview") },
              ]}
              onChange={descMode.set}
            />
          </View>

          <If
            when={descMode() === "edit" && isDecidable()}
            else={
              <View
                testID="next-draft-modal-preview"
                style={{
                  padding: space[12],
                  borderRadius: radius.md,
                  maxHeight: draftModalPreviewMaxHeight,
                  ...nextElevation(c()).surfaceStyle,
                }}
              >
                <NextMarkdown
                  text={{
                    text: description().trim() || uiText("draftNoDescription"),
                  }}
                  variant="small"
                  selectable
                />
              </View>
            }
          >
            <Input
              testID="next-draft-modal-description"
              accessibilityLabel={text("nextDescription")}
              value={description()}
              onChange={({ value }) => description.set(value)}
              multiline
              placeholder={text("nextTaskDescriptionPlaceholder")}
              style={{
                minHeight: draftModalDescriptionMinHeight,
                padding: space[12],
                borderRadius: radius.md,
                backgroundColor: nextElevation(c()).input,
                ...(nextElevation(c()).isDark
                  ? {
                      borderWidth: border.hair,
                      borderColor: nextElevation(c()).cardBorder,
                    }
                  : { boxShadow: [...shadowSet().btn] }),
                fontFamily: fontFamily(fonts().interface, nextSansFont),
                ...textStyle(type("small")),
                color: c().ink,
                placeholderColor: c().faint,
              }}
            />
          </If>
        </View>
      </View>
    </Modal>
  );
}

function decisionPill(
  kind: PendingDecisionKind,
  text: ReturnType<typeof useText>,
): { label: string; bg: PillBg; tone: PillTone } {
  switch (kind) {
    case "question":
      return { label: text("nextAgentQuestion"), bg: "blueFill", tone: "blue" };
    case "proposal":
      return {
        label: text("nextCaptainProposal"),
        bg: "greenFill",
        tone: "green",
      };
    case "draft":
      return {
        label: text("nextTaskDraft"),
        bg: "warningFill",
        tone: "warningInk",
      };
  }
}

/**
 * Unified top-of-screen jump strip rendered directly below `NextChatHeader` in both Group Chat
 * and Captain Chat whenever >= 1 off-screen unanswered `ask_user`, Captain `proposal`, or
 * `task_draft` exists (or when the timeline is detached from the latest window).
 */
export function NextPendingJumpBar(props: {
  items: readonly PendingChatDecision[];
  chatWidth?: ChatWidth;
  busy?: boolean;
  detached?: boolean;
  onJump: (item: PendingChatDecision) => void;
  onBackToLatest?: () => void;
}) {
  const c = colors();
  const text = useText();
  const selectedKey = signal("");

  effect(() => {
    const key = selectedKey();
    if (key && !props.items.some((it) => it.cardKey === key)) {
      selectedKey.set("");
    }
  });

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const activeIndex = () => {
    const items = props.items;
    if (items.length === 0) return -1;
    const key = selectedKey();
    if (key) {
      const idx = items.findIndex((it) => it.cardKey === key);
      if (idx >= 0) return idx;
    }
    return 0;
  };
  const activeItem = () => {
    const idx = activeIndex();
    return idx >= 0 ? props.items[idx] : undefined;
  };

  function step(delta: -1 | 1) {
    const items = props.items;
    if (items.length <= 1) return;
    const cur = activeIndex();
    const nextIdx = (cur + delta + items.length) % items.length;
    const next = items[nextIdx]!;
    selectedKey.set(next.cardKey);
    props.onJump(next);
  }

  return (
    <If when={props.items.length > 0 || props.detached}>
      <If
        when={activeItem()}
        else={
          <If when={props.detached && props.onBackToLatest}>
            <View
              testID="next-pending-detached-bar"
              style={{
                backgroundColor: nextElevation(c()).recessed,
                borderTopWidth: border.hair,
                borderBottomWidth: border.hair,
                borderColor: c().border,
                paddingVertical: space[4],
                paddingHorizontal: space[20],
                flexShrink: 0,
              }}
            >
              <View
                style={{
                  ...row,
                  width: "100%",
                  maxWidth: chatMaxWidth(props.chatWidth ?? "standard"),
                  alignSelf: "center",
                  justifyContent: "flex-end",
                }}
              >
                <View
                  testID="next-pending-back-latest"
                  role="button"
                  accessibilityLabel={text("nextBackToLatest")}
                  onPress={() => props.onBackToLatest?.()}
                  hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...nextElevation(c()).cardStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {text("nextBackToLatest")}
                  </NextText>
                </View>
              </View>
            </View>
          </If>
        }
      >
        {(item) => {
          const pill = () => decisionPill(item().kind, text);
          return (
            <View
              testID="next-pending-jump-bar"
              style={{
                backgroundColor: nextElevation(c()).recessed,
                borderTopWidth: border.hair,
                borderBottomWidth: border.hair,
                borderColor: c().border,
                paddingVertical: space[8],
                paddingHorizontal: space[20],
                flexShrink: 0,
              }}
            >
              <View
                style={{
                  ...row,
                  width: "100%",
                  maxWidth: chatMaxWidth(props.chatWidth ?? "standard"),
                  alignSelf: "center",
                  justifyContent: "space-between",
                  gap: space[12],
                }}
              >
                <View
                  style={{
                    ...row,
                    flex: 1,
                    minWidth: 0,
                    gap: space[8],
                  }}
                >
                  <KubaiIcon name="bell" sm />
                  <StatusPill
                    label={pill().label}
                    bg={pill().bg}
                    tone={pill().tone}
                  />
                  <NextText
                    variant="small"
                    weight={weight.medium}
                    lines={1}
                    style={{ flex: 1 }}
                  >
                    {item().title}
                  </NextText>
                </View>

                <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                  <If when={props.items.length > 1}>
                    <View style={{ ...row, gap: space[4] }}>
                      <View
                        testID="next-pending-jump-prev"
                        role="button"
                        accessibilityLabel={text("nextPreviousPending")}
                        onPress={() => step(-1)}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          width: control.sm,
                          height: control.sm,
                          borderRadius: radius.md,
                          alignItems: "center",
                          justifyContent: "center",
                          ...nextElevation(c()).cardStyle,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="back" sm />
                      </View>
                      <View testID="next-pending-jump-count">
                        <NextText variant="caption" tone="muted" mono tabular>
                          {`${activeIndex() + 1} / ${props.items.length}`}
                        </NextText>
                      </View>
                      <View
                        testID="next-pending-jump-next"
                        role="button"
                        accessibilityLabel={text("nextNextPending")}
                        onPress={() => step(1)}
                        hoverStyle={{
                          backgroundColor: nextElevation(c()).cardHover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          width: control.sm,
                          height: control.sm,
                          borderRadius: radius.md,
                          alignItems: "center",
                          justifyContent: "center",
                          ...nextElevation(c()).cardStyle,
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="right" sm />
                      </View>
                    </View>
                  </If>

                  <If when={props.detached && props.onBackToLatest}>
                    <View
                      testID="next-pending-back-latest"
                      role="button"
                      accessibilityLabel={text("nextBackToLatest")}
                      onPress={() => props.onBackToLatest?.()}
                      hoverStyle={{
                        backgroundColor: nextElevation(c()).cardHover,
                      }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardStyle,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        weight={weight.medium}
                      >
                        {text("nextBackToLatest")}
                      </NextText>
                    </View>
                  </If>

                  <View
                    testID="next-pending-jump-btn"
                    role="button"
                    accessibilityLabel={text("nextJumpToResolve")}
                    accessibilityState={{ disabled: Boolean(props.busy) }}
                    onPress={() => {
                      if (!props.busy) props.onJump(item());
                    }}
                    hoverStyle={
                      props.busy ? undefined : { opacity: opacity.hover }
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().button,
                      boxShadow: [...shadowSet().primary],
                      opacity: props.busy ? opacity.disabled : 1,
                      cursor: props.busy ? "default" : "pointer",
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {text("nextJumpToResolve")}
                    </NextText>
                  </View>
                </View>
              </View>
            </View>
          );
        }}
      </If>
    </If>
  );
}
