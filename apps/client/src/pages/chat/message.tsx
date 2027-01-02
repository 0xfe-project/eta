import type {
  ArtifactView,
  AttachmentView,
  CaptainOperationView,
  ConversationWatchView,
  MemberView,
  MessageView,
  RoutineSummary,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import type { JSX, ViewRef } from "nsh";
import type { TextSelection } from "../../components/eta-editor";
import type { ShownPicture } from "../../shared/picture-viewer-state";
import type { DeliveryActions } from "./composer-delivery";
import {
  captainProposalOf,
  captainRequestResolutionOf,
  groupCoordinationInboundOf,
  groupCoordinationOutboundOf,
  groupCoordinationResolutionOf,
  isPictureType,
  publishedRefs,
  replyRunBlocks,
  savedArtifacts,
  savedSteps,
  uniqueArtifactRefs,
  withRealmCalls,
} from "@eta/client-contracts";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import { Clipboard, computed, effect, signal, View } from "nsh";
import { tasksApi } from "../../api/domains/tasks";
import { useSubmit } from "../../api/use-submit";
import {
  Button,
  Caption,
  colors,
  Compact,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { pickerTarget } from "../../components/element-picker";
import { EmptyState } from "../../components/empty-state";
import {
  chatText,
  chipMaxWidth,
  LineRoom,
  shownFiles,
  shownMentions,
} from "../../components/eta-editor";
import { PictureCards, PictureChip } from "../../components/picture-cards";
import { Lightbox } from "../../components/picture-viewer";
import { showToast } from "../../components/toast";
import {
  avatar,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { clock, follow, useHost } from "../../services/host";
import { PictureModes } from "../../services/picture-mode";
import {
  resolveMediaPictures,
  useAttachmentPictures,
} from "../../services/pictures";
import { problemReason } from "../../services/problem-text";
import { ProcessDetails } from "../../services/process-detail";
import { createReplyOutcome, replyFaceState } from "../../shared/avatar-state";
import { reviewItemsOf } from "../../shared/captain-review";
import {
  routineCardData,
  routineDraftData,
  routineDraftTitle,
} from "../../shared/chat-helpers";
import { useMoveToTask, useStopReply } from "../../shared/conversation-actions";
import { useRoutineDraftSubmits } from "../../shared/decision-submits";
import { resolveCaptainAvatarSeed } from "../../shared/etavatar";
import { canHover, touchScreen } from "../../shared/pointer";
import {
  processStepCount,
  shownProcessSteps,
} from "../../shared/process-helpers";
import {
  canvasFadeGradient,
  collapsedReplyMaxHeight,
  isCollapsibleAgentReply,
  keepCollapsedReplyInView,
  replyExpanded,
  toggleReplyExpanded,
} from "../../shared/reply-collapse";
import { routineModeBadgeLabel } from "../../shared/routines/automations";
import { buildRoutineDraftDryRunSpine } from "../../shared/routines/spine";
import { showShare, useShareAvailable } from "../../shared/system-share";
import { Card, Popover } from "../../ui";
import { MonoKubaiIcon } from "../routines/mono-kubai-icon";
import { PipelineSpine } from "../routines/pipeline-spine";
import { subtasksOf, TaskSummary } from "../tasks/status";
import { Proposal, Question } from "./approvals";
import { ArtifactRow } from "./artifacts/row";
import { CaptainReview } from "./captain-review";
import { cardOpen, setCardOpen } from "./card-folds";
import { DeliveryLine } from "./composer-delivery";
import { activeReply } from "./member-status";
import { messageTime } from "./message-time";
import { ProcessStep, ProcessTally, ProcessWindow } from "./process-step";
import { ReplyWatches } from "./reply-watches";
import { MemberRun } from "./run/member-run";
import { RunPanel } from "./run/run-panel";
import { draftTitle } from "./task-draft-detail";
import { Widget, widgetFrom } from "./widgets/widget";

/** Every block of a reply (process, text, widget, artifact, question, time)
 * sits this far from the next, on every screen size. */
export const replyBlockGap = 8;

/** A reply at work keeps this height, however much it writes. */
const processWindowHeight = 176;
/** How wide your message's bubble runs, and on phones the least room a task draft's title keeps. A
 * draft's card has no width of its own: like a task's card it fills the column, whose width is
 * the appearance setting's. */
const bubbleShare = { phone: 0.84, desktop: 0.72 } as const;
const bubbleWidth = {
  phone: `${bubbleShare.phone * 100}%`,
  desktop: `${bubbleShare.desktop * 100}%`,
} as const;
const draftTitleWidth = 200;
const touchReplyToggleHitSlop = (control.touch - control.sm) / 2;
const EMPTY_WATCHES: readonly ConversationWatchView[] = [];

/** How each code the host fails a reply with is said. */
const failureReasons: Record<string, Parameters<typeof uiText>[0]> = {
  restart: "replyRestart",
  run_failed: "runGenericFailure",
  unavailable: "replyUnavailable",
  gone: "replyGone",
};

/** Historical Captain `dispatch_task` rows stored as `kind: "message"` before `task_card` emission. */
function isCaptainDispatchMessage(message: MessageView): boolean {
  return (
    message.kind === "message" &&
    message.author === "captain" &&
    typeof message.data.taskId === "string" &&
    typeof message.data.captainAssignmentId === "string"
  );
}

function InsertTrigger(props: {
  canInsert: boolean;
  inserting?: boolean;
  align?: "start" | "end";
  onInsert: () => void;
  onInsertClose?: () => void;
  insertPanel?: () => JSX.Element;
}) {
  const c = colors();
  return (
    <If when={props.canInsert || props.inserting}>
      <Popover
        open={props.inserting ?? false}
        placement="bottom"
        align={props.align ?? "end"}
        offset={6}
        margin={8}
        onOpenChange={(open) => {
          if (open) props.onInsert();
          else props.onInsertClose?.();
        }}
        trigger={
          <View
            role="button"
            accessibilityLabel={uiText("insertMessage")}
            hoverStyle={{ borderColor: c().ink }}
            focusVisibleStyle={focusRing(c())}
            style={{
              paddingVertical: 1,
              paddingHorizontal: space[8],
              borderWidth: 1,
              borderColor: props.inserting ? c().ink : c().border,
              cursor: "pointer",
            }}
          >
            <Label
              tracking="caps"
              variant="caption"
              tone={props.inserting ? "ink" : "muted"}
              style={{ textTransform: "uppercase" }}
            >
              {uiText("insert")}
            </Label>
          </View>
        }
      >
        <Compact>{props.insertPanel?.()}</Compact>
      </Popover>
    </If>
  );
}

function InsertedRows(props: {
  additions: MessageView[];
  leadingDivider: boolean;
  textOf: (message: MessageView) => Parameters<typeof chatText.View>[0]["text"];
  plugins: Parameters<typeof chatText.View>[0]["plugins"];
}) {
  const c = colors();
  return (
    <Each of={props.additions} key={(addition) => addition.id}>
      {(addition, index) => (
        <View
          style={{
            gap: space[2],
            ...(props.leadingDivider || index() > 0
              ? {
                  marginTop: space[8],
                  paddingTop: space[8],
                  borderTopWidth: 1,
                  borderColor: c().border,
                }
              : {}),
          }}
        >
          <Label variant="caption" tone="muted">
            {uiText("inserted", {
              clock: clock(addition().createdAt),
            })}
          </Label>
          <chatText.View
            text={props.textOf(addition())}
            plugins={props.plugins}
            label={uiText("insertedMessage")}
          />
        </View>
      )}
    </Each>
  );
}

function InsertedBlock(props: {
  additions: MessageView[];
  phone: boolean;
  textOf: (message: MessageView) => Parameters<typeof chatText.View>[0]["text"];
  plugins: Parameters<typeof chatText.View>[0]["plugins"];
}) {
  const c = colors();
  return (
    <If when={props.additions.length > 0}>
      <View
        style={{
          borderWidth: 1,
          borderColor: c().border,
          backgroundColor: props.phone ? c().selected : c().surface,
          paddingVertical: space[8],
          paddingHorizontal: space[12],
        }}
      >
        <InsertedRows
          additions={props.additions}
          leadingDivider={false}
          textOf={props.textOf}
          plugins={props.plugins}
        />
      </View>
    </If>
  );
}

export function Message(props: {
  item: MessageView;
  mediaMessages?: readonly MessageView[];
  mediaOnly?: boolean;
  watches?: readonly ConversationWatchView[];
  additions: MessageView[];
  canInsert: boolean;
  onInsert: () => void;
  /** The insert popover under this message or card is open. */
  inserting?: boolean;
  onInsertClose?: () => void;
  /** What the insert popover holds while it is open. */
  insertPanel?: () => JSX.Element;
  /** The next reply of the same member failed the same way: say so, not why. */
  sameFailureAsNext?: boolean;
  /**
   * A message of the reader's still on its way (the host has not taken it): faded while it goes,
   * red with why and what to do once it failed. Its row becomes the host's when that comes.
   */
  delivery?: { failure?: string } & DeliveryActions;
  phone: boolean;
  compact?: boolean;
  captain?: boolean;
  members: MemberView[];
  onArtifact: (artifact: ArtifactView, version: number) => void;
  onWidgetDraft: (text: string) => void;
  /** The reader selected part of the reply's text (`""`: nothing); `reply` is
   * the view around that text. */
  onSelectionChange?: (
    event: TextSelection,
    reply: ViewRef | undefined,
  ) => void;
  /** A mention's press: the member it names, by agent id. */
  onMember?: (agentId: string) => void;
  onTask: (id: string) => void;
  /** Opens Automations/Routines at `routineId` and optional `runId`. */
  onOpenRoutine?: (routineId: string, runId?: string) => void;
  /** Opens the prefilled Legacy `RoutineEditor` modal for a `routine_draft`. */
  onEditRoutineDraft?: (item: MessageView) => void;
  /** Opens Pending, at the item `focus` names (`pendingKey`) when given. */
  onPending?: (focus?: string) => void;
  /** Re-send the prompt that triggered a completed or failed reply. */
  onRetry?: () => void;
  onReadDraft: (item: MessageView) => void;
  registerAction: (id: string, focus: () => void) => () => void;
}) {
  const host = useHost();
  const c = colors();
  const canShare = useShareAvailable();
  /** The reply's whole run is open in the run panel. */
  const process = signal(false);
  /** The live process window can be collapsed by the reader. */
  const processCollapsed = signal(false);
  const replyToggleHovered = signal(false);
  const openedMedia = signal<number | undefined>(undefined);
  const mediaCache = new Map<string, ShownPicture>();
  const ofFile = useAttachmentPictures();
  /** Brief: the live process window is its count row and the words written so far, with nothing to open. */
  const processDetail = ProcessDetails();
  const brief = () => processDetail.detail() === "brief";
  const item = () => props.item;
  const picker = pickerTarget(
    "Message",
    "apps/client/src/pages/chat/message.tsx",
    { touch: false },
  );
  let action: ViewRef | undefined;
  let reply: ViewRef | undefined;
  let shareUserBtn: ViewRef | undefined;
  let shareReplyBtn: ViewRef | undefined;
  effect(() => {
    const message = item();
    if (
      message.kind === "task_draft" ||
      message.kind === "task_card" ||
      isCaptainDispatchMessage(message)
    )
      return props.registerAction(message.id, () => action?.focus());
  });
  const review = () => {
    const items = reviewItemsOf(item());
    return items.length ? items : undefined;
  };
  let previousId: string | undefined;
  effect(() => {
    const id = item().id;
    if (id !== previousId) {
      process.set(false);
      processCollapsed.set(false);
      replyToggleHovered.set(false);
      openedMedia.set(undefined);
      mediaCache.clear();
    }
    previousId = id;
  });
  const active = () => activeReply(item().status);
  const session = () =>
    activeReply(item().status)
      ? props.members.find((member) => member.agentId === item().agentId)
          ?.sessionId
      : undefined;
  const target = () => (session() ? `sessions.${session()}` : undefined);
  /** The member's session, at work or not: the run panel reads the reply's run from it. */
  const memberSession = () =>
    props.members.find((member) => member.agentId === item().agentId)
      ?.sessionId;
  follow(target);
  /**
   * While it works, every step is the process, the words too: nobody can tell yet whether the words
   * being written are the answer or a note before the next call. Only once it is over is the text
   * at the end the answer (the row's text), the way `splitReply` says.
   */
  const steps = () => {
    const id = target();
    if (!id) return savedSteps(item());
    return replyRunBlocks(
      item(),
      host.section<TranscriptSection>(id, "transcript")?.messages ?? [],
      host.section<ViewCore>(id, "core")?.streaming,
    );
  };
  /**
   * The steps the live window lists. Brief lists only the words: while the reply works they are
   * in the window (nobody can tell yet which are the answer), so without them Brief would show
   * nothing written until the end.
   */
  const shownSteps = () => shownProcessSteps(steps(), brief());
  const stepsShown = () =>
    brief() ? shownSteps().length > 0 : !processCollapsed();
  /** The steps a count says: a trace of an insert is not one. */
  const stepCount = () => processStepCount(steps());
  const liveCount = () =>
    stepCount() === 1
      ? uiText("processOneStep")
      : uiText("processSteps", { length: stepCount() });
  const finishedCount = () =>
    `${props.phone ? "· " : ""}${uiText(
      stepCount() === 1 ? "oneProcessStep" : "processStepCount",
      { count: stepCount() },
    )}`;
  /** The answer: the reply's text once it is over, nothing while it works (it is in the window). */
  const answer = () => {
    if (props.mediaOnly || active() || item().status === "failed") {
      return undefined;
    }
    return item().text || undefined;
  };
  const attached = () =>
    Array.isArray(item().data.attachments)
      ? (item().data.attachments as AttachmentView[])
      : [];
  const outboundRequest = () => groupCoordinationOutboundOf(item());
  const requestResolution = () => captainRequestResolutionOf(item());
  const stewardResolution = () => groupCoordinationResolutionOf(item());
  const groupRequest = () => groupCoordinationInboundOf(item());
  const displayedText = () => {
    const req = groupRequest();
    if (req === undefined) return item().text;
    return [
      req.requestText,
      ...(req.targetHint
        ? [uiText("captainGroupRequestTargetHint", { target: req.targetHint })]
        : []),
      ...(req.contextText ? [req.contextText] : []),
    ].join("\n\n");
  };
  const outboundLabel = () => {
    const out = outboundRequest();
    if (out === undefined) return undefined;
    if (out.mode === "steward" && out.toConversationName) {
      return uiText("groupCoordOutboundGroupBadge", {
        group: out.toConversationName,
      });
    }
    return uiText("captainRequestOutboundBadge");
  };
  const stewardResolutionLabel = () => {
    const res = stewardResolution();
    if (res === undefined) return undefined;
    return uiText(
      res.status === "declined"
        ? "groupCoordDeclinedFromBadge"
        : "groupCoordResolutionFromBadge",
      { group: res.fromConversationName },
    );
  };
  const resolutionLabel = () => {
    const res = requestResolution();
    if (res === undefined) return undefined;
    const name = host.agent(res.toAgentId)?.name ?? res.toAgentName;
    if (res.status === "declined") {
      return name
        ? uiText("captainDeclinedToBadge", { name })
        : uiText("captainDeclinedBadge");
    }
    return name
      ? uiText("captainResolutionToBadge", { name })
      : uiText("captainResolutionBadge");
  };
  const headerName = () => {
    const req = groupRequest();
    if (req !== undefined)
      return host.agent(req.fromAgentId)?.name ?? req.fromAgentName;
    const res = stewardResolution();
    if (res !== undefined)
      return host.agent(res.fromAgentId)?.name ?? res.fromAgentName;
    return (
      host.agent(item().agentId)?.name ??
      (item().author === "captain"
        ? (host.captain()?.name ?? "Captain")
        : uiText("agent"))
    );
  };
  /** What a finished reply shows: its words, or only its files (a `send_file` with no caption). */
  const shownAnswer = () => {
    if (props.mediaOnly || active() || item().status === "failed") {
      return undefined;
    }
    const text = displayedText();
    return text || attached().length > 0 ? { text } : undefined;
  };
  /** The members as a message's text names them (`@label`), for its mentions. */
  const mentionRefs = () => {
    const named = props.members.map((member) => ({
      id: member.agentId,
      name: host.agent(member.agentId)?.name ?? member.agentId,
    }));
    return named.map((member) => ({
      id: member.id,
      label: mentionLabel(member, named),
    }));
  };
  /** A sent message's text as kept: its folded pastes and mentions with it. */
  const stored = (message: MessageView) => ({
    text: message.text,
    blocks: pasteBlocksOf(message.data, message.text),
    mentions: mentionRefs(),
  });
  // A mention opens its member; a file saves, a picture opens.
  const shown = [shownMentions(props.onMember), shownFiles()];
  const stamp = () => messageTime(item().createdAt, props.phone);
  const finishedSteps = () => (active() ? [] : withRealmCalls(steps()));
  const outcome = createReplyOutcome(() => item().status);
  const faceState = () =>
    outcome() ?? (active() ? replyFaceState(item().status, steps()) : "idle");
  const published = () =>
    active()
      ? []
      : uniqueArtifactRefs([
          ...publishedRefs(finishedSteps()),
          ...savedArtifacts(item().data),
        ]);
  const artifacts = () =>
    published().flatMap((ref) => {
      const artifact = host
        .artifacts()
        .find((entry) => entry.id === ref.artifactId);
      return artifact ? [{ ref, artifact }] : [];
    });
  /** Artifacts the reply published that the host's list no longer has: deleted. */
  const goneArtifacts = () =>
    host.state().targets.artifacts
      ? published().filter(
          (ref) =>
            !host.artifacts().some((entry) => entry.id === ref.artifactId),
        )
      : [];
  // While it works, everything is in the window and nothing outside it.
  const widgets = () =>
    finishedSteps().flatMap((step) => {
      const widget = widgetFrom(step);
      return widget ? [widget] : [];
    });
  const question = () =>
    host.pending().find((entry) => entry.replyId === item().id);
  const operation = () => {
    const proposal = captainProposalOf(item());
    return proposal
      ? host
          .list<CaptainOperationView>("captain", "operations")
          .find((op) => op.id === proposal.operationId)
      : undefined;
  };
  const task = () =>
    [
      ...host.tasks(),
      ...host.list<import("@eta/client-contracts").BoardTaskView>(
        "tasks",
        "archived",
      ),
    ].find((entry) => entry.id === item().data.taskId);
  const draftDescription = () =>
    typeof item().data.description === "string"
      ? (item().data.description as string)
      : "";
  const failure = () => {
    if (props.sameFailureAsNext) return uiText("replySameFailure");
    const code = String(item().data.code ?? "");
    const reason = failureReasons[code] ?? "replyFailed";
    // The host's own words say why; after a restart they only repeat it.
    const detail =
      code === "restart" || !item().text ? "" : problemReason(item().text);
    return detail ? `${uiText(reason)} ${detail}` : uiText(reason);
  };
  const discarded = () => item().data.discarded === true;
  const discarding = useSubmit(tasksApi.mutations.discardDraft, {
    errorPolicy: "banner",
  });
  const busy = () => discarding.pending();
  const routineDraft = useRoutineDraftSubmits();
  const routineBusy = routineDraft.busy;
  const stopReply = useStopReply();
  const handoff = useMoveToTask(item, stopReply.asked);
  const rowWidth = signal(0);
  const share = () => (props.phone ? bubbleShare.phone : bubbleShare.desktop);
  const bubbleBorderAndPadding = 2 * (1 + space[12]);
  const measured = () => rowWidth() > 0;
  const lineRoom = () =>
    measured() ? Math.max(0, rowWidth() * share() - bubbleBorderAndPadding) : 0;
  const pictureModes = PictureModes();
  const mediaPictures = computed(() =>
    resolveMediaPictures(props.mediaMessages ?? [], ofFile, mediaCache),
  );
  const openMediaPicture = (key: string) => {
    const at = mediaPictures().findIndex((p) => p.key === key);
    if (at >= 0) openedMedia.set(at);
  };
  /** A chip is laid in the text's line and adds nothing to the bubble's own width, so a
   * bubble that holds one is never narrower than the chip's longest. */
  const holdsChip = () => {
    const compact = pictureModes.mode() !== "expanded";
    const chipIn = (message: MessageView) =>
      !!pasteBlocksOf(message.data, message.text) ||
      (compact && message.text.includes("!["));
    return (
      attached().some((file) => compact || !isPictureType(file.contentType)) ||
      chipIn(item()) ||
      props.additions.some((addition) => chipIn(addition))
    );
  };
  const draftTarget = () => ({
    conversationId: item().conversationId,
    messageId: item().id,
  });
  const isTaskCard = () =>
    item().kind === "task_card" || isCaptainDispatchMessage(item());
  const cardTask = () =>
    isTaskCard() && item().data.deleted !== true ? task() : undefined;
  const deletedTitle = () => {
    const { deleted, title } = item().data;
    return deleted === true && typeof title === "string" ? title.trim() : "";
  };
  const captainName = () => host.agent(item().agentId)?.name ?? "Captain";
  const dispatchedAssigneeName = () => {
    const id = task()?.assigneeAgentId ?? item().mentions[0] ?? null;
    return id ? host.agent(id)?.name : undefined;
  };
  const captainNote = () => {
    const note = item().data.captainNote;
    return typeof note === "string" ? note.trim() : "";
  };
  const card = () => isTaskCard() || item().kind === "task_draft";
  // A draft is one folded line from the moment it exists; a card, which is here because the reader
  // confirmed it, is open. Either way the reader's own choice stands, through a reload.
  const cardIsOpen = () => cardOpen(item().id, isTaskCard());
  const toggleCard = () => setCardOpen(item().id, !cardIsOpen());
  return (
    <View
      {...picker}
      style={{
        alignSelf: "stretch",
        gap: item().author === "user" || card() ? space[4] : replyBlockGap,
        // A review card and a failed reply are one block each, 24 apart.
        paddingVertical: card()
          ? 0
          : review() || item().status === "failed"
            ? space[8]
            : props.phone
              ? 0
              : space[16],
        paddingHorizontal: props.phone || props.compact ? 0 : space[16],
      }}
    >
      <If when={item().author === "user"}>
        <View
          // The row is as wide as the message, whatever the bubble holds: the line's room is
          // the bubble's share of it, less the bubble's border and padding (the bubble itself
          // fits its content, so it cannot be measured for this).
          onLayout={({ bounds }) => rowWidth.set(bounds.size.width)}
          style={{ alignItems: "flex-end", gap: space[4] }}
        >
          <View
            accessibilityLabel={
              props.delivery
                ? uiText(
                    props.delivery.failure ? "sendFailedLabel" : "sendingLabel",
                    { text: item().text },
                  )
                : undefined
            }
            style={{
              maxWidth: props.phone ? bubbleWidth.phone : bubbleWidth.desktop,
              minWidth:
                measured() && holdsChip()
                  ? Math.min(
                      chipMaxWidth + space[2] + bubbleBorderAndPadding,
                      rowWidth() * share(),
                    )
                  : undefined,
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: props.delivery?.failure
                ? c().redFill
                : props.phone
                  ? c().selected
                  : c().surface,
              opacity:
                props.delivery && !props.delivery.failure ? opacity.muted : 1,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
            }}
          >
            <LineRoom.Provider value={lineRoom}>
              <chatText.View
                text={{ ...stored(item()), files: attached() }}
                plugins={shown}
                label={uiText("yourMessage")}
              />
              <InsertedRows
                additions={props.additions}
                leadingDivider={true}
                textOf={stored}
                plugins={shown}
              />
            </LineRoom.Provider>
          </View>
          <If when={props.delivery}>
            {(delivery) => (
              <DeliveryLine
                failure={delivery().failure}
                phone={props.phone}
                onRetry={delivery().onRetry}
                onEdit={delivery().onEdit}
                onDiscard={delivery().onDiscard}
              />
            )}
          </If>
          <If when={!props.delivery}>
            <View style={{ ...row, gap: space[8] }}>
              <Label
                variant="caption"
                tone={props.phone ? "muted" : "faint"}
                tracking={props.phone ? undefined : "caps"}
                style={{
                  textTransform: props.phone ? "none" : "uppercase",
                }}
              >
                {stamp()}
              </Label>
              <InsertTrigger
                canInsert={props.canInsert}
                inserting={props.inserting}
                align="end"
                onInsert={props.onInsert}
                onInsertClose={props.onInsertClose}
                insertPanel={props.insertPanel}
              />
              <If when={canShare() && item().text.trim() !== ""}>
                <Button
                  label={uiText("share")}
                  accessibilityLabel={uiText("shareMessage")}
                  icon="share"
                  tone="ghost"
                  size={control.sm}
                  iconSize={icon.sm}
                  labelVariant="caption"
                  labelTone="muted"
                  controlRef={(node) => {
                    shareUserBtn = node;
                  }}
                  style={{ gap: space[4], paddingHorizontal: space[4] }}
                  onPress={() => {
                    const value = item().text;
                    if (!value.trim()) return;
                    void showShare({
                      text: value,
                      anchor: shareUserBtn,
                    }).catch(() => undefined);
                  }}
                />
              </If>
            </View>
          </If>
        </View>
      </If>
      <If when={isTaskCard() || item().kind === "task_draft"}>
        <If when={isTaskCard() && item().author === "captain"}>
          <View
            testID="captain-task-header"
            style={{
              ...row,
              gap: props.phone ? space[4] : space[8],
            }}
          >
            <AgentFace
              id={item().agentId}
              seed={item().agentId ? undefined : resolveCaptainAvatarSeed(host)}
              size={avatar.sm}
            />
            <Label variant="small" weight={weight.strong}>
              {captainName()}
            </Label>
            <If when={dispatchedAssigneeName()}>
              {(name) => (
                <Label
                  variant="caption"
                  tone="muted"
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {uiText("captainDispatchedTo", { name: name() })}
                </Label>
              )}
            </If>
          </View>
          <If when={captainNote()}>
            {(note) => (
              <View style={{ paddingHorizontal: space[2] }}>
                <chatText.View
                  text={{ text: note(), mentions: mentionRefs() }}
                  plugins={shown}
                  label={uiText("replyOf", { name: captainName() })}
                />
              </View>
            )}
          </If>
        </If>
        <If when={isTaskCard() && !cardTask() && !!host.state().targets.tasks}>
          <EmptyState
            size={deletedTitle() ? "card" : "row"}
            status="empty"
            loading={null}
            error={null}
            empty={
              deletedTitle()
                ? { title: deletedTitle(), description: uiText("taskGone") }
                : { title: uiText("taskGone") }
            }
            style={{
              paddingHorizontal: space[12],
              borderWidth: 1,
              borderColor: c().border,
            }}
          />
        </If>
        <If when={cardTask()}>
          {(value) => (
            <TaskSummary
              controlRef={(node) => {
                action = node;
              }}
              task={value()}
              open={cardIsOpen()}
              onToggle={toggleCard}
              subtasks={
                value().subtasks?.total
                  ? subtasksOf(host.tasks(), value())
                  : undefined
              }
              phone={props.phone}
              onPress={() => props.onTask(value().id)}
            />
          )}
        </If>
        <If when={item().kind === "task_draft"}>
          {/* Folded to one line, as a turn's process is: what it is, its
           * title, that it waits for you and the way to the form. */}
          <Card style={{ alignSelf: "stretch" }}>
            <View
              role={draftDescription() ? "button" : undefined}
              accessibilityLabel={uiText("taskDraft")}
              accessibilityState={
                draftDescription() ? { expanded: cardIsOpen() } : undefined
              }
              onPress={draftDescription() ? toggleCard : undefined}
              hoverStyle={
                draftDescription()
                  ? { backgroundColor: c().selected }
                  : undefined
              }
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                flexWrap: props.phone ? "wrap" : "nowrap",
                columnGap: space[8],
                rowGap: space[4],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                cursor: draftDescription() ? "pointer" : undefined,
              }}
            >
              <If when={draftDescription()}>
                <Icon
                  name={cardIsOpen() ? "down" : "right"}
                  size={icon.sm}
                  tone="faint"
                />
              </If>
              <Label
                tracking="caps"
                variant="caption"
                tone="faint"
                style={{
                  flexShrink: 0,
                  textTransform: "uppercase",
                }}
              >
                {uiText("taskDraft")}
              </Label>
              <Label
                variant="small"
                weight={weight.regular}
                lines={1}
                style={{ flex: 1, minWidth: props.phone ? draftTitleWidth : 0 }}
              >
                {draftTitle(item())}
              </Label>
              <If
                when={
                  typeof item().data.branch === "string"
                    ? (item().data.branch as string)
                    : typeof item().data.base === "string"
                      ? (item().data.base as string)
                      : ""
                }
              >
                {(ref) => (
                  <Label
                    variant="caption"
                    tone="muted"
                    mono
                    lines={1}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {ref()}
                  </Label>
                )}
              </If>
              <If
                when={!discarded()}
                else={
                  <View
                    style={{
                      flexShrink: 0,
                      paddingHorizontal: space[4],
                      borderWidth: 1,
                      borderColor: c().border,
                    }}
                  >
                    <Label variant="caption" tone="faint">
                      {uiText("draftDiscarded")}
                    </Label>
                  </View>
                }
              >
                <View
                  style={{
                    flexShrink: 0,
                    paddingHorizontal: space[4],
                    borderWidth: 1,
                    borderColor: c().warning,
                  }}
                >
                  <Label variant="caption" tone="warningInk">
                    {uiText("draftNeedsConfirming")}
                  </Label>
                </View>
                {/* The draft's actions, as in the design: one
                 * opens the form, and only the form's own confirm creates the
                 * task; the other discards the draft, as the proposals' does. */}
                <Button
                  label={uiText("editAndConfirm")}
                  size={control.sm}
                  controlRef={(node) => {
                    action = node;
                  }}
                  onPress={() => props.onReadDraft(item())}
                />
                <Button
                  label={uiText("discard")}
                  size={control.sm}
                  disabled={host.state().status !== "open"}
                  busy={busy()}
                  onPress={() => void discarding.run(draftTarget())}
                />
              </If>
            </View>
            <If when={cardIsOpen() && draftDescription()}>
              <View
                style={{
                  padding: space[12],
                  borderTopWidth: 1,
                  borderColor: c().border,
                }}
              >
                <chatText.View
                  text={{ text: draftDescription(), mentions: mentionRefs() }}
                  plugins={shown}
                  label={uiText("taskDraft")}
                />
              </View>
            </If>
          </Card>
        </If>
      </If>
      <If when={item().kind === "routine_draft"}>
        {(() => {
          const data = () => routineDraftData(item());
          const rdDiscarded = () => data().discarded === true;
          const scopeLabel = () => {
            const cid = data().conversationId;
            if (!cid) return uiText("autoDraftGlobalScope");
            const name = host.conversation(cid)?.name;
            return uiText("autoDraftGroupScope", { name: name ?? cid });
          };
          const whenText = () =>
            data().scheduleText || data().triggerSummary || "";
          const showBrief = () => {
            const b = (data().brief ?? "").trim();
            return Boolean(b && b !== (data().name ?? "").trim());
          };
          return (
            <View testID="legacy-routine-draft-card">
              <Card
                style={{
                  alignSelf: "stretch",
                  borderRadius: 0,
                  padding: space[12],
                  gap: space[8],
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
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      flexWrap: "wrap",
                      minWidth: 0,
                    }}
                  >
                    <MonoKubaiIcon name="workflow" size={icon.sm} tone="ink" />
                    <Label
                      tracking="caps"
                      variant="caption"
                      tone="muted"
                      style={{ textTransform: "uppercase" }}
                    >
                      {uiText("autoDraftLabel")}
                    </Label>
                    <View
                      style={{
                        paddingHorizontal: space[4],
                        borderWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <Label variant="caption" tone="ink">
                        {routineModeBadgeLabel(data().modeBadge)}
                      </Label>
                    </View>
                    <View
                      style={{
                        paddingHorizontal: space[4],
                        borderWidth: 1,
                        borderColor: c().border,
                      }}
                    >
                      <Label variant="caption" tone="muted">
                        {scopeLabel()}
                      </Label>
                    </View>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: space[4],
                      borderWidth: 1,
                      borderColor: rdDiscarded() ? c().border : c().warning,
                    }}
                  >
                    <Label
                      variant="caption"
                      tone={rdDiscarded() ? "muted" : "warningInk"}
                    >
                      {rdDiscarded()
                        ? uiText("autoDraftDiscarded")
                        : uiText("autoDraftPending")}
                    </Label>
                  </View>
                </View>

                <View style={{ gap: space[4] }}>
                  <Label variant="body" tone="ink" weight={weight.strong}>
                    {routineDraftTitle(item())}
                  </Label>
                  <If when={whenText()}>
                    <Label variant="caption" tone="muted">
                      {whenText()}
                    </Label>
                  </If>
                  <If when={showBrief()}>
                    <Label variant="small" tone="muted" lines={2}>
                      {data().brief}
                    </Label>
                  </If>
                </View>

                <If when={(data().dryRunSteps?.length ?? 0) > 0}>
                  <View
                    testID="legacy-routine-draft-spine"
                    style={{
                      gap: space[8],
                      padding: space[8],
                      borderTopWidth: 1,
                      borderColor: c().border,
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
                      <Label variant="caption" tone="muted">
                        {uiText("autoDryRunPreviewTitle")}
                      </Label>
                      <If when={(data().proposedWrites?.length ?? 0) > 0}>
                        <Label variant="caption" tone="warningInk">
                          {uiText("autoDraftWritesCount", {
                            count: data().proposedWrites?.length ?? 0,
                          })}
                        </Label>
                      </If>
                    </View>
                    <PipelineSpine
                      testID="legacy-routine-draft-pipeline-spine"
                      idPrefix={`legacy-rd-${item().id}`}
                      phone={props.phone}
                      spine={buildRoutineDraftDryRunSpine(data())}
                    />
                  </View>
                </If>

                <If when={!rdDiscarded()}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "flex-end",
                      gap: space[8],
                      flexWrap: "wrap",
                      paddingTop: space[4],
                    }}
                  >
                    <View testID="legacy-routine-draft-edit-btn">
                      <Button
                        label={uiText("edit")}
                        size={control.sm}
                        disabled={Boolean(routineBusy())}
                        onPress={() => props.onEditRoutineDraft?.(item())}
                      />
                    </View>
                    <View testID="legacy-routine-draft-discard-btn">
                      <Button
                        label={uiText("discard")}
                        size={control.sm}
                        disabled={
                          host.state().status !== "open" ||
                          Boolean(routineBusy())
                        }
                        busy={routineBusy() === "discard"}
                        onPress={() =>
                          void routineDraft.discard.run(draftTarget())
                        }
                      />
                    </View>
                    <View testID="legacy-routine-draft-confirm-btn">
                      <Button
                        label={uiText("autoDraftConfirmSave")}
                        tone="primary"
                        size={control.sm}
                        disabled={
                          host.state().status !== "open" ||
                          Boolean(routineBusy())
                        }
                        busy={routineBusy() === "confirm"}
                        onPress={() =>
                          void routineDraft.confirm.run(draftTarget())
                        }
                      />
                    </View>
                  </View>
                </If>
              </Card>
            </View>
          );
        })()}
      </If>
      <If when={item().kind === "routine_card"}>
        {(() => {
          const data = () => routineCardData(item());
          const live = () =>
            host
              .list<RoutineSummary>("routines")
              .find((entry) => entry.id === data().routineId);
          const deleted = () => data().deleted === true;
          const enabled = () => live()?.enabled ?? data().enabled;
          const name = () => live()?.name ?? data().name;
          const canOpen = () => !deleted() && Boolean(data().routineId);
          return (
            <View
              testID="legacy-routine-card"
              role={canOpen() ? "button" : undefined}
              focusable={canOpen()}
              accessibilityLabel={name()}
              onPress={
                canOpen()
                  ? () => props.onOpenRoutine?.(data().routineId)
                  : undefined
              }
              hoverStyle={
                canOpen() ? { backgroundColor: c().selected } : undefined
              }
              focusVisibleStyle={canOpen() ? focusRing(c()) : undefined}
              style={{
                ...row,
                alignSelf: "stretch",
                justifyContent: "space-between",
                gap: space[12],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderWidth: 1,
                borderColor: c().border,
                borderRadius: 0,
                backgroundColor: c().canvas,
                opacity: deleted() ? opacity.disabled : 1,
                cursor: canOpen() ? "pointer" : "default",
              }}
            >
              <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
                <MonoKubaiIcon name="workflow" size={icon.sm} tone="ink" />
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <View
                    style={{
                      ...row,
                      gap: space[8],
                      minWidth: 0,
                      flexWrap: "wrap",
                    }}
                  >
                    <Label
                      variant="small"
                      tone="ink"
                      weight={weight.strong}
                      lines={1}
                      style={{ flexShrink: 1, minWidth: 0 }}
                    >
                      {name()}
                    </Label>
                    <Label variant="caption" tone="muted">
                      {routineModeBadgeLabel(data().modeBadge)}
                    </Label>
                  </View>
                  <If when={data().scheduleText}>
                    <Label variant="caption" tone="muted" lines={1}>
                      {data().scheduleText}
                    </Label>
                  </If>
                </View>
              </View>
              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                <View
                  style={{
                    paddingHorizontal: space[4],
                    borderWidth: 1,
                    borderColor:
                      deleted() || !enabled() ? c().border : c().green,
                  }}
                >
                  <Label
                    variant="caption"
                    tone={deleted() ? "muted" : enabled() ? "green" : "muted"}
                  >
                    {deleted()
                      ? uiText("autoCardDeleted")
                      : enabled()
                        ? uiText("autoCardEnabled")
                        : uiText("autoCardPaused")}
                  </Label>
                </View>
                <If when={canOpen()}>
                  <Icon name="right" size={icon.sm} tone="muted" />
                </If>
              </View>
            </View>
          );
        })()}
      </If>
      <If when={operation()}>
        {(op) => (
          <View style={{ gap: space[4] }}>
            <Proposal operation={op()} />
            <InsertedBlock
              additions={props.additions}
              phone={props.phone}
              textOf={stored}
              plugins={shown}
            />
            <If when={props.canInsert || props.inserting}>
              <View
                style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
              >
                <Label
                  variant="caption"
                  tone={props.phone ? "muted" : "faint"}
                  tracking={props.phone ? undefined : "caps"}
                  style={{
                    textTransform: props.phone ? "none" : "uppercase",
                  }}
                >
                  {stamp()}
                </Label>
                <InsertTrigger
                  canInsert={props.canInsert}
                  inserting={props.inserting}
                  align="end"
                  onInsert={props.onInsert}
                  onInsertClose={props.onInsertClose}
                  insertPanel={props.insertPanel}
                />
              </View>
            </If>
          </View>
        )}
      </If>
      <If
        when={
          item().author !== "user" &&
          !isTaskCard() &&
          item().kind !== "task_draft" &&
          item().kind !== "routine_draft" &&
          item().kind !== "routine_card" &&
          !operation()
        }
      >
        <If
          when={
            (!props.captain &&
              (Boolean(item().agentId) || item().author === "captain")) ||
            groupRequest() !== undefined ||
            stewardResolution() !== undefined
          }
        >
          <View
            style={{
              ...row,
              gap: props.phone && !active() ? space[4] : space[8],
              // The name sits 10 from the first block on wider screens.
              marginBottom: props.phone ? 0 : 10 - replyBlockGap,
            }}
          >
            <AgentFace
              id={
                groupRequest()?.fromAgentId ??
                stewardResolution()?.fromAgentId ??
                item().agentId
              }
              seed={
                item().author === "captain"
                  ? resolveCaptainAvatarSeed(host)
                  : undefined
              }
              size={avatar.md}
              state={faceState()}
            />
            <Label variant="small" weight={weight.strong}>
              {headerName()}
            </Label>
            <If when={item().author === "captain"}>
              <View
                testID={`captain-badge-${item().id}`}
                style={{
                  borderWidth: 1,
                  borderColor: c().border,
                  paddingHorizontal: space[4],
                  paddingVertical: 1,
                }}
              >
                <Label variant="caption" tone="muted">
                  Captain
                </Label>
              </View>
            </If>
            <If when={outboundLabel()}>
              {(badge) => (
                <View
                  testID={`coord-outbound-badge-${item().id}`}
                  style={{
                    borderWidth: 1,
                    borderColor: c().border,
                    paddingHorizontal: space[4],
                    paddingVertical: 1,
                  }}
                >
                  <Label variant="caption" tone="muted" lines={1}>
                    {badge()}
                  </Label>
                </View>
              )}
            </If>
            <If when={stewardResolutionLabel()}>
              {(badge) => (
                <View
                  testID={`coord-resolution-badge-${item().id}`}
                  style={{
                    borderWidth: 1,
                    borderColor: c().border,
                    paddingHorizontal: space[4],
                    paddingVertical: 1,
                  }}
                >
                  <Label variant="caption" tone="muted" lines={1}>
                    {badge()}
                  </Label>
                </View>
              )}
            </If>
            <If when={resolutionLabel()}>
              {(badge) => (
                <View
                  testID={`captain-resolution-badge-${item().id}`}
                  style={{
                    borderWidth: 1,
                    borderColor: c().border,
                    paddingHorizontal: space[4],
                    paddingVertical: 1,
                  }}
                >
                  <Label variant="caption" tone="muted">
                    {badge()}
                  </Label>
                </View>
              )}
            </If>
            <If when={groupRequest()}>
              {(req) => (
                <View
                  testID={`group-request-badge-${item().id}`}
                  style={{
                    borderWidth: 1,
                    borderColor: c().border,
                    paddingHorizontal: space[4],
                    paddingVertical: 1,
                  }}
                >
                  <Label variant="caption" tone="muted" lines={1}>
                    {uiText("captainGroupRequestFrom", {
                      group: req().fromConversationName,
                      agent: headerName(),
                    })}
                  </Label>
                </View>
              )}
            </If>
          </View>
        </If>
        <If
          when={active()}
          else={
            <If when={stepCount()}>
              <View
                role="button"
                accessibilityLabel={uiText("thinkingProcess")}
                onPress={() => process.set(true)}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.md,
                  gap: space[8],
                  paddingHorizontal: space[12],
                  borderWidth: 1,
                  borderColor: c().border,
                  cursor: "pointer",
                }}
              >
                <Icon
                  name="right"
                  size={icon.sm}
                  tone={props.phone ? "faint" : "muted"}
                />
                <Caption
                  text={uiText("thinkingProcess")}
                  style={{ color: c().faint }}
                />
                <If
                  when={brief()}
                  else={
                    <>
                      <View style={{ flex: 1 }} />
                      <Caption
                        mono
                        style={{ color: c().faint }}
                        text={finishedCount()}
                      />
                    </>
                  }
                >
                  <ProcessTally
                    count={finishedCount()}
                    steps={steps()}
                    align="flex-end"
                    // Tool names read as their step rows write them: not in capitals.
                    line={(text) => (
                      <Label variant="caption" tone="faint" mono lines={1}>
                        {text}
                      </Label>
                    )}
                  />
                </If>
              </View>
            </If>
          }
        >
          {/* The reply at work: the whole run in a collapsible window, words included, with the
           * member's Stop. Its 176px body is kept from the start (unless collapsed; Brief lists only the words, at their height), so what comes
           * in moves nothing below it. */}
          <View
            testID="process-window"
            style={{ borderWidth: 1, borderColor: c().border }}
          >
            <View
              style={{
                ...row,
                alignItems: "stretch",
                height:
                  props.phone && handoff.visible() ? control.touch : space[24],
                paddingLeft: space[12],
                justifyContent: "space-between",
                borderBottomWidth: stepsShown() ? 1 : 0,
                borderColor: c().border,
              }}
            >
              <View
                role={brief() ? undefined : "button"}
                accessibilityLabel={uiText("thinkingProcess")}
                accessibilityState={
                  brief() ? undefined : { expanded: !processCollapsed() }
                }
                onPress={
                  brief()
                    ? undefined
                    : () => processCollapsed.set(!processCollapsed())
                }
                style={{
                  ...row,
                  gap: space[4],
                  paddingRight: space[8],
                  flex: 1,
                  minWidth: 0,
                  cursor: brief() ? undefined : "pointer",
                }}
              >
                <If when={!brief()}>
                  <Icon
                    name={processCollapsed() ? "right" : "down"}
                    size={icon.sm}
                    tone="muted"
                  />
                </If>
                <If
                  when={brief() && stepCount()}
                  else={
                    <Label variant="caption" tone="muted" mono lines={1}>
                      {stepCount()
                        ? liveCount()
                        : item().status === "queued"
                          ? uiText("queued")
                          : item().status === "stopping"
                            ? uiText("stopping")
                            : uiText("working")}
                    </Label>
                  }
                >
                  <ProcessTally
                    count={liveCount()}
                    steps={steps()}
                    line={(text) => (
                      <Label variant="caption" tone="muted" mono lines={1}>
                        {text}
                      </Label>
                    )}
                  />
                </If>
              </View>
              <If when={handoff.visible()}>
                <Button
                  testID={`move-to-task-${item().id}`}
                  label={handoff.label()}
                  tone="ghost"
                  size={props.phone ? control.touch : control.sm}
                  labelVariant="caption"
                  labelWeight={weight.strong}
                  focusRingKind="inset"
                  style={{
                    alignSelf: "stretch",
                    height: "auto",
                    paddingHorizontal: space[8],
                    borderWidth: 0,
                    borderLeftWidth: 1,
                    borderColor: c().border,
                  }}
                  disabled={handoff.pending()}
                  dimDisabled={false}
                  onPress={handoff.move}
                />
              </If>
              <Button
                label={uiText("stop")}
                tone="ghost"
                size={control.sm}
                labelVariant="caption"
                labelWeight={weight.strong}
                focusRingKind="inset"
                style={{
                  alignSelf: "stretch",
                  height: "auto",
                  paddingHorizontal: space[8],
                  borderWidth: 0,
                  borderLeftWidth: 1,
                  borderColor: c().border,
                }}
                disabled={item().status === "stopping"}
                busy={stopReply.asked() && item().status !== "stopping"}
                onPress={() =>
                  stopReply.stop({
                    conversationId: item().conversationId,
                    messageId: item().id,
                  })
                }
              />
            </View>
            <If
              when={brief()}
              else={
                <If when={stepsShown()}>
                  <ProcessWindow height={processWindowHeight}>
                    <Each of={steps()} key={(step) => step.id}>
                      {(step) => <ProcessStep value={step()} />}
                    </Each>
                  </ProcessWindow>
                </If>
              }
            >
              {/* Brief: the words as they come, at their own height. */}
              <Each of={shownSteps()} key={(step) => step.id}>
                {(step) => <ProcessStep value={step()} />}
              </Each>
            </If>
          </View>
          {/* The whole run, in the panel a task run is read in. Before the
           * first step there is nothing more to see: kept, so the first step
           * moves nothing. */}
          <View
            style={{
              ...row,
              justifyContent: "flex-end",
              paddingRight: space[8],
              opacity: stepCount() ? 1 : 0,
            }}
          >
            <View
              role="button"
              accessibilityLabel={uiText("processViewMore")}
              onPress={stepCount() ? () => process.set(true) : undefined}
              hoverStyle={{ opacity: opacity.muted }}
              focusVisibleStyle={focusRing(c())}
              style={{ cursor: stepCount() ? "pointer" : undefined }}
            >
              <Label variant="caption" tone="muted">
                {uiText("processViewMore")}
              </Label>
            </View>
          </View>
        </If>
        <If when={handoff.failed()}>
          <Label tone="warning">{uiText("handoffIncomplete")}</Label>
        </If>
        <If when={item().status === "failed" && !review()}>
          {/* A failed reply is its time, then why, as a warning line, plus Retry when available. */}
          <View style={{ gap: space[8] }}>
            <Label
              tracking="caps"
              variant="caption"
              tone="muted"
              style={{ textTransform: "uppercase" }}
            >
              {messageTime(item().createdAt, false)}
            </Label>
            <Label tone="warning">{`⚠ ${failure()}`}</Label>
            <If when={props.onRetry}>
              <View style={row}>
                <Button
                  label={uiText("retry")}
                  icon="refresh"
                  size={control.sm}
                  iconSize={icon.sm}
                  labelVariant="caption"
                  style={{ gap: space[4], paddingHorizontal: space[8] }}
                  onPress={() => props.onRetry?.()}
                />
              </View>
            </If>
          </View>
        </If>
        <If
          when={review()}
          else={
            <If when={shownAnswer()}>
              {(finished) => {
                const collapsible = () =>
                  isCollapsibleAgentReply({
                    text: finished().text,
                    status: item().status,
                    phone: props.phone,
                  });
                const expanded = () =>
                  !collapsible() || replyExpanded(item().id);
                const collapsed = () =>
                  collapsible() && !replyExpanded(item().id);
                return (
                  <If
                    when={collapsible()}
                    else={
                      <View
                        testID="reply-answer"
                        ref={(node) => {
                          reply = node;
                        }}
                        style={{ paddingHorizontal: space[2] }}
                      >
                        <chatText.View
                          text={{
                            text: finished().text,
                            mentions: mentionRefs(),
                            files: attached(),
                          }}
                          plugins={shown}
                          label={uiText("replyOf", {
                            name:
                              host.agent(item().agentId)?.name ??
                              uiText("agent"),
                          })}
                          onDraft={props.onWidgetDraft}
                          onSelectionChange={(event) =>
                            props.onSelectionChange?.(event, reply)
                          }
                        />
                      </View>
                    }
                  >
                    <View
                      testID="reply-answer"
                      ref={(node) => {
                        reply = node;
                      }}
                      style={{
                        paddingHorizontal: space[2],
                        gap: space[8],
                      }}
                    >
                      <View
                        testID="reply-body"
                        style={{
                          position: "relative",
                          ...(collapsed()
                            ? {
                                maxHeight: collapsedReplyMaxHeight(props.phone),
                                overflow: "hidden",
                                borderBottomWidth: 1,
                                borderColor: c().border,
                              }
                            : {}),
                        }}
                      >
                        <chatText.View
                          text={{
                            text: finished().text,
                            mentions: mentionRefs(),
                            files: [],
                          }}
                          plugins={shown}
                          label={uiText("replyOf", {
                            name:
                              host.agent(item().agentId)?.name ??
                              uiText("agent"),
                          })}
                          onDraft={props.onWidgetDraft}
                          onSelectionChange={(event) =>
                            props.onSelectionChange?.(event, reply)
                          }
                        />
                        <If when={collapsed()}>
                          <View
                            testID="reply-collapse-fade"
                            style={{
                              position: "absolute",
                              left: 0,
                              right: 0,
                              bottom: 0,
                              height: space[48],
                              pointerEvents: "none",
                              backgroundImage: canvasFadeGradient(c().canvas),
                            }}
                          />
                        </If>
                      </View>
                      <View
                        testID="reply-collapse-toggle"
                        role="button"
                        focusable
                        accessibilityLabel={uiText(
                          collapsed() ? "expandReply" : "collapseReply",
                        )}
                        accessibilityState={{ expanded: expanded() }}
                        hitSlop={
                          props.phone || touchScreen
                            ? touchReplyToggleHitSlop
                            : undefined
                        }
                        onMouseEnter={() => {
                          if (canHover) replyToggleHovered.set(true);
                        }}
                        onMouseLeave={() => replyToggleHovered.set(false)}
                        onPress={() => {
                          const nextOpen = toggleReplyExpanded(item().id);
                          if (!nextOpen) keepCollapsedReplyInView(reply);
                        }}
                        hoverStyle={
                          canHover
                            ? {
                                backgroundColor: c().selected,
                                borderColor: c().strong,
                              }
                            : undefined
                        }
                        activeStyle={{ opacity: opacity.hover }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          alignSelf: "flex-start",
                          height: control.sm,
                          paddingHorizontal: space[8],
                          gap: space[4],
                          borderWidth: 1,
                          borderColor: c().border,
                          backgroundColor: c().surface,
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            transform: [
                              { rotate: collapsed() ? "0deg" : "180deg" },
                            ],
                          }}
                        >
                          <Icon
                            name="down"
                            size={icon.sm}
                            tone={replyToggleHovered() ? "ink" : "muted"}
                          />
                        </View>
                        <Label
                          variant="caption"
                          tone={replyToggleHovered() ? "ink" : "mutedInk"}
                          weight={weight.regular}
                        >
                          {uiText(
                            collapsed() ? "expandReply" : "collapseReply",
                          )}
                        </Label>
                      </View>
                      <If when={attached().length > 0}>
                        <chatText.View
                          text={{ text: "", files: attached() }}
                          plugins={shown}
                          label={uiText("replyOf", {
                            name:
                              host.agent(item().agentId)?.name ??
                              uiText("agent"),
                          })}
                        />
                      </If>
                    </View>
                  </If>
                );
              }}
            </If>
          }
        >
          {(items) => (
            <View style={{ gap: space[4] }}>
              <CaptainReview
                items={items()}
                time={messageTime(item().createdAt, false)}
                onPending={props.onPending}
              />
              <InsertedBlock
                additions={props.additions}
                phone={props.phone}
                textOf={stored}
                plugins={shown}
              />
              <If when={props.canInsert || props.inserting}>
                <View
                  style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
                >
                  <Label
                    variant="caption"
                    tone={props.phone ? "muted" : "faint"}
                    tracking={props.phone ? undefined : "caps"}
                    style={{
                      textTransform: props.phone ? "none" : "uppercase",
                    }}
                  >
                    {stamp()}
                  </Label>
                  <InsertTrigger
                    canInsert={props.canInsert}
                    inserting={props.inserting}
                    align="end"
                    onInsert={props.onInsert}
                    onInsertClose={props.onInsertClose}
                    insertPanel={props.insertPanel}
                  />
                </View>
              </If>
            </View>
          )}
        </If>
        <If when={item().status === "stopped"}>
          <Label variant="small" tone="muted">
            {uiText("replyStopped")}
          </Label>
        </If>
        <If when={mediaPictures().length > 0}>
          <View testID="legacy-media-gallery">
            <If
              when={pictureModes.mode() === "expanded"}
              else={
                <View
                  testID="legacy-media-compact-row"
                  style={{ ...row, flexWrap: "wrap", gap: space[4] }}
                >
                  <Each of={mediaPictures()} key={(pic) => pic.key}>
                    {(pic) => (
                      <PictureChip
                        picture={pic()}
                        detail={pic().description}
                        onOpen={() => openMediaPicture(pic().key)}
                      />
                    )}
                  </Each>
                </View>
              }
            >
              <PictureCards
                pictures={mediaPictures()}
                onOpen={openMediaPicture}
                flush
              />
            </If>
            <Lightbox
              pictures={mediaPictures}
              index={openedMedia}
              onIndex={openedMedia.set}
            />
          </View>
        </If>
        <Each of={widgets()} key={(widget) => widget.id}>
          {(widget) => (
            <Widget value={widget()} onDraft={props.onWidgetDraft} />
          )}
        </Each>
        <Each
          of={artifacts()}
          key={(entry) => `${entry.ref.artifactId}:${entry.ref.version}`}
        >
          {(entry) => (
            <ArtifactRow
              artifact={entry().artifact}
              version={entry().ref.version}
              onPress={() =>
                props.onArtifact(entry().artifact, entry().ref.version)
              }
            />
          )}
        </Each>
        <Each
          of={goneArtifacts()}
          key={(ref) => `${ref.artifactId}:${ref.version}`}
        >
          {() => (
            <EmptyState
              size="row"
              status="empty"
              loading={null}
              error={null}
              empty={{ title: uiText("artifactDeleted") }}
              style={{ paddingHorizontal: 0 }}
            />
          )}
        </Each>
        <If when={question()}>{(entry) => <Question item={entry()} />}</If>
        <If when={(props.watches?.length ?? 0) > 0}>
          <ReplyWatches
            conversationId={item().conversationId}
            messageId={item().id}
            phone={props.phone}
            watches={props.watches ?? EMPTY_WATCHES}
          />
        </If>
        <If when={!review() && item().status !== "failed"}>
          <View style={{ ...row, gap: space[8] }}>
            <Label
              variant="caption"
              tone={props.phone ? "muted" : "faint"}
              tracking={props.phone ? undefined : "caps"}
              style={{
                textTransform: props.phone ? "none" : "uppercase",
              }}
            >
              {stamp()}
            </Label>
            <InsertTrigger
              canInsert={props.canInsert}
              inserting={props.inserting}
              align="start"
              onInsert={props.onInsert}
              onInsertClose={props.onInsertClose}
              insertPanel={props.insertPanel}
            />
            <If when={!active() && answer()}>
              <Button
                label={uiText("copy")}
                icon="copy"
                tone="ghost"
                size={control.sm}
                iconSize={icon.sm}
                labelVariant="caption"
                labelTone="muted"
                style={{ gap: space[4], paddingHorizontal: space[4] }}
                onPress={() =>
                  void host.action(async () => {
                    const value = answer();
                    if (!value) return;
                    await Clipboard.writeText(value);
                    showToast({ title: uiText("copied") });
                  })
                }
              />
              <If when={canShare()}>
                <Button
                  label={uiText("share")}
                  accessibilityLabel={uiText("shareMessage")}
                  icon="share"
                  tone="ghost"
                  size={control.sm}
                  iconSize={icon.sm}
                  labelVariant="caption"
                  labelTone="muted"
                  controlRef={(node) => {
                    shareReplyBtn = node;
                  }}
                  style={{ gap: space[4], paddingHorizontal: space[4] }}
                  onPress={() => {
                    const value = answer();
                    if (!value) return;
                    void showShare({
                      title: host.agent(item().agentId)?.name ?? undefined,
                      text: value,
                      anchor: shareReplyBtn,
                    }).catch(() => undefined);
                  }}
                />
              </If>
            </If>
            <If when={!active() && props.onRetry}>
              <Button
                label={uiText("retry")}
                icon="refresh"
                tone="ghost"
                size={control.sm}
                iconSize={icon.sm}
                labelVariant="caption"
                labelTone="muted"
                style={{ gap: space[4], paddingHorizontal: space[4] }}
                onPress={() => props.onRetry?.()}
              />
            </If>
          </View>
        </If>
        <If when={!review()}>
          <InsertedBlock
            additions={props.additions}
            phone={props.phone}
            textOf={stored}
            plugins={shown}
          />
        </If>
      </If>
      <If when={process()}>
        <RunPanel
          title={uiText("processOf", {
            name: host.agent(item().agentId)?.name ?? uiText("agent"),
          })}
          phone={props.phone}
          onClose={() => process.set(false)}
        >
          <MemberRun
            session={memberSession()}
            agentId={item().agentId ?? ""}
            phone={props.phone}
            reply={item()}
            onClose={() => process.set(false)}
          />
        </RunPanel>
      </If>
    </View>
  );
}
