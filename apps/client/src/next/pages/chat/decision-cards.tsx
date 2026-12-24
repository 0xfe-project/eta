import type {
  CaptainOperationStatus,
  CaptainOperationView,
  InboxResponse,
  InteractionStatus,
  InteractionView,
  MessageView,
  RoutineSummary,
  TaskDraftStatus,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { ChatWidth } from "../../../shared/appearance-types";
import type {
  PendingChatDecision,
  PendingDecisionKind,
} from "../../../shared/chat-decisions";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import { draftStatus } from "@eta/client-contracts";
import { batch, effect, signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { inboxApi } from "../../../api/domains/inbox";
import { useSubmit } from "../../../api/use-submit";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { chatMaxWidth } from "../../../shared/appearance-types";
import {
  draftData,
  draftTitle,
  routineCardData,
  routineDraftData,
  routineDraftTitle,
} from "../../../shared/chat-helpers";
import {
  settledDraftMessage,
  useOperationDecision,
  useRoutineDraftSubmits,
  useTaskDraftSubmits,
} from "../../../shared/decision-submits";
import {
  buildQuestionResponse,
  extractProposalFields,
  proposalDisplayTitle,
  proposalKindName,
  toggleQuestionOption,
} from "../../../shared/inbox-items";
import { messageTime } from "../../../shared/message-time";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { canHover } from "../../../shared/pointer";
import { routineModeBadgeLabel } from "../../../shared/routines/automations";
import { buildRoutineDraftDryRunSpine } from "../../../shared/routines/spine";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  nextShadowFor,
  row,
  textFaces,
  textStyle,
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
  CaptainBloomAvatar,
  KubaiIcon,
  Modal,
  NextChromeText,
  NextMarkdown,
  NextScroll,
  NextStatusBanner,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
import { PipelineSpine } from "../automations/pipeline-spine";
import { RuleConfigView } from "../automations/rule-config-view";
import { NextSpinner } from "./process-step";

const proposalKeyWidth = 88;
const draftModalWidth = 640;
/** With less than this beside the buttons, the pending item's title has a line of its own. */
const jumpTextMinWidth = 200;
// design-value: document-first modal height tier (65%+ editorial body viewport share)
const draftModalHeight = "82%" as const;
const draftModalPhoneHeight = "92%" as const;
const draftModalBodyMinHeight = 260;
// design-value: fits RuleConfigView 680px column plus modal padding
const routineDraftModalWidth = 720;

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
  const proposal = useOperationDecision();
  const busy = proposal.busy;

  const shadowSet = () => nextShadowFor(c());

  const kindLabel = () => proposalKindName(props.operation.kind);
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
    if (!canDecide()) return;
    await proposal.run({ operationId: props.operation.id, decision });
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
          <NextStatusBanner
            tone="danger"
            role="alert"
            surface="canvas"
            message={String(err())}
          />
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
            <NextChromeText>
              <KubaiIcon name="check" sm tone="buttonInk" />
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {text("nextApprove")}
              </NextText>
            </NextChromeText>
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
            <NextChromeText>
              <NextText variant="small" tone="red" weight={weight.medium}>
                {text("nextReject")}
              </NextText>
            </NextChromeText>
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
  const answer = useSubmit(inboxApi.mutations.answer, {
    errorPolicy: "banner",
    lock: "open",
  });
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

  const shadowSet = () => nextShadowFor(c());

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

  /** Whoever asks waits for the answer. */
  const faceState = () => (isPending() ? "waiting" : "idle");

  async function sendAnswer(response: InboxResponse) {
    if (busy() || !isPending()) return;
    busy.set(response.kind === "none" ? "skip" : "answer");
    await answer.run(
      { id: props.interaction.id, response },
      {
        onSuccess: () => {
          selected.set([]);
          reply.set("");
        },
        onSettled: () => busy.set(""),
      },
    );
  }

  function submit() {
    const response = buildQuestionResponse(selected(), reply());
    if (!response) return;
    void sendAnswer(response);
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
                  state={faceState()}
                />
              }
            >
              <CaptainBloomAvatar size={avatar.sm} state={faceState()} />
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
                        borderWidth: border.hair,
                        borderColor: active()
                          ? c().ink
                          : nextElevation(c()).surfaceBorder,
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <NextText
                          variant="small"
                          weight={weight.medium}
                          style={{ flex: 1 }}
                        >
                          {opt()}
                        </NextText>
                        <View
                          style={{
                            opacity: active() ? 1 : 0,
                            flexShrink: 0,
                          }}
                        >
                          <KubaiIcon name="check" sm />
                        </View>
                      </NextChromeText>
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
                caretColor: c().ink,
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
              onPress={() => void sendAnswer({ kind: "none" })}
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
              <NextChromeText>
                <NextText
                  variant="small"
                  tone="mutedInk"
                  weight={weight.medium}
                >
                  {uiText("skip")}
                </NextText>
              </NextChromeText>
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
              <NextChromeText>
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
              </NextChromeText>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}

/**
 * Document-first Linear-style review & edit modal for `task_draft` cards across
 * Message Stream and Pending / Inbox.
 * Defaults to Preview mode (full wrapping title, quiet inline meta, unboxed
 * Markdown body, and consolidated decision footer) and toggles cleanly into
 * Edit mode for title and description.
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
  const branch = signal(data().branch ?? "");
  const status = signal<TaskDraftStatus>(draftStatus(data()));
  const descMode = signal<"edit" | "preview">(props.initialMode ?? "preview");
  const draft = useTaskDraftSubmits("open");
  const busy = signal<"" | "confirm" | "discard">("");

  let lastKey = `${props.draft.id}:${props.draft.revision}`;
  effect(() => {
    const key = `${props.draft.id}:${props.draft.revision}`;
    if (key !== lastKey) {
      lastKey = key;
      const next = draftData(props.draft);
      title.set(draftTitle(props.draft));
      description.set(next.description ?? "");
      branch.set(next.branch ?? "");
      status.set(draftStatus(next));
      busy.set("");
    }
  });

  const shadowSet = () => nextShadowFor(c());
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const horizontalPad = () => (isPhone() ? space[16] : space[24]);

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
  const isEditing = () => descMode() === "edit" && isDecidable();
  const canConfirm = () =>
    isDecidable() && !busy() && title().trim().length > 0;
  const showPrimaryConfirm = () => canConfirm() || busy() === "confirm";

  async function confirm() {
    if (!canConfirm()) return;
    busy.set("confirm");
    const nextBranch = branch().trim();
    const branchChanged =
      data().workspace === "worktree" && nextBranch !== (data().branch ?? "");
    await draft.confirm.run(
      {
        conversationId: props.draft.conversationId,
        messageId: props.draft.id,
        edits: {
          title: title().trim(),
          description: description(),
          status: status(),
          ...(branchChanged ? { branch: nextBranch } : {}),
        },
      },
      {
        onSuccess: (result) =>
          batch(() => {
            busy.set("");
            const settled = settledDraftMessage(result);
            if (settled) props.onUpdated?.(settled);
            props.onClose();
          }),
        onError: () => busy.set(""),
      },
    );
  }

  async function discard() {
    if (!isDecidable() || busy()) return;
    busy.set("discard");
    await draft.discard.run(
      { conversationId: props.draft.conversationId, messageId: props.draft.id },
      {
        onSuccess: ({ message }) =>
          batch(() => {
            busy.set("");
            if (message) props.onUpdated?.(message);
            props.onClose();
          }),
        onError: () => busy.set(""),
      },
    );
  }

  const statusControl = () => (
    <If when={isDecidable()}>
      <SegControl<TaskDraftStatus>
        testID="next-draft-modal-status"
        accessibilityLabel={text("nextInitialStatus")}
        value={status()}
        disabled={Boolean(busy())}
        options={[
          { value: "todo", label: text("nextStatusTodo") },
          { value: "backlog", label: text("nextStatusBacklog") },
        ]}
        onChange={(next) => {
          if (isDecidable() && !busy()) status.set(next);
        }}
      />
    </If>
  );

  const discardButton = () => (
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
          flexShrink: 0,
        }}
      >
        <NextChromeText>
          <If when={busy() === "discard"}>
            <NextSpinner tone="red" testID="next-draft-modal-discard-spinner" />
          </If>
          <NextText variant="small" tone="red" weight={weight.medium}>
            {text("nextDiscard")}
          </NextText>
        </NextChromeText>
      </View>
    </If>
  );

  const cancelAndConfirm = () => (
    <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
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
        <NextChromeText>
          <NextText variant="small" tone="mutedInk">
            {text("nextCancel")}
          </NextText>
        </NextChromeText>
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
          hoverStyle={canConfirm() ? { opacity: opacity.hover } : undefined}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            height: control.md,
            paddingHorizontal: space[12],
            borderRadius: radius.md,
            backgroundColor: showPrimaryConfirm() ? c().button : c().selected,
            ...(showPrimaryConfirm()
              ? { boxShadow: [...shadowSet().primary] }
              : {}),
            opacity: showPrimaryConfirm() ? 1 : opacity.disabled,
            cursor: canConfirm() ? "pointer" : "default",
          }}
        >
          <NextChromeText>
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
          </NextChromeText>
        </View>
      </If>
    </View>
  );

  return (
    <Modal
      testID="next-task-draft-modal"
      title={text("nextTaskDraft")}
      width={draftModalWidth}
      panelStyle={{
        height: isPhone() ? draftModalPhoneHeight : draftModalHeight,
      }}
      hideHeader
      scroll={false}
      flush
      onClose={props.onClose}
      footer={
        <If
          when={isPhone()}
          else={
            <View
              style={{
                ...row,
                flex: 1,
                minWidth: 0,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              {discardButton()}
              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                {statusControl()}
                {cancelAndConfirm()}
              </View>
            </View>
          }
        >
          <View style={{ flex: 1, minWidth: 0, gap: space[8] }}>
            <If when={isDecidable()}>
              <View style={{ ...row, justifyContent: "flex-start" }}>
                {statusControl()}
              </View>
            </If>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              {discardButton()}
              {cancelAndConfirm()}
            </View>
          </View>
        </If>
      }
    >
      {/* Minimal top bar: quiet eyebrow on left, Preview/Edit toggle + close on right */}
      <View
        testID="next-draft-modal-topbar"
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          paddingTop: space[12],
          paddingBottom: space[8],
          paddingHorizontal: horizontalPad(),
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, gap: space[4], minWidth: 0, flexShrink: 1 }}>
          <KubaiIcon name="tasks" sm tone="muted" />
          <NextText
            variant="caption"
            tone="muted"
            weight={weight.medium}
            lines={1}
          >
            {text("nextTaskDraft")}
          </NextText>
        </View>

        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <If when={isDecidable()}>
            <SegControl<"preview" | "edit">
              testID="next-draft-modal-desc-mode"
              value={descMode()}
              options={[
                { value: "preview", label: text("nextPreview") },
                { value: "edit", label: text("nextEdit") },
              ]}
              onChange={descMode.set}
            />
          </If>
          <View
            testID="next-draft-modal-close"
            role="button"
            accessibilityLabel="Close"
            onPress={props.onClose}
            hitSlop={isPhone() ? (control.touch - control.lg) / 2 : undefined}
            hoverStyle={
              canHover
                ? { backgroundColor: nextElevation(c()).cardHover }
                : undefined
            }
            activeStyle={{
              backgroundColor: nextElevation(c()).cardHover,
              opacity: opacity.hover,
            }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: isPhone() ? control.lg : control.sm,
              height: isPhone() ? control.lg : control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" sm />
          </View>
        </View>
      </View>

      {/* Scrollable document canvas: Title -> Quiet Meta -> Unboxed Body */}
      <NextScroll
        style={{ flex: 1, minHeight: 0 }}
        contentStyle={{ flexGrow: 1 }}
        scrollbar={false}
      >
        <View
          style={{
            flexGrow: 1,
            paddingHorizontal: horizontalPad(),
            paddingTop: space[4],
            paddingBottom: space[16],
            gap: space[12],
          }}
        >
          {/* Title + inline metadata header block */}
          <View style={{ gap: space[8] }}>
            <If
              when={isEditing()}
              else={
                <View testID="next-draft-modal-title-heading">
                  <NextText
                    variant="title"
                    tone={title().trim() ? "ink" : "muted"}
                    weight={weight.strong}
                    tracking="tight"
                  >
                    {title().trim() || uiText("draftNoTitle")}
                  </NextText>
                </View>
              }
            >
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
                  ...textStyle(type("subtitle")),
                  fontWeight: weight.strong,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
            </If>

            <View
              testID="next-draft-modal-meta"
              style={{ ...row, flexWrap: "wrap", gap: space[8] }}
            >
              <View style={{ ...row, gap: space[4] }}>
                <If when={assigneeId()}>
                  {(aid) => (
                    <WinkfoldAvatar
                      id={aid()}
                      size={avatar.sm}
                      shape="circle"
                    />
                  )}
                </If>
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.medium}
                >
                  {assigneeName()}
                </NextText>
              </View>
              <NextText variant="caption" tone="faint">
                {"·"}
              </NextText>
              <NextText variant="caption" tone="muted">
                {workspaceLabel()}
              </NextText>
              <If when={branch().trim()}>
                {(value) => (
                  <>
                    <NextText variant="caption" tone="faint">
                      {"·"}
                    </NextText>
                    <NextText variant="caption" tone="muted" mono>
                      {value()}
                    </NextText>
                  </>
                )}
              </If>
              <If when={data().base}>
                {(base) => (
                  <>
                    <NextText variant="caption" tone="faint">
                      {"·"}
                    </NextText>
                    <NextText variant="caption" tone="muted" mono>
                      {base()}
                    </NextText>
                  </>
                )}
              </If>
            </View>
          </View>

          <If when={isEditing() && data().workspace === "worktree"}>
            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextBranch")}
              </NextText>
              <Input
                testID="next-draft-modal-branch"
                accessibilityLabel={text("nextBranch")}
                value={branch()}
                onChange={({ value }) => branch.set(value)}
                placeholder={text("nextBranchPlaceholder")}
                style={{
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
                  caretColor: c().ink,
                }}
              />
            </View>
          </If>

          <If when={data().autoFailure}>
            {(err) => (
              <NextStatusBanner
                tone="warning"
                role="alert"
                surface="canvas"
                message={err()}
              />
            )}
          </If>

          {/* Unboxed editorial body (Preview) / clean Markdown editor (Edit) */}
          <If
            when={isEditing()}
            else={
              <View
                testID="next-draft-modal-preview"
                style={{
                  flexGrow: 1,
                  minHeight: draftModalBodyMinHeight,
                  paddingTop: space[4],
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
                flexGrow: 1,
                minHeight: draftModalBodyMinHeight,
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
                caretColor: c().ink,
              }}
            />
          </If>
        </View>
      </NextScroll>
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
    case "routine_draft":
      return {
        label: uiText("autoDraftLabel"),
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

  const shadowSet = () => nextShadowFor(c());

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
                  <NextChromeText>
                    <NextText
                      variant="caption"
                      tone="mutedInk"
                      weight={weight.medium}
                    >
                      {text("nextBackToLatest")}
                    </NextText>
                  </NextChromeText>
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
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  gap: space[8],
                }}
              >
                <View
                  style={{
                    ...row,
                    flexGrow: 1,
                    flexShrink: 1,
                    flexBasis: jumpTextMinWidth,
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

                <View
                  style={{
                    ...row,
                    gap: space[8],
                    flexShrink: 0,
                    marginLeft: "auto",
                  }}
                >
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
                      <NextChromeText>
                        <NextText
                          variant="caption"
                          tone="mutedInk"
                          weight={weight.medium}
                        >
                          {text("nextBackToLatest")}
                        </NextText>
                      </NextChromeText>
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
                    <NextChromeText>
                      <NextText
                        variant="caption"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {text("nextJumpToResolve")}
                      </NextText>
                    </NextChromeText>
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

/**
 * Inline `routine_draft` confirmation card with schedule/trigger summary, mode badge,
 * compact Dry-Run `<PipelineSpine />` preview, and Edit / Discard / Confirm actions.
 */
export function NextRoutineDraftCard(props: {
  draft: MessageView;
  highlighted?: boolean;
  highlightId?: string;
  onEdit: (draft: MessageView) => void;
  onUpdated?: (message: MessageView) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const shadowSet = () => nextShadowFor(c());
  const draft = useRoutineDraftSubmits();
  const busy = draft.busy;
  const isBusy = () => busy() !== "";

  const data = () => routineDraftData(props.draft);
  const discarded = () => data().discarded === true;
  const scopeLabel = () => {
    const cid = data().conversationId;
    if (!cid) return uiText("autoDraftGlobalScope");
    const name = host.conversation(cid)?.name;
    return name
      ? uiText("autoDraftGroupScope", { name })
      : uiText("autoDraftGroupScope", { name: cid });
  };
  const whenText = () => data().scheduleText || data().triggerSummary || "";
  const writesCount = () => data().proposedWrites?.length ?? 0;
  const hasDryRunSteps = () => (data().dryRunSteps?.length ?? 0) > 0;
  const showBriefPreview = () => {
    const b = (data().brief ?? "").trim();
    return Boolean(b && b !== (data().name ?? "").trim());
  };

  async function decide(submit: typeof draft.discard) {
    if (discarded()) return;
    await submit.run(
      { conversationId: props.draft.conversationId, messageId: props.draft.id },
      {
        onSuccess: ({ message }) => {
          if (message) props.onUpdated?.(message);
        },
      },
    );
  }

  return (
    <View
      testID="next-routine-draft-card"
      style={{
        position: "relative",
        borderRadius: radius.lg,
        paddingVertical: space[12],
        paddingHorizontal: space[16],
        gap: space[8],
        ...el().cardStyle,
        ...(props.highlighted
          ? { borderWidth: border.thick, borderColor: c().blue }
          : {}),
      }}
    >
      <If when={props.highlighted && props.highlightId}>
        <View
          testID={`next-jump-highlight-${props.highlightId}`}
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
        <View
          style={{
            ...row,
            gap: space[8],
            minWidth: 0,
            flexShrink: 1,
            maxWidth: "100%",
            flexWrap: "wrap",
          }}
        >
          <KubaiIcon name="workflow" sm />
          <NextText variant="caption" tone="muted" weight={weight.strong} mono>
            {uiText("autoDraftLabel")}
          </NextText>
          <StatusPill
            label={routineModeBadgeLabel(data().modeBadge)}
            bg="blueFill"
            tone="blue"
          />
          <StatusPill label={scopeLabel()} bg="selected" tone="mutedInk" />
        </View>
        <StatusPill
          label={
            discarded()
              ? uiText("autoDraftDiscarded")
              : uiText("autoDraftPending")
          }
          bg={discarded() ? "selected" : "warningFill"}
          tone={discarded() ? "mutedInk" : "warningInk"}
        />
      </View>

      <View style={{ gap: space[4] }}>
        <NextText variant="body" tone="ink" weight={weight.strong}>
          {routineDraftTitle(props.draft)}
        </NextText>
        <If when={whenText()}>
          <NextText variant="caption" tone="mutedInk" mono>
            {whenText()}
          </NextText>
        </If>
        <If when={showBriefPreview()}>
          <NextText variant="small" tone="muted" lines={2}>
            {data().brief}
          </NextText>
        </If>
      </View>

      <If when={hasDryRunSteps()}>
        <View
          testID="next-routine-draft-spine"
          style={{
            gap: space[8],
            paddingVertical: space[8],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            ...el().surfaceStyle,
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              flexWrap: "wrap",
            }}
          >
            <NextText variant="caption" tone="muted" weight={weight.medium}>
              {uiText("autoDryRunPreviewTitle")}
            </NextText>
            <If when={writesCount() > 0}>
              <NextText variant="caption" tone="warningInk" mono tabular>
                {uiText("autoDraftWritesCount", { count: writesCount() })}
              </NextText>
            </If>
          </View>
          <PipelineSpine
            testID="next-routine-draft-pipeline-spine"
            idPrefix={`next-rd-${props.draft.id}`}
            spine={buildRoutineDraftDryRunSpine(data())}
          />
        </View>
      </If>

      <If when={!discarded()}>
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            gap: space[8],
            flexWrap: "wrap",
            paddingTop: space[4],
          }}
        >
          <View
            testID="next-routine-draft-edit-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("edit")}
            accessibilityState={{ disabled: isBusy() }}
            onPress={isBusy() ? undefined : () => props.onEdit(props.draft)}
            hoverStyle={
              isBusy() ? undefined : { backgroundColor: el().cardHover }
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              ...el().cardStyle,
              opacity: isBusy() ? opacity.disabled : 1,
              cursor: isBusy() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <KubaiIcon name="pencil" sm />
              <NextText variant="small" tone="ink" weight={weight.medium}>
                {uiText("edit")}
              </NextText>
            </NextChromeText>
          </View>

          <View
            testID="next-routine-draft-discard-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("discard")}
            accessibilityState={{
              disabled: isBusy(),
              busy: busy() === "discard",
            }}
            onPress={isBusy() ? undefined : () => void decide(draft.discard)}
            hoverStyle={isBusy() ? undefined : { backgroundColor: c().redFill }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              opacity: isBusy() && busy() !== "discard" ? opacity.disabled : 1,
              cursor: isBusy() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <If when={busy() === "discard"}>
                <NextSpinner
                  tone="red"
                  testID="next-routine-draft-discard-spinner"
                />
              </If>
              <NextText variant="small" tone="red" weight={weight.medium}>
                {uiText("discard")}
              </NextText>
            </NextChromeText>
          </View>

          <View
            testID="next-routine-draft-confirm-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("autoDraftConfirmSave")}
            accessibilityState={{
              disabled: isBusy(),
              busy: busy() === "confirm",
            }}
            onPress={isBusy() ? undefined : () => void decide(draft.confirm)}
            hoverStyle={isBusy() ? undefined : { opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              boxShadow: [...shadowSet().primary],
              opacity: isBusy() && busy() !== "confirm" ? opacity.disabled : 1,
              cursor: isBusy() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <If
                when={busy() === "confirm"}
                else={<KubaiIcon name="check" sm tone="buttonInk" />}
              >
                <NextSpinner
                  tone="buttonInk"
                  testID="next-routine-draft-confirm-spinner"
                />
              </If>
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {uiText("autoDraftConfirmSave")}
              </NextText>
            </NextChromeText>
          </View>
        </View>
      </If>
    </View>
  );
}

/**
 * Confirmed inline `routine_card` row linking to `/automations/<routineId>`.
 * Hydrates live enabled/name state from `host.list("routines")` when available.
 */
export function NextRoutineCard(props: {
  message: MessageView;
  onOpenRoutines?: (target: RoutineDeepLink) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const data = () => routineCardData(props.message);
  const live = () =>
    host
      .list<RoutineSummary>("routines")
      .find((item) => item.id === data().routineId);
  const deleted = () => data().deleted === true;
  const enabled = () => live()?.enabled ?? data().enabled;
  const name = () => live()?.name ?? data().name;
  const canOpen = () => !deleted() && Boolean(data().routineId);

  return (
    <View
      testID="next-routine-card"
      role={canOpen() ? "button" : undefined}
      focusable={canOpen()}
      accessibilityLabel={name()}
      onPress={
        canOpen()
          ? () => props.onOpenRoutines?.({ routineId: data().routineId })
          : undefined
      }
      hoverStyle={canOpen() ? { backgroundColor: el().cardHover } : undefined}
      focusVisibleStyle={canOpen() ? focusRing(c()) : undefined}
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[12],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderRadius: radius.lg,
        ...el().cardStyle,
        opacity: deleted() ? opacity.disabled : 1,
        cursor: canOpen() ? "pointer" : "default",
      }}
    >
      <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
        <KubaiIcon name="workflow" sm />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <View
            style={{ ...row, gap: space[8], minWidth: 0, flexWrap: "wrap" }}
          >
            <NextText
              variant="small"
              tone="ink"
              weight={weight.strong}
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {name()}
            </NextText>
            <StatusPill
              label={routineModeBadgeLabel(data().modeBadge)}
              bg="blueFill"
              tone="blue"
            />
          </View>
          <If when={data().scheduleText}>
            <NextText variant="caption" tone="muted" mono lines={1}>
              {data().scheduleText}
            </NextText>
          </If>
        </View>
      </View>

      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <StatusPill
          label={
            deleted()
              ? uiText("autoCardDeleted")
              : enabled()
                ? uiText("autoCardEnabled")
                : uiText("autoCardPaused")
          }
          bg={deleted() ? "selected" : enabled() ? "greenFill" : "selected"}
          tone={deleted() ? "mutedInk" : enabled() ? "green" : "mutedInk"}
        />
        <If when={canOpen()}>
          <KubaiIcon name="right" sm tone="muted" />
        </If>
      </View>
    </View>
  );
}

/**
 * Prefilled Automations config modal for editing & confirming a `routine_draft`.
 */
export function NextRoutineDraftModal(props: {
  draft: MessageView;
  phone?: boolean;
  onClose: () => void;
  onUpdated?: (message: MessageView) => void;
}) {
  return (
    <Modal
      testID="next-routine-draft-modal"
      title={uiText("autoDraftModalTitle")}
      subtitle={uiText("autoDraftModalSubtitle")}
      width={routineDraftModalWidth}
      onClose={props.onClose}
    >
      <RuleConfigView
        routine={null}
        phone={props.phone}
        draftConfirm={{
          conversationId: props.draft.conversationId,
          messageId: props.draft.id,
          draft: routineDraftData(props.draft),
          onConfirmed: (res) => props.onUpdated?.(res.message),
        }}
        onCancel={props.onClose}
        onSaved={() => props.onClose()}
        onDeleted={() => props.onClose()}
      />
    </Modal>
  );
}
