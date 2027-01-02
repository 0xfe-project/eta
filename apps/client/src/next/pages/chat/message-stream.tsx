import type {
  ArtifactView,
  AttachmentView,
  BoardTaskView,
  CaptainOperationView,
  ChannelMessageMark,
  ChannelView,
  ConversationWatchView,
  InteractionView,
  MemberView,
  MessageView,
  RoutineSummary,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import type { MentionRef } from "@eta/client-contracts/composer-markdown";
import type { JSX, ListRef, ViewRef, ViewStyle } from "nsh";
import type {
  QuoteSelectionController,
  TextSelection,
} from "../../../app/quote-selection";
import type { LoadState } from "../../../services/load-status";
import type { ChatWidth } from "../../../shared/appearance-types";
import type { FoldedTimelineMessage } from "../../../shared/chat-timeline";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import type { ShownPicture } from "../../../shared/picture-viewer-state";
import type { light } from "../../../shared/theme";
import {
  attachmentVideoType,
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
import { fileSize, pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import {
  cleanup,
  Clipboard,
  computed,
  context,
  effect,
  Image,
  List,
  Overlay,
  platform,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { onWindows } from "../../../app/platform";
import { createQuoteSelection } from "../../../app/quote-selection";
import { uiText, useText } from "../../../i18n";
import {
  AttachmentFiles,
  attachmentLabel,
} from "../../../services/attachment-files";
import { follow, useHost } from "../../../services/host";
import { PictureModes } from "../../../services/picture-mode";
import {
  resolveMediaPictures,
  useAttachmentPictures,
} from "../../../services/pictures";
import { ProcessDetails } from "../../../services/process-detail";
import { groupWatchesByTurnMessageId } from "../../../shared/active-watches";
import { chatMaxWidth } from "../../../shared/appearance-types";
import {
  createReplyOutcome,
  replyFaceState,
} from "../../../shared/avatar-state";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { reviewItemsOf } from "../../../shared/captain-review";
import {
  channelAccountName,
  channelMessageParts,
  channelSenderName,
  channelSenderProfile,
  PLATFORM_LOGO_SOURCES,
} from "../../../shared/channel-message";
import {
  findStreamEntryIndex,
  operationForProposalMessage,
  unattachedConversationProposals,
  unattachedConversationQuestions,
} from "../../../shared/chat-decisions";
import {
  createdTaskRefs,
  draftData,
  draftTitle,
  taskExecutorId,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import {
  failedReplyDetails,
  sameFailureAsNext,
} from "../../../shared/chat-message-helpers";
import {
  hasNewAppendedUserMessage,
  isAwayFromBottom,
  shouldAutoLoadOlder,
} from "../../../shared/chat-scroll";
import {
  attachedFilesOf,
  channelMarkOf,
  filterTimelineMessages,
  foldConsecutiveAgentCards,
  isSystemNotice,
  systemNoticeText,
} from "../../../shared/chat-timeline";
import {
  useMoveToTask,
  useStopReply,
} from "../../../shared/conversation-actions";
import {
  draftAsDrafted,
  settledDraftMessage,
  useTaskDraftSubmits,
} from "../../../shared/decision-submits";
import { LineRoom } from "../../../shared/editor-skin-types";
import {
  resolveAgentAvatarSeed,
  resolveCaptainAvatarSeed,
} from "../../../shared/etavatar";
import { indexInserts } from "../../../shared/insert-message";
import { activeReply } from "../../../shared/member-status";
import { messageTime } from "../../../shared/message-time";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { canHover, touchScreen } from "../../../shared/pointer";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  processStepCount,
  shownProcessSteps,
} from "../../../shared/process-helpers";
import {
  canvasFadeGradient,
  collapsedReplyMaxHeight,
  isCollapsibleAgentReply,
  keepCollapsedReplyInView,
  replyExpanded,
  toggleReplyExpanded,
} from "../../../shared/reply-collapse";
import { routineReportDeliveryOf } from "../../../shared/routines/automations";
import { animateFollow } from "../../../shared/scroll-follow";
import { showShare, useShareAvailable } from "../../../shared/system-share";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { widgetFrom } from "../../../shared/widget/widget-core";
import {
  KubaiIcon,
  NextEmptyState,
  nextHintTooltip,
  NextMarkdown,
  NextMessagesSkeleton,
  NextScroll,
  NextStatusBanner,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import {
  NextPictureCards,
  NextPictureChip,
  NextPictureLightbox,
} from "../../ui/markdown-pictures";
import { NextCaptainReview } from "./captain-review";
import { cardOpen, setCardOpen } from "./card-folds";
import {
  NextProposalCard,
  NextQuestionCard,
  NextRoutineCard,
  NextRoutineDraftCard,
} from "./decision-cards";
import { NextInsertedAdditions, NextInsertTrigger } from "./insert-message";
import { NextProcessModal } from "./process-modal";
import {
  NextProcessStep,
  NextProcessTally,
  NextProcessWindow,
  NextSpinner,
} from "./process-step";
import { NextReplyWatches } from "./reply-watches";
import { NextWidgetCard } from "./widget-card";

// design-value: ~68ch reading measure at 14px Colorful prose in Standard chat width
const standardProseMaxWidth = 680;
// design-value: concept v73 .att-tile fixed height is 102px for equal-height horizontal cards
const attachmentTileHeight = 102;
const attachmentTileWidth = 248;
// design-value: match 10px caption text inside 18px mini draft action button
const draftActionSpinnerSize = 10;
// The sender's face acts out what its reply is doing, which does not read below 28px.
const messageAvatarSize = control.md;
// design-value: concept v73 user bubble max-width is 80%
const userBubbleShare = 0.8;
const userBubbleMaxWidth = "80%";
// Height (px) of the live process scroll window, matching legacy ProcessWindow.
const EMPTY_RECIPIENTS: string[] = [];
const EMPTY_ADDITIONS: MessageView[] = [];
const EMPTY_WATCHES: readonly ConversationWatchView[] = [];
const processWindowHeight = 176;
// design-value: centered system notice max width matching legacy noticeWidth (560px)
const noticeMaxWidth = 560;
const autoLoadScrollThreshold = 120;
const touchReplyToggleHitSlop = (control.touch - control.sm) / 2;

/** Test-only hook observing `AttachmentTile` view mount/unmount and node reference identity. */
export const AttachmentTileRefProbe = context<
  ((key: string, node: ViewRef | null) => void) | undefined
>(undefined);

interface ResolvedAttachment {
  key: string;
  /** `gone` keeps a deleted task or artifact visible without an open action. */
  kind: "artifact" | "task" | "draft" | "file" | "gone";
  typeLabel: string;
  pillText: string;
  pillTone: "blue" | "green" | "warning" | "red" | "muted";
  title: string;
  meta: string;
  artifact?: ArtifactView;
  artifactVersion?: number;
  task?: BoardTaskView;
  taskId?: string;
  draftMessage?: MessageView;
  draftPending?: boolean;
  file?: AttachmentView;
}

function fileTypeBadge(
  file: Pick<AttachmentView, "name" | "contentType">,
): string {
  const dot = file.name.lastIndexOf(".");
  if (dot > 0 && dot < file.name.length - 1) {
    const ext = file.name.slice(dot + 1).trim();
    if (ext.length > 0 && ext.length <= 6 && /^[a-z0-9]+$/i.test(ext)) {
      return ext.toUpperCase();
    }
  }
  const slash = file.contentType.indexOf("/");
  if (slash >= 0 && slash < file.contentType.length - 1) {
    const sub =
      file.contentType
        .slice(slash + 1)
        .split(";")[0]
        ?.trim() ?? "";
    if (sub.length > 0 && sub.length <= 8) return sub.toUpperCase();
  }
  return uiText("fileKind").toUpperCase();
}

function pillColors(
  tone: ResolvedAttachment["pillTone"],
  c: ReturnType<ReturnType<typeof colors>>,
) {
  switch (tone) {
    case "blue":
      return { bg: c.blueFill, fg: "blue" as const };
    case "green":
      return { bg: c.greenFill, fg: "green" as const };
    case "warning":
      return { bg: c.warningFill, fg: "warningInk" as const };
    case "red":
      return { bg: c.redFill, fg: "red" as const };
    default:
      return { bg: c.selected, fg: "mutedInk" as const };
  }
}

function taskPillTone(status: string): ResolvedAttachment["pillTone"] {
  switch (status) {
    case "in_progress":
      return "green";
    case "in_review":
      return "blue";
    case "blocked":
      return "red";
    default:
      return "muted";
  }
}

/**
 * Resting and hover chrome for `AttachmentTile` cards inside `next-att-tray`.
 * Keeps resting `shadow.btn` (`cardStyle`) with zero `shadow.float` halo and constant border widths.
 */
function attachmentTileStyles(
  c: typeof light,
  options?: { highlighted?: boolean; clickable?: boolean },
): { style: ViewStyle; hoverStyle: ViewStyle } {
  const el = nextElevation(c);
  const highlighted = Boolean(options?.highlighted);
  const clickable = options?.clickable ?? true;
  return {
    style: {
      position: "relative",
      flexGrow: 0,
      flexShrink: 0,
      width: attachmentTileWidth,
      height: attachmentTileHeight,
      paddingVertical: space[8],
      paddingHorizontal: space[12],
      borderRadius: radius.lg,
      ...el.cardStyle,
      ...(highlighted
        ? {
            borderWidth: border.thick,
            borderColor: c.blue,
          }
        : {}),
      justifyContent: "space-between",
      gap: space[4],
      overflow: "hidden",
      cursor: clickable ? "pointer" : "default",
    },
    hoverStyle: {
      backgroundColor: el.cardHover,
      ...(el.isDark && !highlighted ? { borderColor: el.cardBorderHover } : {}),
    },
  };
}

function AttachmentTile(props: {
  item: ResolvedAttachment;
  highlighted?: boolean;
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
  onEditDraft?: (draft: MessageView, initialMode: "edit" | "preview") => void;
  onMessageUpdated?: (message: MessageView) => void;
}) {
  const host = useHost();
  const attachmentFiles = AttachmentFiles();
  const c = colors();
  const text = useText();
  const draft = useTaskDraftSubmits();
  const busy = draft.busy;
  const isBusy = () => busy() !== "";
  const isSavingFile = () =>
    props.item.kind === "file" &&
    props.item.file !== undefined &&
    attachmentFiles?.busy() === props.item.file.id;
  const refProbe = AttachmentTileRefProbe();
  const probeKey = props.item.key;
  let mountedNode: ViewRef | null = null;
  cleanup(() => {
    if (mountedNode) refProbe?.(probeKey, null);
  });

  function attachContextMenu(node: ViewRef | null) {
    if (node !== mountedNode) {
      if (mountedNode && !node) refProbe?.(probeKey, null);
      mountedNode = node;
      if (node) refProbe?.(probeKey, node);
    }
    if (!node || platform.os !== "web") return;
    const item = props.item;
    if (item.kind !== "artifact" || !item.artifact) return;
    const artifact = item.artifact;
    const version = item.artifactVersion;
    const el = node as unknown as {
      addEventListener?: (
        type: string,
        fn: (e: {
          ctrlKey?: boolean;
          metaKey?: boolean;
          preventDefault?: () => void;
        }) => void,
      ) => void;
    };
    el.addEventListener?.("contextmenu", (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault?.();
        void host.action(() =>
          openArtifactInBrowser(host, artifact.id, version),
        );
      }
    });
  }

  async function confirmDraft() {
    const msg = props.item.draftMessage;
    if (!msg) return;
    await draft.confirm.run(draftAsDrafted(msg), {
      onSuccess: (result) => {
        const settled = settledDraftMessage(result);
        if (settled) props.onMessageUpdated?.(settled);
      },
    });
  }

  async function rejectDraft() {
    const msg = props.item.draftMessage;
    if (!msg) return;
    await draft.discard.run(
      { conversationId: msg.conversationId, messageId: msg.id },
      {
        onSuccess: ({ message }) => {
          if (message) props.onMessageUpdated?.(message);
        },
      },
    );
  }

  function handlePress(event?: {
    modifiers?: {
      platform?: boolean;
      control?: boolean;
      shift?: boolean;
      alt?: boolean;
    };
  }) {
    const item = props.item;
    if (item.kind === "artifact" && item.artifact) {
      const artifact = item.artifact;
      if (isBrowserPickerModifier(event?.modifiers)) {
        void host.action(() =>
          openArtifactInBrowser(host, artifact.id, item.artifactVersion, {
            modifiers: event?.modifiers,
          }),
        );
        return;
      }
      props.onOpenArtifact(artifact, item.artifactVersion);
    } else if (item.kind === "task") {
      const openId = item.taskId ?? item.task?.id;
      if (openId) props.onOpenTask(openId);
    } else if (item.kind === "file" && item.file) {
      attachmentFiles?.open(item.file, mountedNode);
    }
  }

  const clickable = () =>
    props.item.kind !== "draft" && props.item.kind !== "gone";
  const video = () =>
    props.item.file &&
    attachmentVideoType(props.item.file.name, props.item.file.contentType);
  const tileAccessibilityLabel = () =>
    props.item.kind === "file" && props.item.file
      ? attachmentLabel(props.item.file)
      : props.item.title;
  const pill = () => pillColors(props.item.pillTone, c());
  const tileStyles = () =>
    attachmentTileStyles(c(), {
      highlighted: props.highlighted,
      clickable: clickable(),
    });

  return (
    <View
      ref={attachContextMenu}
      testID={`next-att-tile-${props.item.kind}`}
      role={clickable() ? "button" : undefined}
      accessibilityLabel={tileAccessibilityLabel()}
      accessibilityState={
        props.item.kind === "file" ? { busy: isSavingFile() } : undefined
      }
      onPress={clickable() ? handlePress : undefined}
      onContextMenu={
        clickable()
          ? (event) => {
              if (platform.os === "web") return;
              const item = props.item;
              if (item.kind !== "artifact" || !item.artifact) return;
              if (
                !event.modifiers.control &&
                !event.modifiers.platform &&
                !isBrowserPickerModifier(event.modifiers)
              ) {
                return;
              }
              const artifact = item.artifact;
              void host.action(() =>
                openArtifactInBrowser(host, artifact.id, item.artifactVersion, {
                  modifiers: event.modifiers,
                }),
              );
            }
          : undefined
      }
      hoverStyle={tileStyles().hoverStyle}
      focusVisibleStyle={clickable() ? focusRing(c()) : undefined}
      style={tileStyles().style}
    >
      <If when={props.highlighted}>
        <View
          testID={`next-jump-highlight-${props.item.draftMessage ? `d:${props.item.draftMessage.id}` : props.item.key}`}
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
        testID={
          props.item.kind === "draft" ? "next-draft-inspect-btn" : undefined
        }
        role={props.item.kind === "draft" ? "button" : undefined}
        accessibilityLabel={
          props.item.kind === "draft" ? props.item.title : undefined
        }
        accessibilityState={
          props.item.kind === "draft" ? { disabled: isBusy() } : undefined
        }
        onPress={
          props.item.kind === "draft" && !isBusy()
            ? () => {
                if (props.item.draftMessage) {
                  props.onEditDraft?.(props.item.draftMessage, "preview");
                }
              }
            : undefined
        }
        style={{
          minWidth: 0,
          gap: space[4],
          cursor:
            props.item.kind === "draft"
              ? isBusy()
                ? "default"
                : "pointer"
              : undefined,
        }}
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[4], minWidth: 0 }}>
            <KubaiIcon
              name={
                props.item.kind === "file"
                  ? "file"
                  : props.item.taskId || props.item.kind === "draft"
                    ? "tasks"
                    : "artifact"
              }
              sm
            />
            <NextText
              variant="caption"
              tone="muted"
              weight={weight.strong}
              mono
            >
              {props.item.typeLabel}
            </NextText>
          </View>
          <If when={props.item.pillText !== ""}>
            <View
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: pill().bg,
                flexShrink: 0,
              }}
            >
              <NextText
                variant="caption"
                tone={pill().fg}
                weight={weight.medium}
              >
                {props.item.pillText}
              </NextText>
            </View>
          </If>
        </View>

        <NextText variant="small" weight={weight.strong} lines={2}>
          {props.item.title}
        </NextText>
      </View>

      <If when={props.item.kind !== "gone"}>
        <View
          testID="next-att-tile-footer"
          style={{
            ...row,
            height: control.sm,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <NextText
            variant="caption"
            tone="muted"
            tabular
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {props.item.meta}
          </NextText>

          <If
            when={props.item.kind === "draft" && props.item.draftPending}
            else={
              <If
                when={isSavingFile()}
                else={
                  <KubaiIcon
                    name={
                      props.item.kind === "artifact"
                        ? "external"
                        : props.item.kind === "file"
                          ? video()
                            ? "play"
                            : "download"
                          : "right"
                    }
                    sm
                  />
                }
              >
                <NextSpinner
                  size={draftActionSpinnerSize}
                  tone="muted"
                  testID="next-att-file-saving"
                />
              </If>
            }
          >
            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              <View
                testID="next-draft-edit-btn"
                role="button"
                accessibilityLabel={text("nextEdit")}
                accessibilityState={{ disabled: isBusy() }}
                onPress={
                  isBusy()
                    ? undefined
                    : () => {
                        if (props.item.draftMessage) {
                          props.onEditDraft?.(props.item.draftMessage, "edit");
                        }
                      }
                }
                hoverStyle={
                  isBusy() ? undefined : { backgroundColor: c().selected }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  paddingVertical: space[2],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  opacity: isBusy() ? opacity.disabled : 1,
                  cursor: isBusy() ? "default" : "pointer",
                }}
              >
                <KubaiIcon name="pencil" sm />
              </View>
              <View
                testID="next-draft-reject-btn"
                role="button"
                accessibilityLabel={text("nextDiscard")}
                accessibilityState={{
                  disabled: isBusy(),
                  busy: busy() === "discard",
                }}
                onPress={isBusy() ? undefined : () => void rejectDraft()}
                hoverStyle={
                  isBusy() ? undefined : { backgroundColor: c().selected }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  opacity:
                    isBusy() && busy() !== "discard" ? opacity.disabled : 1,
                  cursor: isBusy() ? "default" : "pointer",
                }}
              >
                <If when={busy() === "discard"}>
                  <NextSpinner
                    size={draftActionSpinnerSize}
                    tone="muted"
                    testID="next-draft-reject-spinner"
                  />
                </If>
                <NextText variant="caption" tone="muted">
                  {text("nextDiscard")}
                </NextText>
              </View>
              <View
                testID="next-draft-confirm-btn"
                role="button"
                accessibilityLabel={text("nextConfirm")}
                accessibilityState={{
                  disabled: isBusy(),
                  busy: busy() === "confirm",
                }}
                onPress={isBusy() ? undefined : () => void confirmDraft()}
                hoverStyle={isBusy() ? undefined : { opacity: opacity.hover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  backgroundColor: c().button,
                  opacity:
                    isBusy() && busy() !== "confirm" ? opacity.disabled : 1,
                  cursor: isBusy() ? "default" : "pointer",
                }}
              >
                <If when={busy() === "confirm"}>
                  <NextSpinner
                    size={draftActionSpinnerSize}
                    tone="buttonInk"
                    testID="next-draft-confirm-spinner"
                  />
                </If>
                <NextText
                  variant="caption"
                  tone="buttonInk"
                  weight={weight.strong}
                >
                  {text("nextConfirm")}
                </NextText>
              </View>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

function messageActionBarStyle(revealed: boolean): ViewStyle {
  return {
    ...row,
    gap: space[4],
    height: control.sm,
    opacity: revealed ? 1 : 0,
  };
}

function MessageActionButton(props: {
  testID: string;
  buttonRef?: (node: ViewRef) => void;
  icon: "copy" | "check" | "refresh" | "share";
  iconTone?: "muted" | "ink" | "green";
  label: string;
  tooltipAlign?: "start" | "center" | "end";
  onPress: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const hovered = signal(false);

  return (
    <View
      ref={props.buttonRef}
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      tooltip={nextHintTooltip(props.label, {
        placement: "bottom",
        align: props.tooltipAlign ?? "center",
      })}
      onPress={props.onPress}
      hitSlop={touchScreen ? (control.touch - control.sm) / 2 : undefined}
      onMouseEnter={() => {
        if (canHover) hovered.set(true);
      }}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        canHover
          ? {
              backgroundColor: el().isDark ? el().cardHover : c().selected,
            }
          : undefined
      }
      activeStyle={{
        backgroundColor: el().isDark ? el().cardHover : c().selected,
        opacity: opacity.hover,
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.sm,
        height: control.sm,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        cursor: "pointer",
      }}
    >
      <KubaiIcon
        name={props.icon}
        sm
        tone={props.iconTone ?? (hovered() ? "ink" : "muted")}
        hovered={hovered()}
      />
    </View>
  );
}

function MessageCopyButton(props: {
  messageId: string;
  text: string;
  tooltipAlign?: "start" | "center" | "end";
}) {
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let previousId: string | undefined;

  effect(() => {
    const id = props.messageId;
    if (id !== previousId) {
      clearTimeout(timer);
      copied.set(false);
    }
    previousId = id;
  });

  cleanup(() => clearTimeout(timer));

  const label = () => (copied() ? uiText("copied") : uiText("copyAction"));

  return (
    <MessageActionButton
      testID={`next-copy-btn-${props.messageId}`}
      icon={copied() ? "check" : "copy"}
      iconTone={copied() ? "green" : undefined}
      label={label()}
      tooltipAlign={props.tooltipAlign}
      onPress={() => {
        if (!props.text) return;
        void Clipboard.writeText(props.text)
          .then(() => {
            copied.set(true);
            clearTimeout(timer);
            timer = setTimeout(() => copied.set(false), 1500);
            showToast({ title: uiText("copied") });
          })
          .catch(() => undefined);
      }}
    />
  );
}

function MessageShareButton(props: {
  messageId: string;
  title?: string;
  text: string;
  tooltipAlign?: "start" | "center" | "end";
}) {
  const canShare = useShareAvailable();
  let buttonRef: ViewRef | undefined;

  return (
    <If when={canShare() && props.text.trim() !== ""}>
      <MessageActionButton
        testID={`next-share-btn-${props.messageId}`}
        buttonRef={(node) => {
          buttonRef = node;
        }}
        icon="share"
        label={uiText("shareMessage")}
        tooltipAlign={props.tooltipAlign}
        onPress={() => {
          if (!props.text.trim()) return;
          void showShare({
            title: props.title,
            text: props.text,
            anchor: buttonRef,
          }).catch(() => undefined);
        }}
      />
    </If>
  );
}

function UserMessageRow(props: {
  message: MessageView;
  mentionRefs: MentionRef[];
  additions: MessageView[];
  insertAction?: JSX.Element;
  hasInsertAction?: boolean;
}) {
  const c = colors();
  const hovered = signal(false);
  const focusWithin = signal(false);
  const rowWidth = signal(0);
  const bubbleChrome = () =>
    2 * ((nextElevation(c()).isDark ? border.hair : 0) + space[12]);
  const bubbleLineRoom = () =>
    rowWidth() > 0
      ? Math.max(0, Math.floor(rowWidth() * userBubbleShare) - bubbleChrome())
      : 0;

  let previousId: string | undefined;
  effect(() => {
    const id = props.message.id;
    if (id !== previousId) {
      hovered.set(false);
      focusWithin.set(false);
    }
    previousId = id;
  });

  const actionsRevealed = () => !canHover || hovered() || focusWithin();
  const canCopy = () => (props.message.text ?? "").trim() !== "";

  return (
    <View
      testID={`next-user-msg-${props.message.id}`}
      onLayout={({ bounds }) => rowWidth.set(bounds.size.width)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focusWithin.set(true)}
      onFocusOut={() => focusWithin.set(false)}
      style={{
        alignItems: "flex-end",
        gap: space[2],
        ...(canCopy() || props.hasInsertAction
          ? {}
          : { paddingBottom: space[12] }),
      }}
    >
      <View
        testID={`next-user-bubble-${props.message.id}`}
        style={{
          ...nextElevation(c()).surfaceStyle,
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          borderRadius: radius.lg,
          maxWidth: userBubbleMaxWidth,
          minWidth: 0,
          overflow: "hidden",
        }}
      >
        <LineRoom.Provider value={bubbleLineRoom}>
          <NextMarkdown
            text={{
              text: props.message.text ?? "",
              blocks: pasteBlocksOf(
                props.message.data ?? {},
                props.message.text ?? "",
              ),
              mentions: props.mentionRefs,
              files: attachedFilesOf(props.message),
            }}
          />
          <NextInsertedAdditions
            inline
            additions={props.additions}
            mentionRefs={props.mentionRefs}
            attachedFiles={attachedFilesOf}
          />
        </LineRoom.Provider>
      </View>
      <If when={canCopy() || props.hasInsertAction}>
        <View
          style={{
            ...row,
            justifyContent: "flex-end",
            gap: space[4],
          }}
        >
          <If when={canCopy()}>
            <View
              testID={`next-user-actions-${props.message.id}`}
              style={messageActionBarStyle(actionsRevealed())}
            >
              <MessageCopyButton
                messageId={props.message.id}
                text={props.message.text ?? ""}
                tooltipAlign="end"
              />
              <MessageShareButton
                messageId={props.message.id}
                text={props.message.text ?? ""}
                tooltipAlign="end"
              />
            </View>
          </If>
          {props.insertAction}
        </View>
      </If>
    </View>
  );
}

function NextChannelMessageRow(props: {
  message: MessageView;
  mark: ChannelMessageMark;
  proseMaxWidth?: number;
  onQuote?: (conversationId: string, text: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const hovered = signal(false);
  const focusWithin = signal(false);

  let previousId: string | undefined;
  effect(() => {
    const id = props.message.id;
    if (id !== previousId) {
      hovered.set(false);
      focusWithin.set(false);
    }
    previousId = id;
  });

  const actionsRevealed = () => !canHover || hovered() || focusWithin();
  const parts = () => channelMessageParts(props.message.text ?? "", props.mark);
  const photo = () =>
    channelSenderProfile(
      host,
      props.mark.channelId,
      props.mark.platform,
      props.mark.senderId,
    )()?.image ?? null;
  const sender = () => {
    const { channelId, platform: plat, senderId, senderName } = props.mark;
    const written =
      senderName === "" || senderName === senderId ? undefined : senderName;
    const given = host
      .list<ChannelView>("channels")
      .find((item) => item.id === channelId)?.senderNames[senderId];
    return channelSenderName(
      host,
      channelId,
      plat,
      senderId,
      written,
      given,
      channelAccountName(plat),
    );
  };

  return (
    <View
      testID={`next-channel-message-${props.message.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focusWithin.set(true)}
      onFocusOut={() => focusWithin.set(false)}
      style={{
        gap: space[8],
        ...(parts().body.trim() !== "" ? {} : { paddingBottom: space[12] }),
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <Image
            testID={`next-channel-face-${props.message.id}`}
            src={photo() ?? PLATFORM_LOGO_SOURCES[props.mark.platform]}
            fadeDuration={0}
            style={{
              width: messageAvatarSize,
              height: messageAvatarSize,
              borderRadius: radius.pill,
              flexShrink: 0,
            }}
          />
          <NextText variant="small" weight={weight.strong} lines={1}>
            {sender()}
          </NextText>
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <NextText variant="caption" tone="faint" mono tabular>
            {messageTime(props.message.createdAt, false)}
          </NextText>
        </View>
      </View>
      <View
        testID="next-channel-message-marker"
        style={{
          paddingLeft: space[12],
          borderLeftWidth: border.thick,
          borderLeftColor: c().strong,
        }}
      >
        <NextText variant="caption" tone="muted" weight={weight.strong}>
          {parts().source}
        </NextText>
      </View>
      <If when={parts().body.trim() !== ""}>
        <NextMarkdown
          proseMaxWidth={props.proseMaxWidth}
          text={{
            text: parts().body,
            files: attachedFilesOf(props.message),
          }}
        />
      </If>
      <If when={parts().body.trim() !== ""}>
        <View
          testID={`next-channel-actions-${props.message.id}`}
          style={{
            ...messageActionBarStyle(actionsRevealed()),
            justifyContent: "flex-start",
            marginTop: -space[4],
          }}
        >
          <MessageCopyButton messageId={props.message.id} text={parts().body} />
          <MessageShareButton
            messageId={props.message.id}
            title={sender()}
            text={parts().body}
          />
        </View>
      </If>
    </View>
  );
}

function AgentMessageRow(props: {
  message: MessageView;
  members: MemberView[];
  hideBody?: boolean;
  sameFailureAsNext?: boolean;
  mentionRefs: MentionRef[];
  attachments: ResolvedAttachment[];
  mediaMessages?: readonly MessageView[];
  routineMessages?: readonly MessageView[];
  watches?: readonly ConversationWatchView[];
  questions: InteractionView[];
  isCardHighlighted?: (cardKey: string) => boolean;
  highlightedMessage?: boolean;
  insertAction?: JSX.Element;
  additions?: MessageView[];
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
  onOpenRoutines?: (target?: RoutineDeepLink) => void;
  onEditDraft?: (draft: MessageView, initialMode: "edit" | "preview") => void;
  onEditRoutineDraft?: (draft: MessageView) => void;
  onMessageUpdated?: (message: MessageView) => void;
  onRetryReply?: (message: MessageView) => void;
  onWidgetDraft?: (text: string) => void;
  onLate?: () => void;
  onSelectionChange?: (
    event: TextSelection,
    reply: ViewRef | undefined,
  ) => void;
  proseMaxWidth?: number;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const processDetail = ProcessDetails();
  const pictureModes = PictureModes();
  const ofFile = useAttachmentPictures();
  const files = AttachmentFiles();
  const processOpen = signal(false);
  const processCollapsed = signal(false);
  const stopReply = useStopReply();
  const handoff = useMoveToTask(() => props.message, stopReply.asked);
  const rawFailureOpen = signal(false);
  const hovered = signal(false);
  const focusWithin = signal(false);
  const replyToggleHovered = signal(false);
  const compactMediaRoom = signal(0);
  const openedMedia = signal<number | undefined>(undefined);
  const mediaCache = new Map<string, ShownPicture>();
  let replyRef: ViewRef | undefined;

  let previousId: string | undefined;
  effect(() => {
    const id = props.message.id;
    if (id !== previousId) {
      processOpen.set(false);
      processCollapsed.set(false);
      stopReply.forget();
      rawFailureOpen.set(false);
      hovered.set(false);
      focusWithin.set(false);
      replyToggleHovered.set(false);
      openedMedia.set(undefined);
      mediaCache.clear();
    }
    previousId = id;
  });

  const outboundRequest = () => groupCoordinationOutboundOf(props.message);
  const requestResolution = () => captainRequestResolutionOf(props.message);
  const stewardResolution = () => groupCoordinationResolutionOf(props.message);
  const groupRequest = () => groupCoordinationInboundOf(props.message);
  const externalSenderId = () =>
    groupRequest()?.fromAgentId ?? stewardResolution()?.fromAgentId;
  const agent = () => host.agent(externalSenderId() ?? props.message.agentId);
  const senderName = () => {
    const req = groupRequest();
    if (req !== undefined) return agent()?.name ?? req.fromAgentName;
    const res = stewardResolution();
    if (res !== undefined) return agent()?.name ?? res.fromAgentName;
    return (
      agent()?.name ??
      (props.message.author === "captain"
        ? (host.captain()?.name ?? "Captain")
        : text("nextAgent"))
    );
  };
  const avatarSeed = () => {
    const extId = externalSenderId();
    if (extId !== undefined) return resolveAgentAvatarSeed(host, extId);
    return props.message.author === "captain"
      ? resolveCaptainAvatarSeed(host)
      : resolveAgentAvatarSeed(host, props.message.agentId);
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
  const displayedText = () => {
    const req = groupRequest();
    if (req === undefined) return props.message.text ?? "";
    return [
      req.requestText,
      ...(req.targetHint
        ? [uiText("captainGroupRequestTargetHint", { target: req.targetHint })]
        : []),
      ...(req.contextText ? [req.contextText] : []),
    ].join("\n\n");
  };

  // A Captain dispatch: Captain's own row that carried a task into the world, whose note
  // rides along as `captainNote` and whose assignee names the member it went to.
  const isCaptainDispatch = () => {
    const data = props.message.data ?? {};
    return (
      props.message.kind === "message" &&
      props.message.author === "captain" &&
      typeof data.taskId === "string" &&
      typeof data.captainAssignmentId === "string"
    );
  };
  const dispatchTask = () =>
    isCaptainDispatch()
      ? host.tasks().find((t) => t.id === (props.message.data?.taskId ?? ""))
      : undefined;
  const dispatchedAssigneeName = () => {
    if (requestResolution() !== undefined) return undefined;
    if (
      !isCaptainDispatch() &&
      !(
        props.message.author === "captain" &&
        typeof props.message.data?.captainAssignmentId === "string"
      )
    )
      return undefined;
    const id =
      dispatchTask()?.assigneeAgentId ?? props.message.mentions?.[0] ?? null;
    return id ? (host.agent(id)?.name ?? undefined) : undefined;
  };
  const captainNote = () => {
    const note = props.message.data?.captainNote;
    return typeof note === "string" ? note.trim() : "";
  };

  // A card group is the transcript's task cards: the reader's fold stands, through a reload.
  const cardsOpen = () => cardOpen(props.message.id, true);
  const toggleCards = () => setCardOpen(props.message.id, !cardsOpen());
  const cardsFoldable = () =>
    Boolean(props.hideBody) && props.attachments.length > 0;

  const brief = () => processDetail.detail() === "brief";
  const active = () =>
    props.message.kind !== "task_draft" &&
    props.message.kind !== "task_card" &&
    props.message.kind !== "routine_draft" &&
    props.message.kind !== "routine_card" &&
    activeReply(props.message.status);
  const memberSession = () =>
    props.members.find((m) => m.agentId === props.message.agentId)?.sessionId;
  const liveTarget = () =>
    active() && memberSession() ? `sessions.${memberSession()}` : undefined;
  follow(liveTarget);

  const steps = () => {
    const id = liveTarget();
    if (!id)
      return savedSteps({
        thinking: props.message.thinking ?? "",
        data: props.message.data ?? {},
      });
    return replyRunBlocks(
      props.message,
      host.section<TranscriptSection>(id, "transcript")?.messages ?? [],
      host.section<ViewCore>(id, "core")?.streaming,
    );
  };
  const outcome = createReplyOutcome(() => props.message.status);
  const faceState = () =>
    outcome() ??
    (active() ? replyFaceState(props.message.status, steps()) : "idle");
  const shownSteps = () => shownProcessSteps(steps(), brief());
  const stepsShown = () =>
    brief() ? shownSteps().length > 0 : !processCollapsed();
  const stepCount = () => processStepCount(steps());
  const liveCount = () =>
    stepCount() === 1
      ? uiText("processOneStep")
      : uiText("processSteps", { length: stepCount() });
  const finishedCount = () =>
    uiText(stepCount() === 1 ? "oneProcessStep" : "processStepCount", {
      count: stepCount(),
    });
  const widgets = () =>
    props.hideBody
      ? []
      : steps().flatMap((step) => {
          const widget = widgetFrom(step);
          return widget ? [widget] : [];
        });
  const mediaPictures = computed(() =>
    resolveMediaPictures(props.mediaMessages ?? [], ofFile, mediaCache),
  );
  const openMediaPicture = (key: string) => {
    const at = mediaPictures().findIndex((p) => p.key === key);
    if (at >= 0) openedMedia.set(at);
  };
  const failedDetails = () =>
    failedReplyDetails(props.message, Boolean(props.sameFailureAsNext));
  const showAnswer = () =>
    !props.hideBody &&
    !active() &&
    props.message.status !== "failed" &&
    ((props.message.text ?? "").trim() !== "" ||
      attachedFilesOf(props.message).length > 0);
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const replyFiles = () => attachedFilesOf(props.message);
  const replyCollapsible = () =>
    isCollapsibleAgentReply({
      text: displayedText(),
      status: props.message.status,
      phone: isPhone(),
    });
  const isReplyExpanded = () =>
    !replyCollapsible() || replyExpanded(props.message.id);
  const isReplyCollapsed = () =>
    replyCollapsible() && !replyExpanded(props.message.id);
  const actionsRevealed = () => !canHover || hovered() || focusWithin();
  const canCopyAnswer = () =>
    !props.hideBody &&
    !active() &&
    props.message.status !== "failed" &&
    (props.message.text ?? "").trim() !== "";
  const canRetryCompleted = () =>
    !active() &&
    props.message.status !== "failed" &&
    Boolean(props.onRetryReply);
  const showBottomActions = () => canCopyAnswer() || canRetryCompleted();

  return (
    <View
      testID={`next-agent-msg-${props.message.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onFocusIn={() => focusWithin.set(true)}
      onFocusOut={() => focusWithin.set(false)}
      style={{
        minWidth: 0,
        gap: space[8],
        ...(!showBottomActions() ||
        props.questions.length > 0 ||
        (props.additions?.length ?? 0) > 0
          ? { paddingBottom: space[12] }
          : {}),
      }}
    >
      <View
        testID="next-agent-msg-header"
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
          <WinkfoldAvatar
            seed={avatarSeed()}
            size={messageAvatarSize}
            state={faceState()}
          />
          <NextText
            variant="small"
            weight={weight.strong}
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {senderName()}
          </NextText>
          <If when={props.message.author === "captain"}>
            <View
              testID={`next-captain-badge-${props.message.id}`}
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: c().selected,
                flexShrink: 0,
              }}
            >
              <NextText variant="caption" tone="mutedInk">
                Captain
              </NextText>
            </View>
          </If>
          <If when={outboundLabel()}>
            {(badge) => (
              <View
                testID={`next-coord-outbound-badge-${props.message.id}`}
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="mutedInk" lines={1}>
                  {badge()}
                </NextText>
              </View>
            )}
          </If>
          <If when={stewardResolutionLabel()}>
            {(badge) => (
              <View
                testID={`next-coord-resolution-badge-${props.message.id}`}
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="mutedInk" lines={1}>
                  {badge()}
                </NextText>
              </View>
            )}
          </If>
          <If when={resolutionLabel()}>
            {(badge) => (
              <View
                testID={`next-captain-resolution-badge-${props.message.id}`}
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="mutedInk">
                  {badge()}
                </NextText>
              </View>
            )}
          </If>
          <If when={groupRequest()}>
            {(req) => (
              <View
                testID={`next-group-request-badge-${props.message.id}`}
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[4],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  flexShrink: 0,
                }}
              >
                <NextText variant="caption" tone="mutedInk" lines={1}>
                  {uiText("captainGroupRequestFrom", {
                    group: req().fromConversationName,
                    agent: agent()?.name ?? req().fromAgentName,
                  })}
                </NextText>
              </View>
            )}
          </If>
          <If when={dispatchedAssigneeName()}>
            {(name) => (
              <NextText
                variant="caption"
                tone="muted"
                lines={1}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {uiText("captainDispatchedTo", { name: name() })}
              </NextText>
            )}
          </If>
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          {props.insertAction}
          <If when={cardsFoldable()}>
            <View
              testID={`next-card-fold-${props.message.id}`}
              role="button"
              accessibilityLabel={uiText(
                cardsOpen() ? "collapseDetails" : "expandDetails",
              )}
              accessibilityState={{ expanded: cardsOpen() }}
              onPress={toggleCards}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                borderRadius: radius.sm,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <KubaiIcon name={cardsOpen() ? "down" : "right"} sm />
            </View>
          </If>
          <NextText variant="caption" tone="faint" mono tabular>
            {messageTime(props.message.createdAt, false)}
          </NextText>
        </View>
      </View>

      <If when={isCaptainDispatch() && captainNote()}>
        {(note) => (
          <View testID={`next-captain-note-${props.message.id}`}>
            <NextMarkdown
              proseMaxWidth={props.proseMaxWidth}
              text={{
                text: note() || "",
                mentions: props.mentionRefs,
                files: [],
              }}
            />
          </View>
        )}
      </If>

      <If
        when={active()}
        else={
          <If when={stepCount() > 0}>
            <View
              testID="next-process-strip"
              role="button"
              accessibilityLabel={uiText("thinkingProcess")}
              onPress={() => processOpen.set(true)}
              hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
                cursor: "pointer",
              }}
            >
              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                <KubaiIcon name="check" sm />
                <NextText variant="small" tone="mutedInk" mono>
                  {uiText("thinkingProcess")}
                </NextText>
              </View>
              <If
                when={brief()}
                else={
                  <>
                    <View style={{ flex: 1 }} />
                    <NextText variant="caption" tone="muted" mono tabular>
                      {finishedCount()}
                    </NextText>
                  </>
                }
              >
                <NextProcessTally
                  count={finishedCount()}
                  steps={steps()}
                  align="flex-end"
                  line={(t) => (
                    <NextText variant="caption" tone="muted" mono lines={1}>
                      {t}
                    </NextText>
                  )}
                />
              </If>
              <KubaiIcon name="right" sm />
            </View>
          </If>
        }
      >
        <View style={{ gap: space[4] }}>
          <View
            testID="next-process-window"
            style={{
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                ...row,
                alignItems: "stretch",
                height:
                  isPhone() && handoff.visible()
                    ? control.touch
                    : control.sm + space[4],
                paddingLeft: space[12],
                justifyContent: "space-between",
                backgroundColor: c().selected,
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
                  gap: space[8],
                  paddingRight: space[8],
                  flex: 1,
                  minWidth: 0,
                  cursor: brief() ? undefined : "pointer",
                }}
              >
                <If when={!brief()}>
                  <KubaiIcon name={processCollapsed() ? "right" : "down"} sm />
                </If>
                <NextSpinner />
                <If
                  when={brief() && stepCount() > 0}
                  else={
                    <NextText variant="caption" tone="mutedInk" mono lines={1}>
                      {stepCount()
                        ? liveCount()
                        : props.message.status === "queued"
                          ? uiText("queued")
                          : props.message.status === "stopping"
                            ? uiText("stopping")
                            : uiText("working")}
                    </NextText>
                  }
                >
                  <NextProcessTally
                    count={liveCount()}
                    steps={steps()}
                    line={(t) => (
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        mono
                        lines={1}
                      >
                        {t}
                      </NextText>
                    )}
                  />
                </If>
              </View>
              <If when={handoff.visible()}>
                <View
                  testID={`next-move-to-task-${props.message.id}`}
                  role="button"
                  accessibilityLabel={handoff.label()}
                  accessibilityState={{ disabled: handoff.pending() }}
                  onPress={handoff.pending() ? undefined : handoff.move}
                  hoverStyle={
                    handoff.pending()
                      ? undefined
                      : { backgroundColor: nextElevation(c()).cardHover }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    paddingHorizontal: space[8],
                    cursor: handoff.pending() ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.strong}
                    mono
                  >
                    {handoff.label()}
                  </NextText>
                </View>
              </If>
              <View
                testID="next-process-stop-btn"
                role="button"
                accessibilityLabel={uiText("stop")}
                accessibilityState={{
                  disabled:
                    props.message.status === "stopping" || stopReply.asked(),
                }}
                onPress={
                  props.message.status === "stopping" || stopReply.asked()
                    ? undefined
                    : () =>
                        stopReply.stop({
                          conversationId: props.message.conversationId,
                          messageId: props.message.id,
                        })
                }
                hoverStyle={
                  props.message.status === "stopping" || stopReply.asked()
                    ? undefined
                    : { backgroundColor: nextElevation(c()).cardHover }
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  paddingHorizontal: space[12],
                  opacity:
                    props.message.status === "stopping" || stopReply.asked()
                      ? opacity.disabled
                      : 1,
                  cursor:
                    props.message.status === "stopping" || stopReply.asked()
                      ? "default"
                      : "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  weight={weight.strong}
                  mono
                >
                  {uiText("stop")}
                </NextText>
              </View>
            </View>

            <If
              when={brief()}
              else={
                <If when={stepsShown()}>
                  <NextProcessWindow height={processWindowHeight}>
                    <Each of={steps()} key={(step) => step.id}>
                      {(step) => <NextProcessStep value={step()} />}
                    </Each>
                  </NextProcessWindow>
                </If>
              }
            >
              <Each of={shownSteps()} key={(step) => step.id}>
                {(step) => <NextProcessStep value={step()} />}
              </Each>
            </If>
          </View>

          <View
            style={{
              ...row,
              justifyContent: "flex-end",
              paddingRight: space[4],
              opacity: stepCount() ? 1 : 0,
            }}
          >
            <View
              testID="next-process-view-more"
              role={stepCount() ? "button" : undefined}
              accessibilityLabel={uiText("processViewMore")}
              onPress={stepCount() ? () => processOpen.set(true) : undefined}
              hoverStyle={stepCount() ? { opacity: opacity.muted } : undefined}
              focusVisibleStyle={stepCount() ? focusRing(c()) : undefined}
              style={{ cursor: stepCount() ? "pointer" : undefined }}
            >
              <NextText variant="caption" tone="muted">
                {uiText("processViewMore")}
              </NextText>
            </View>
          </View>
        </View>
      </If>

      <If when={handoff.failed()}>
        <NextText tone="warningInk">{uiText("handoffIncomplete")}</NextText>
      </If>
      <If when={props.message.status === "failed"}>
        <NextStatusBanner
          testID={`next-failed-reply-${props.message.id}`}
          tone="danger"
          surface="canvas"
          role="alert"
          message={failedDetails().summary}
        >
          <If when={failedDetails().rawDetail || props.onRetryReply}>
            <View style={{ gap: space[8], paddingTop: space[4] }}>
              <If when={failedDetails().rawDetail}>
                {(rawDetail) => (
                  <View style={{ gap: space[4] }}>
                    <View
                      testID={`next-failed-raw-toggle-${props.message.id}`}
                      role="button"
                      accessibilityLabel={uiText("reviewRawDetails")}
                      accessibilityState={{ expanded: rawFailureOpen() }}
                      onPress={() => rawFailureOpen.update((v) => !v)}
                      hoverStyle={{ opacity: opacity.muted }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        alignSelf: "flex-start",
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon
                        name={rawFailureOpen() ? "down" : "right"}
                        sm
                        tone="muted"
                      />
                      <NextText
                        variant="caption"
                        tone="muted"
                        weight={weight.medium}
                      >
                        {uiText("reviewRawDetails")}
                      </NextText>
                    </View>
                    <If when={rawFailureOpen()}>
                      <View
                        testID={`next-failed-raw-${props.message.id}`}
                        style={{
                          padding: space[8],
                          borderRadius: radius.sm,
                          ...nextElevation(c()).surfaceStyle,
                        }}
                      >
                        <NextText variant="caption" tone="mutedInk" mono>
                          {rawDetail()}
                        </NextText>
                      </View>
                    </If>
                  </View>
                )}
              </If>
              <If when={props.onRetryReply}>
                <View style={{ ...row, gap: space[8] }}>
                  <View
                    testID={`next-retry-btn-${props.message.id}`}
                    role="button"
                    accessibilityLabel={uiText("retry")}
                    onPress={() => props.onRetryReply?.(props.message)}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      ...nextElevation(c()).cardStyle,
                      ...row,
                      gap: space[4],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="refresh" sm tone="blue" />
                    <NextText
                      variant="caption"
                      tone="ink"
                      weight={weight.medium}
                    >
                      {uiText("retry")}
                    </NextText>
                  </View>
                </View>
              </If>
            </View>
          </If>
        </NextStatusBanner>
      </If>

      <If when={showAnswer()}>
        <If
          when={replyCollapsible()}
          else={
            <View
              testID="next-reply-answer"
              style={{ minWidth: 0 }}
              ref={(node) => {
                replyRef = node ?? undefined;
              }}
            >
              <NextMarkdown
                proseMaxWidth={props.proseMaxWidth}
                text={{
                  text: displayedText(),
                  blocks: pasteBlocksOf(
                    props.message.data ?? {},
                    displayedText(),
                  ),
                  mentions: props.mentionRefs,
                  files: replyFiles(),
                }}
                onDraft={props.onWidgetDraft}
                onSelectionChange={
                  props.onSelectionChange
                    ? (event) => props.onSelectionChange?.(event, replyRef)
                    : undefined
                }
              />
            </View>
          }
        >
          <View
            testID="next-reply-answer"
            style={{ minWidth: 0, gap: space[4] }}
            ref={(node) => {
              replyRef = node ?? undefined;
            }}
          >
            <View
              testID="next-reply-body"
              style={{
                minWidth: 0,
                position: "relative",
                ...(isReplyCollapsed()
                  ? {
                      maxHeight: collapsedReplyMaxHeight(isPhone()),
                      overflow: "hidden",
                    }
                  : {}),
              }}
            >
              <NextMarkdown
                proseMaxWidth={props.proseMaxWidth}
                text={{
                  text: displayedText(),
                  blocks: pasteBlocksOf(
                    props.message.data ?? {},
                    displayedText(),
                  ),
                  mentions: props.mentionRefs,
                  files: [],
                }}
                onDraft={props.onWidgetDraft}
                onSelectionChange={
                  props.onSelectionChange
                    ? (event) => props.onSelectionChange?.(event, replyRef)
                    : undefined
                }
              />
              <If when={isReplyCollapsed()}>
                <View
                  testID="next-reply-collapse-fade"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    bottom: 0,
                    height: space[48],
                    pointerEvents: "none",
                    backgroundImage: canvasFadeGradient(
                      props.highlightedMessage ? c().selected : c().canvas,
                    ),
                  }}
                />
              </If>
            </View>
            <View
              testID="next-reply-collapse-toggle"
              role="button"
              focusable
              accessibilityLabel={uiText(
                isReplyCollapsed() ? "expandReply" : "collapseReply",
              )}
              accessibilityState={{ expanded: isReplyExpanded() }}
              hitSlop={
                touchScreen || isPhone() ? touchReplyToggleHitSlop : undefined
              }
              onMouseEnter={() => {
                if (canHover) replyToggleHovered.set(true);
              }}
              onMouseLeave={() => replyToggleHovered.set(false)}
              onPress={() => {
                const nextOpen = toggleReplyExpanded(props.message.id);
                if (!nextOpen) keepCollapsedReplyInView(replyRef);
              }}
              hoverStyle={
                canHover
                  ? {
                      backgroundColor: nextElevation(c()).isDark
                        ? nextElevation(c()).cardHover
                        : c().selected,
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
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
                cursor: "pointer",
              }}
            >
              <KubaiIcon
                name="down"
                size={icon.sm}
                tone={replyToggleHovered() ? "ink" : "muted"}
                rotateDeg={isReplyCollapsed() ? 0 : 180}
              />
              <NextText
                variant="caption"
                tone={replyToggleHovered() ? "ink" : "mutedInk"}
                weight={weight.medium}
              >
                {uiText(isReplyCollapsed() ? "expandReply" : "collapseReply")}
              </NextText>
            </View>
            <If when={replyFiles().length > 0}>
              <NextMarkdown
                proseMaxWidth={props.proseMaxWidth}
                text={{ text: "", files: replyFiles() }}
              />
            </If>
          </View>
        </If>
      </If>

      <If when={props.message.status === "stopped"}>
        <View testID={`next-stopped-row-${props.message.id}`}>
          <NextText variant="caption" tone="muted">
            {uiText("replyStopped")}
          </NextText>
        </View>
      </If>

      <If when={widgets().length > 0}>
        <View style={{ gap: space[8] }}>
          <Each of={widgets()} key={(w) => w.id}>
            {(widget) => (
              <NextWidgetCard value={widget()} onDraft={props.onWidgetDraft} />
            )}
          </Each>
        </View>
      </If>

      <If when={mediaPictures().length > 0}>
        <View testID="next-media-gallery">
          <If
            when={pictureModes.mode() === "expanded"}
            else={
              <View
                testID="next-media-compact-row"
                onLayout={({ bounds }) =>
                  compactMediaRoom.set(bounds.size.width)
                }
                style={{ ...row, flexWrap: "wrap", gap: space[8] }}
              >
                <LineRoom.Provider value={compactMediaRoom}>
                  <Each of={mediaPictures()} key={(pic) => pic.key}>
                    {(pic) => (
                      <NextPictureChip
                        picture={pic()}
                        detail={pic().description}
                        onOpen={() => openMediaPicture(pic().key)}
                      />
                    )}
                  </Each>
                </LineRoom.Provider>
              </View>
            }
          >
            <NextPictureCards
              pictures={mediaPictures()}
              onOpen={openMediaPicture}
              flush
            />
          </If>
          <NextPictureLightbox
            pictures={mediaPictures}
            index={openedMedia}
            onIndex={openedMedia.set}
          />
        </View>
      </If>

      <If
        when={props.attachments.length > 0 && (!props.hideBody || cardsOpen())}
      >
        <NextScroll
          testID="next-att-tray"
          horizontal
          scrollbar={false}
          style={{
            marginHorizontal: -space[8],
            marginTop: -space[4],
            marginBottom: -space[8],
          }}
        >
          <View
            testID="next-att-tray-row"
            style={{
              ...row,
              flexWrap: "nowrap",
              alignItems: "stretch",
              flexShrink: 0,
              gap: space[8],
              paddingHorizontal: space[8],
              paddingTop: space[4],
              paddingBottom: space[8],
            }}
          >
            <Each of={props.attachments} key={(att) => att.key}>
              {(att) => (
                <AttachmentTile
                  item={att()}
                  highlighted={
                    props.isCardHighlighted?.(att().key) ||
                    (att().kind === "draft" &&
                      att().draftMessage !== undefined &&
                      Boolean(
                        props.isCardHighlighted?.(
                          `d:${att().draftMessage!.id}`,
                        ) || props.highlightedMessage,
                      ))
                  }
                  onOpenArtifact={props.onOpenArtifact}
                  onOpenTask={props.onOpenTask}
                  onEditDraft={props.onEditDraft}
                  onMessageUpdated={props.onMessageUpdated}
                />
              )}
            </Each>
          </View>
        </NextScroll>
      </If>

      <If when={props.hideBody && props.attachments.length > 0 && !cardsOpen()}>
        <View
          testID={`next-cards-folded-${props.message.id}`}
          style={{ gap: space[1] }}
        >
          <Each of={props.attachments} key={(att) => att.key}>
            {(att) => {
              const highlighted = () => props.isCardHighlighted?.(att().key);
              const open = (event?: {
                modifiers?: {
                  platform?: boolean;
                  control?: boolean;
                  shift?: boolean;
                  alt?: boolean;
                };
              }) => {
                const item = att();
                const artifact =
                  item.kind === "artifact" ? item.artifact : undefined;
                if (artifact) {
                  if (isBrowserPickerModifier(event?.modifiers)) {
                    void host.action(() =>
                      openArtifactInBrowser(
                        host,
                        artifact.id,
                        item.artifactVersion,
                        { modifiers: event?.modifiers },
                      ),
                    );
                    return;
                  }
                  props.onOpenArtifact(artifact, item.artifactVersion);
                } else if (item.kind === "task") {
                  const openId = item.taskId ?? item.task?.id;
                  if (openId) props.onOpenTask(openId);
                } else if (item.kind === "file" && item.file) {
                  files?.open(item.file);
                } else if (item.kind === "draft" && item.draftMessage) {
                  props.onEditDraft?.(item.draftMessage, "preview");
                }
              };
              return (
                <View
                  testID={`next-card-folded-row-${att().key}`}
                  role={att().kind === "gone" ? undefined : "button"}
                  accessibilityLabel={
                    att().file ? attachmentLabel(att().file!) : att().title
                  }
                  onPress={att().kind === "gone" ? undefined : open}
                  hoverStyle={
                    att().kind === "gone"
                      ? undefined
                      : { backgroundColor: c().selectedSoft }
                  }
                  focusVisibleStyle={
                    att().kind === "gone" ? undefined : focusRing(c(), "inset")
                  }
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...(att().kind === "gone"
                      ? nextElevation(c()).surfaceStyle
                      : nextElevation(c()).cardGhostStyle),
                    ...(highlighted()
                      ? { backgroundColor: c().selected, borderColor: c().ink }
                      : {}),
                    cursor: att().kind === "gone" ? "default" : "pointer",
                  }}
                >
                  <If when={highlighted()}>
                    <View
                      testID={`next-jump-highlight-${att().key}`}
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
                  <If
                    when={att().kind === "gone"}
                    else={
                      <KubaiIcon
                        name={
                          att().file
                            ? attachmentVideoType(
                                att().file!.name,
                                att().file!.contentType,
                              )
                              ? "play"
                              : "file"
                            : att().kind === "task"
                              ? "tasks"
                              : "artifact"
                        }
                        sm
                      />
                    }
                  >
                    <KubaiIcon
                      name={att().taskId ? "tasks" : "artifact"}
                      sm
                      tone="muted"
                    />
                  </If>
                  <NextText
                    variant="small"
                    tone={att().kind === "gone" ? "muted" : "ink"}
                    weight={weight.medium}
                    lines={1}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    {att().title}
                  </NextText>
                  <If when={att().pillText !== ""}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {att().pillText}
                    </NextText>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <If when={(props.watches?.length ?? 0) > 0}>
        <NextReplyWatches
          conversationId={props.message.conversationId}
          messageId={props.message.id}
          watches={props.watches ?? EMPTY_WATCHES}
        />
      </If>

      <If when={showBottomActions()}>
        <View
          testID={`next-agent-actions-${props.message.id}`}
          style={{
            ...messageActionBarStyle(actionsRevealed()),
            justifyContent: "flex-start",
            marginTop:
              props.attachments.length > 0 ||
              mediaPictures().length > 0 ||
              (props.watches?.length ?? 0) > 0
                ? 0
                : -space[4],
          }}
        >
          <If when={canCopyAnswer()}>
            <MessageCopyButton
              messageId={props.message.id}
              text={props.message.text ?? ""}
            />
            <MessageShareButton
              messageId={props.message.id}
              title={senderName()}
              text={props.message.text ?? ""}
            />
          </If>
          <If when={canRetryCompleted()}>
            <MessageActionButton
              testID={`next-retry-btn-${props.message.id}`}
              icon="refresh"
              label={uiText("retry")}
              onPress={() => props.onRetryReply?.(props.message)}
            />
          </If>
        </View>
      </If>

      <If when={(props.routineMessages?.length ?? 0) > 0}>
        <View style={{ gap: space[8] }}>
          <Each of={props.routineMessages ?? []} key={(m) => m.id}>
            {(rm) => (
              <If
                when={rm().kind === "routine_draft"}
                else={
                  <NextRoutineCard
                    message={rm()}
                    onOpenRoutines={props.onOpenRoutines}
                  />
                }
              >
                <NextRoutineDraftCard
                  draft={rm()}
                  highlighted={Boolean(
                    props.isCardHighlighted?.(`rd:${rm().id}`) ||
                      props.highlightedMessage,
                  )}
                  highlightId={`rd:${rm().id}`}
                  onEdit={(draft) => props.onEditRoutineDraft?.(draft)}
                  onUpdated={props.onMessageUpdated}
                />
              </If>
            )}
          </Each>
        </View>
      </If>

      <If when={props.questions.length > 0}>
        <View style={{ gap: space[8] }}>
          <Each of={props.questions} key={(q) => q.id}>
            {(q) => (
              <NextQuestionCard
                interaction={q()}
                highlighted={Boolean(
                  props.isCardHighlighted?.(`q:${q().id}`) ||
                    props.highlightedMessage,
                )}
                highlightId={`q:${q().id}`}
              />
            )}
          </Each>
        </View>
      </If>

      <NextInsertedAdditions
        additions={props.additions ?? []}
        mentionRefs={props.mentionRefs}
        attachedFiles={attachedFilesOf}
      />

      <If when={processOpen()}>
        <NextProcessModal
          reply={props.message}
          session={memberSession()}
          senderName={senderName()}
          avatarSeed={avatarSeed()}
          onClose={() => processOpen.set(false)}
        />
      </If>
    </View>
  );
}

function SystemNoticeRow(props: {
  message: MessageView;
  onOpenRoutines?: (target?: RoutineDeepLink) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const notice = () =>
    systemNoticeText(props.message, (id) => host.agent(id)?.name);
  const report = () =>
    routineReportDeliveryOf(
      props.message,
      host.list<RoutineSummary>("routines"),
    );
  const clickableReport = () => {
    const r = report();
    return r && r.routineId ? r : undefined;
  };

  const rule = () => (
    <View
      style={{
        flex: 1,
        minWidth: space[16],
        height: space[1],
        backgroundColor: c().border,
      }}
    />
  );

  return (
    <If
      when={clickableReport()}
      else={
        <View
          testID="next-system-notice"
          style={{
            ...row,
            alignSelf: "stretch",
            alignItems: "center",
            gap: space[12],
            paddingTop: space[4],
            paddingBottom: space[16],
          }}
        >
          {rule()}
          <View selectable style={{ flexShrink: 1, maxWidth: noticeMaxWidth }}>
            <NextText
              variant="caption"
              tone="muted"
              style={{ textAlign: "center" }}
            >
              {notice()}
            </NextText>
          </View>
          {rule()}
        </View>
      }
    >
      {(r) => (
        <View
          style={{
            ...row,
            alignSelf: "stretch",
            alignItems: "center",
            gap: space[12],
            paddingTop: space[4],
            paddingBottom: space[16],
          }}
        >
          {rule()}
          <View
            testID="next-routine-report-row"
            role="button"
            focusable
            accessibilityLabel={notice()}
            onPress={() =>
              props.onOpenRoutines?.({
                routineId: r().routineId!,
                ...(r().runId ? { runId: r().runId! } : {}),
              })
            }
            hoverStyle={{ backgroundColor: el().cardHover }}
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              flexShrink: 1,
              maxWidth: noticeMaxWidth,
              gap: space[8],
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              borderRadius: radius.pill,
              ...el().cardStyle,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="workflow" sm />
            <NextText
              variant="caption"
              tone="ink"
              weight={weight.strong}
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {r().routineName}
            </NextText>
            <NextText
              variant="caption"
              tone="mutedInk"
              lines={1}
              style={{ flexShrink: 1, minWidth: 0 }}
            >
              {r().title ?? uiText("autoReportUntitled")}
            </NextText>
            <If when={r().durationLabel}>
              {(dur) => (
                <NextText
                  variant="caption"
                  tone="muted"
                  mono
                  tabular
                  style={{ flexShrink: 0 }}
                >
                  {dur()}
                </NextText>
              )}
            </If>
            <KubaiIcon name="right" sm tone="muted" />
          </View>
          {rule()}
        </View>
      )}
    </If>
  );
}

// Duration (ms) a jumped-to card displays its accent highlight ring.
const jumpHighlightMs = 2500;

export function NextQuoteSelectionOverlay(props: {
  controller: QuoteSelectionController;
}) {
  const c = colors();
  return (
    <If when={props.controller.current()}>
      {(current) => (
        <Overlay
          anchor={current().at}
          placement="top"
          align={"origin" in current().at ? "center" : "end"}
          offset={space[4]}
          onTouchStartCapture={props.controller.pressStart}
          onTouchEndCapture={props.controller.touchEnd}
          onTouchCancelCapture={props.controller.touchCancel}
        >
          <View
            testID="next-quote-selection-btn"
            role="button"
            accessibilityLabel={uiText("quoteSelection")}
            onPressDown={props.controller.pressStart}
            onPressUp={props.controller.pressEnd}
            onPress={props.controller.quote}
            hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.md,
              paddingHorizontal: space[12],
              gap: space[4],
              borderRadius: radius.md,
              ...nextElevation(c()).popoverStyle,
              boxShadow: [...nextElevation(c()).shadow.float],
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="return" sm />
            <NextText variant="caption" weight={weight.medium}>
              {uiText("quoteSelection")}
            </NextText>
          </View>
        </Overlay>
      )}
    </If>
  );
}

/**
 * Desktop Chat message stream with centered column, compact expandable process strip,
 * inline decision cards (`ask_user`, Captain `proposal`, `task_draft`), and jump-to-card highlight.
 */
export function NextMessageStream(props: {
  conversationId?: string;
  isCaptainConversation?: boolean;
  chatWidth?: ChatWidth;
  /** The column's width is being dragged: the scroll indicator waits it out, as it cannot follow a width. */
  resizing?: boolean;
  messages: MessageView[];
  members?: MemberView[];
  load?: LoadState;
  historyExhausted?: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  detached?: boolean;
  loadingNewer?: boolean;
  onLoadNewer?: () => void;
  scrollToEndToken?: number;
  onReturnToLatest?: () => void;
  onRetryReply?: (message: MessageView) => void;
  onWidgetDraft?: (text: string) => void;
  scrollRequest?: {
    token: number;
    messageId?: string;
    seq?: number;
    cardKey?: string;
  };
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
  onPending?: (focus?: string) => void;
  onOpenRoutines?: (target?: RoutineDeepLink) => void;
  onEditDraft?: (draft: MessageView, initialMode: "edit" | "preview") => void;
  onEditRoutineDraft?: (draft: MessageView) => void;
  onMessageUpdated?: (message: MessageView) => void;
  onVisibleMessageIds?: (ids: ReadonlySet<string>) => void;
  onQuote?: (conversationId: string, text: string) => void;
  /** The turn an interjection aimed at had ended: the message went out as a new one. */
  onLate?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const proseMaxWidth = () =>
    (props.chatWidth ?? "standard") === "standard"
      ? standardProseMaxWidth
      : undefined;
  let listRef: ListRef | undefined;
  let lastConv = props.conversationId;
  let lastCount = 0;
  let lastTailId: string | undefined;
  let shownUserMsgId: string | undefined;
  let appliedScrollToken = 0;
  let appliedEndToken = props.scrollToEndToken ?? 0;
  let lastOffsetY = 0;
  let armedAutoLoad = false;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollSettleTimer: ReturnType<typeof setTimeout> | undefined;
  let initialEndTimer: ReturnType<typeof setTimeout> | undefined;

  const awayFromBottom = signal(false);
  const highlighted = signal<
    { cardKey?: string; messageId?: string } | undefined
  >(undefined);

  const quoteSelection = createQuoteSelection({
    phone: () => false,
    onQuote: (conversationId, text) => props.onQuote?.(conversationId, text),
  });

  cleanup(() => {
    clearTimeout(highlightTimer);
    clearTimeout(scrollSettleTimer);
    clearTimeout(initialEndTimer);
    quoteSelection.dispose();
  });

  function flashTarget(cardKey?: string, messageId?: string) {
    clearTimeout(highlightTimer);
    highlighted.set({ cardKey, messageId });
    highlightTimer = setTimeout(() => {
      highlighted.set(undefined);
    }, jumpHighlightMs);
  }

  const isCardHighlighted = (cardKey: string) =>
    highlighted()?.cardKey === cardKey;
  const isMessageHighlighted = (messageId: string) =>
    highlighted()?.messageId === messageId;

  const mentionRefs = computed<MentionRef[]>(() => {
    const members = props.members ?? [];
    if (members.length === 0) return [];
    const named = members.map((m) => ({
      id: m.agentId,
      name: host.agent(m.agentId)?.name ?? m.agentId,
    }));
    return named.map((m) => ({
      id: m.id,
      label: mentionLabel(m, named),
    }));
  });

  const visibleMessages = computed(() =>
    filterTimelineMessages(props.messages),
  );
  const indexed = computed(() => indexInserts(visibleMessages()));
  let prevFoldedById = new Map<string, FoldedTimelineMessage>();
  let prevFoldedList: FoldedTimelineMessage[] = [];
  const foldedMessages = computed<FoldedTimelineMessage[]>(() => {
    const raw = foldConsecutiveAgentCards(indexed().rows);
    const nextById = new Map<string, FoldedTimelineMessage>();
    const kept = raw.map((entry) => {
      const prev = prevFoldedById.get(entry.primary.id);
      const same =
        prev !== undefined &&
        prev.primary === entry.primary &&
        prev.cardOnly === entry.cardOnly &&
        prev.cardMessages.length === entry.cardMessages.length &&
        prev.cardMessages.every((msg, i) => msg === entry.cardMessages[i]) &&
        prev.mediaOnly === entry.mediaOnly &&
        prev.mediaMessages.length === entry.mediaMessages.length &&
        prev.mediaMessages.every((msg, i) => msg === entry.mediaMessages[i]);
      const chosen = same ? prev : entry;
      nextById.set(chosen.primary.id, chosen);
      return chosen;
    });
    prevFoldedById = nextById;
    if (
      kept.length === prevFoldedList.length &&
      kept.every((item, i) => item === prevFoldedList[i])
    ) {
      return prevFoldedList;
    }
    prevFoldedList = kept;
    return kept;
  });
  const insertingId = signal<string | undefined>(undefined);
  const recipientsOf = (messageId: string) =>
    indexed().recipients.get(messageId) ?? EMPTY_RECIPIENTS;
  const additionsOf = (messageId: string) =>
    indexed().additions.get(messageId) ?? EMPTY_ADDITIONS;
  const groupAdditionsOf = (entry: FoldedTimelineMessage): MessageView[] => {
    const base = additionsOf(entry.primary.id);
    if (entry.mediaMessages.length === 0) return base;
    const out = [...base];
    const seen = new Set(out.map((m) => m.id));
    for (const mediaMsg of entry.mediaMessages) {
      if (mediaMsg.id === entry.primary.id) continue;
      for (const add of additionsOf(mediaMsg.id)) {
        if (seen.has(add.id)) continue;
        seen.add(add.id);
        out.push(add);
      }
    }
    return out;
  };

  const questionsByReplyId = computed(() => {
    const byId = new Map<string, InteractionView>();
    for (const item of host.list<InteractionView>("inbox")) {
      byId.set(item.id, item);
    }
    for (const item of host.pending()) {
      byId.set(item.id, item);
    }
    const grouped = new Map<string, InteractionView[]>();
    for (const item of byId.values()) {
      if (!item.replyId) continue;
      const list = grouped.get(item.replyId);
      if (list) list.push(item);
      else grouped.set(item.replyId, [item]);
    }
    for (const list of grouped.values()) {
      list.sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      );
    }
    return grouped;
  });

  const watchesByTurnId = computed(() => {
    const convId = props.conversationId;
    if (!convId) return new Map<string, ConversationWatchView[]>();
    const active =
      host.section<readonly ConversationWatchView[]>(
        `conversations.${convId}`,
        "watches",
      ) ?? EMPTY_WATCHES;
    return groupWatchesByTurnMessageId(active);
  });

  const streamModel = computed(() => {
    const folded = foldedMessages();
    const loadedMessages = indexed().rows;
    const loadedIds = new Set(loadedMessages.map((m) => m.id));
    const convId = props.conversationId ?? "";
    const tailQuestions = convId
      ? unattachedConversationQuestions({
          conversationId: convId,
          pending: host.pending(),
          loadedMessageIds: loadedIds,
          historyExhausted: props.historyExhausted ?? false,
        })
      : [];
    const tailProposals = convId
      ? unattachedConversationProposals({
          conversationId: convId,
          isCaptainConversation: Boolean(props.isCaptainConversation),
          operations: host.list<CaptainOperationView>("captain", "operations"),
          loadedMessages,
          historyExhausted: props.historyExhausted ?? false,
        })
      : [];
    const entries: FoldedTimelineMessage[] = [...folded];
    const tailQ = new Map<string, InteractionView>();
    const tailP = new Map<string, CaptainOperationView>();

    for (const q of tailQuestions) {
      const id = `tail:question:${q.id}`;
      const synthetic: MessageView = {
        id,
        conversationId: convId,
        seq: Number.MAX_SAFE_INTEGER,
        kind: "message",
        author: "agent",
        agentId: q.agentId,
        text: "",
        thinking: "",
        status: "waiting_for_input",
        revision: q.revision,
        mentions: [],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: q.createdAt,
        updatedAt: q.updatedAt,
      };
      tailQ.set(id, q);
      entries.push({
        primary: synthetic,
        cardMessages: [synthetic],
        cardOnly: true,
        mediaMessages: [],
        mediaOnly: false,
      });
    }

    for (const op of tailProposals) {
      const id = `tail:proposal:${op.id}`;
      const synthetic: MessageView = {
        id,
        conversationId: convId,
        seq: Number.MAX_SAFE_INTEGER,
        kind: "system",
        author: "system",
        agentId: op.actorAgentId,
        text: "",
        thinking: "",
        status: "done",
        revision: 1,
        mentions: [],
        rootMessageId: null,
        replyToId: null,
        data: {},
        createdAt: op.createdAt,
        updatedAt: op.updatedAt,
      };
      tailP.set(id, op);
      entries.push({
        primary: synthetic,
        cardMessages: [synthetic],
        cardOnly: true,
        mediaMessages: [],
        mediaOnly: false,
      });
    }

    return { entries, tailQ, tailP };
  });

  let lastVisibleConv = props.conversationId;
  let hadVisibleEntries = false;
  let lastVisibleKey: string | undefined;
  let lastEntriesKey = "";

  function emitVisibleMessageIds(ids: ReadonlySet<string>) {
    if (!props.onVisibleMessageIds) return;
    const key = [...ids].sort().join("\0");
    if (key === lastVisibleKey) return;
    lastVisibleKey = key;
    props.onVisibleMessageIds(ids);
  }

  effect(() => {
    const convId = props.conversationId;
    const entries = streamModel().entries;
    const entriesKey = entries.map((e) => e.primary.id).join("\0");
    if (convId !== lastVisibleConv || entriesKey !== lastEntriesKey) {
      lastVisibleConv = convId;
      lastEntriesKey = entriesKey;
      lastVisibleKey = undefined;
    }
    if (entries.length > 0) {
      hadVisibleEntries = true;
    } else if (hadVisibleEntries) {
      hadVisibleEntries = false;
      emitVisibleMessageIds(new Set());
    }
  });

  effect(() => {
    if (props.conversationId !== lastConv) {
      lastConv = props.conversationId;
      lastCount = 0;
      lastTailId = undefined;
      shownUserMsgId = undefined;
      appliedScrollToken = 0;
      lastOffsetY = 0;
      armedAutoLoad = false;
      awayFromBottom.set(false);
      highlighted.set(undefined);
      quoteSelection.dismiss();
    }
    const msgs = visibleMessages();
    if (msgs.length === 0) {
      lastCount = 0;
      lastTailId = undefined;
      return;
    }
    const pendingJump = Boolean(
      props.scrollRequest && props.scrollRequest.token !== appliedScrollToken,
    );
    if (lastCount === 0) {
      lastCount = msgs.length;
      lastTailId = msgs.at(-1)?.id;
      if (!pendingJump) {
        clearTimeout(initialEndTimer);
        initialEndTimer = setTimeout(() => {
          listRef?.scrollToEnd({ animated: false });
          armedAutoLoad = true;
        }, 0);
      }
      return;
    }
    const addedUser = hasNewAppendedUserMessage(lastTailId, lastCount, msgs);
    if (addedUser && addedUser.id !== shownUserMsgId) {
      shownUserMsgId = addedUser.id;
      awayFromBottom.set(false);
      setTimeout(
        () => listRef?.scrollToEnd({ animated: animateFollow(reduceMotion()) }),
        0,
      );
    }
    lastCount = msgs.length;
    lastTailId = msgs.at(-1)?.id;
  });

  effect(() => {
    const token = props.scrollToEndToken ?? 0;
    if (token === appliedEndToken) return;
    appliedEndToken = token;
    awayFromBottom.set(false);
    setTimeout(
      () => listRef?.scrollToEnd({ animated: animateFollow(reduceMotion()) }),
      0,
    );
  });

  effect(() => {
    const req = props.scrollRequest;
    const entries = streamModel().entries;
    if (!req || req.token === appliedScrollToken || entries.length === 0) {
      return;
    }
    let index = findStreamEntryIndex(entries, req);
    if (index < 0 && req.cardKey?.startsWith("q:")) {
      index = findStreamEntryIndex(entries, {
        messageId: `tail:question:${req.cardKey.slice(2)}`,
      });
    } else if (index < 0 && req.cardKey?.startsWith("p:")) {
      index = findStreamEntryIndex(entries, {
        messageId: `tail:proposal:${req.cardKey.slice(2)}`,
      });
    }
    if (index < 0) return;

    appliedScrollToken = req.token;
    clearTimeout(initialEndTimer);
    clearTimeout(scrollSettleTimer);
    const animated = !reduceMotion();
    const targetMessageId = req.messageId ?? entries[index]?.primary.id;
    flashTarget(req.cardKey, targetMessageId);
    setTimeout(() => {
      listRef?.scrollToIndex({ index, viewPosition: 0.3, animated });
      scrollSettleTimer = setTimeout(() => {
        listRef?.scrollToIndex({ index, viewPosition: 0.3, animated: false });
      }, 32);
    }, 0);
  });

  function cardRowTaskId(message: MessageView): string | undefined {
    const data = message.data ?? {};
    const taskId =
      typeof data.taskId === "string" && data.taskId.trim() !== ""
        ? data.taskId
        : undefined;
    if (!taskId) return undefined;
    if (
      message.kind === "task_card" ||
      (message.kind === "message" &&
        message.author === "captain" &&
        typeof data.captainAssignmentId === "string")
    ) {
      return taskId;
    }
    return undefined;
  }

  function taskAttachment(
    task: BoardTaskView,
    key = `task:${task.id}`,
  ): ResolvedAttachment {
    const execId = taskExecutorId(task);
    const assignee = execId ? (host.agent(execId)?.name ?? "") : "";
    return {
      key,
      kind: "task",
      typeLabel: `#${task.number}`,
      pillText: taskStatusLabel(task.status),
      pillTone: taskPillTone(task.status),
      title: task.title,
      meta: assignee || text("nextUnassigned"),
      task,
      taskId: task.id,
    };
  }

  function fallbackTaskAttachment(
    message: MessageView,
    taskId: string,
    key: string,
  ): ResolvedAttachment {
    const data = message.data ?? {};
    const deleted = data.deleted === true;
    const number =
      typeof data.number === "number" && Number.isFinite(data.number)
        ? data.number
        : typeof data.taskNumber === "number" &&
            Number.isFinite(data.taskNumber)
          ? data.taskNumber
          : undefined;
    const status =
      typeof data.status === "string" && data.status.trim() !== ""
        ? data.status
        : "todo";
    const title =
      typeof data.title === "string" && data.title.trim() !== ""
        ? data.title.trim()
        : (message.text ?? "").trim() || uiText("draftNoTitle");
    const assigneeId =
      (typeof data.assignee === "string" && data.assignee.trim()) ||
      (typeof data.assigneeAgentId === "string" &&
        data.assigneeAgentId.trim()) ||
      (message.author === "captain" ? message.mentions[0] : message.agentId) ||
      "";
    const assigneeName = assigneeId
      ? (host.agent(assigneeId)?.name ?? assigneeId)
      : "";
    return {
      key,
      kind: deleted ? "gone" : "task",
      typeLabel: number !== undefined ? `#${number}` : text("nextTaskPrefix"),
      pillText: deleted ? uiText("taskCardDeleted") : taskStatusLabel(status),
      pillTone: deleted ? "muted" : taskPillTone(status),
      title,
      meta: assigneeName || text("nextUnassigned"),
      taskId,
    };
  }

  function resolveAttachments(
    message: MessageView,
    groupCardTaskIds?: ReadonlySet<string>,
  ): ResolvedAttachment[] {
    const out: ResolvedAttachment[] = [];
    const data = message.data ?? {};
    const steps = activeReply(message.status)
      ? []
      : withRealmCalls(savedSteps({ thinking: message.thinking ?? "", data }));

    const refs = activeReply(message.status)
      ? []
      : uniqueArtifactRefs([...savedArtifacts(data), ...publishedRefs(steps)]);
    // The host's list is what says an artifact is gone: before it has loaded, nothing is.
    const artifactsKnown = Boolean(host.state().targets.artifacts);
    for (const ref of refs) {
      const artifact = host.artifacts().find((a) => a.id === ref.artifactId);
      if (!artifact) {
        if (artifactsKnown)
          out.push({
            key: `gone:${ref.artifactId}:${ref.version ?? "latest"}`,
            kind: "gone",
            typeLabel: text("nextArtifacts"),
            pillText: "",
            pillTone: "muted",
            title: uiText("artifactDeleted"),
            meta: "",
          });
        continue;
      }
      const version = ref.version ?? artifact.versions[0]?.number;
      const publisher = artifact.publisherAgentId
        ? (host.agent(artifact.publisherAgentId)?.name ?? "")
        : "";
      out.push({
        key: `art:${artifact.id}:${version ?? "latest"}`,
        kind: "artifact",
        typeLabel: text("nextArtifacts"),
        pillText: version !== undefined ? `v${version}` : "LIVE",
        pillTone: "blue",
        title: artifact.title,
        meta: publisher
          ? `${publisher} · ${messageTime(artifact.updatedAt, false)}`
          : messageTime(artifact.updatedAt, false),
        artifact,
        artifactVersion: version,
      });
    }

    const seenTaskIds = new Set<string>();
    const pushTask = (task: BoardTaskView | undefined, key?: string) => {
      if (!task || seenTaskIds.has(task.id)) return;
      seenTaskIds.add(task.id);
      out.push(taskAttachment(task, key));
    };

    const cardTaskId = cardRowTaskId(message);
    if (cardTaskId) {
      seenTaskIds.add(cardTaskId);
      const cardKey = `card:${message.id}`;
      const found =
        data.deleted === true
          ? undefined
          : host.tasks().find((t) => t.id === cardTaskId);
      out.push(
        found
          ? taskAttachment(found, cardKey)
          : fallbackTaskAttachment(message, cardTaskId, cardKey),
      );
    }

    const tasks = host.tasks();
    for (const ref of createdTaskRefs(steps)) {
      const found = tasks.find(
        (t) =>
          (ref.id !== undefined && t.id === ref.id) ||
          (ref.number !== undefined && t.number === ref.number),
      );
      if (!found || groupCardTaskIds?.has(found.id)) continue;
      pushTask(found);
    }

    if (message.kind === "task_draft") {
      const data = draftData(message);
      const discarded = data.discarded === true;
      const assigneeId = data.assignee || message.agentId;
      const assigneeName = assigneeId
        ? (host.agent(assigneeId)?.name ?? assigneeId)
        : text("nextUnassigned");
      const draftMeta = [
        assigneeName,
        data.branch?.trim() || undefined,
        data.base?.trim() || undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      out.push({
        key: `card:${message.id}`,
        kind: "draft",
        typeLabel: text("nextTaskDraft"),
        pillText: discarded
          ? text("nextDraftDiscarded")
          : text("nextDraftPending"),
        pillTone: discarded ? "muted" : "warning",
        title: draftTitle(message),
        meta: draftMeta,
        draftMessage: message,
        draftPending: !discarded,
      });
    }

    if (message.author === "agent" || message.author === "captain") {
      const caption = (message.text ?? "").trim();
      for (const file of attachedFilesOf(message)) {
        if (isPictureType(file.contentType)) continue;
        const sizeText = fileSize(file.size);
        const subtitle = caption
          ? `${sizeText} · ${caption}`
          : file.contentType
            ? `${sizeText} · ${file.contentType}`
            : sizeText;
        out.push({
          key: `file:${message.id}:${file.id}`,
          kind: "file",
          typeLabel: attachmentVideoType(file.name, file.contentType)
            ? uiText("videoKind")
            : text("nextFiles"),
          pillText: fileTypeBadge(file),
          pillTone: "muted",
          title: file.name,
          meta: subtitle,
          file,
        });
      }
    }

    return out;
  }

  function resolveGroupAttachments(
    groupMessages: readonly MessageView[],
  ): ResolvedAttachment[] {
    const cardTaskIds = new Set<string>();
    for (const msg of groupMessages) {
      const id = cardRowTaskId(msg);
      if (id) cardTaskIds.add(id);
    }
    const out: ResolvedAttachment[] = [];
    const seen = new Set<string>();
    const emittedTaskIds = new Set<string>();
    for (const msg of groupMessages) {
      for (const att of resolveAttachments(msg, cardTaskIds)) {
        if (seen.has(att.key)) continue;
        const tid = att.taskId ?? att.task?.id;
        if (tid) {
          if (emittedTaskIds.has(tid)) continue;
          emittedTaskIds.add(tid);
        }
        seen.add(att.key);
        out.push(att);
      }
    }
    return out;
  }

  const sameFailures = computed(() => sameFailureAsNext(indexed().rows));

  function handleJumpToLatest() {
    awayFromBottom.set(false);
    props.onReturnToLatest?.();
    listRef?.scrollToEnd({ animated: animateFollow(reduceMotion()) });
  }

  return (
    <View style={{ flex: 1, minHeight: 0, position: "relative" }}>
      <List
        ref={(node) => {
          listRef = node ?? undefined;
        }}
        testID="next-chat-stream"
        style={{ flex: 1, minHeight: 0 }}
        scrollbar={props.resizing ? false : undefined}
        each={streamModel().entries}
        keyExtractor={(entry) => entry.primary.id}
        initialScrollAtEnd
        maintainVisibleContentPosition={
          props.detached ? undefined : { autoscrollToBottomThreshold: 2 }
        }
        // design-value: a virtual list's first guess at a row's height, not a drawn size
        estimatedItemSize={134}
        smoothWheel={onWindows}
        scrollEventThrottle={16}
        onScroll={(event) => {
          quoteSelection.dismiss();
          const scrolledUp = event.offset.y < lastOffsetY;
          if (
            event.contentSize.height > event.size.height &&
            event.offset.y > autoLoadScrollThreshold
          ) {
            armedAutoLoad = true;
          }
          lastOffsetY = event.offset.y;
          awayFromBottom.set(
            isAwayFromBottom(
              event.offset.y,
              event.size.height,
              event.contentSize.height,
            ),
          );
          if (
            armedAutoLoad &&
            scrolledUp &&
            shouldAutoLoadOlder(
              event.offset.y,
              event.contentSize.height,
              event.size.height,
              Boolean(props.hasOlder),
              Boolean(props.loadingOlder),
              autoLoadScrollThreshold,
            )
          ) {
            props.onLoadOlder?.();
          }
        }}
        header={() => (
          <If when={props.hasOlder}>
            <View style={{ alignItems: "center", paddingBottom: space[4] }}>
              <View
                testID="next-load-earlier-btn"
                role="button"
                accessibilityLabel={uiText("loadEarlierMessages")}
                accessibilityState={{ busy: Boolean(props.loadingOlder) }}
                onPress={() => {
                  if (!props.loadingOlder) props.onLoadOlder?.();
                }}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                  borderRadius: radius.pill,
                  ...nextElevation(c()).surfaceStyle,
                  cursor: props.loadingOlder ? "default" : "pointer",
                }}
              >
                <If when={props.loadingOlder}>
                  <NextSpinner />
                </If>
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("loadEarlierMessages")}
                </NextText>
              </View>
            </View>
          </If>
        )}
        footer={() => (
          <If when={props.detached}>
            <View style={{ alignItems: "center", paddingTop: space[4] }}>
              <View
                testID="next-load-later-btn"
                role="button"
                accessibilityLabel={uiText("loadLaterMessages")}
                accessibilityState={{ busy: Boolean(props.loadingNewer) }}
                onPress={() => {
                  if (!props.loadingNewer) props.onLoadNewer?.();
                }}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                  borderRadius: radius.pill,
                  ...nextElevation(c()).surfaceStyle,
                  cursor: props.loadingNewer ? "default" : "pointer",
                }}
              >
                <If when={props.loadingNewer}>
                  <NextSpinner />
                </If>
                <NextText variant="caption" tone="muted" weight={weight.medium}>
                  {uiText("loadLaterMessages")}
                </NextText>
              </View>
            </View>
          </If>
        )}
        onViewableItemsChange={({ viewableItems }) => {
          if (!props.onVisibleMessageIds) return;
          const convId = props.conversationId;
          if (
            convId &&
            viewableItems.length > 0 &&
            viewableItems.every(
              (token) =>
                Boolean(token.item.primary.conversationId) &&
                token.item.primary.conversationId !== convId,
            )
          ) {
            return;
          }
          const ids = new Set<string>();
          for (const token of viewableItems) {
            if (
              convId &&
              token.item.primary.conversationId &&
              token.item.primary.conversationId !== convId
            ) {
              continue;
            }
            ids.add(token.item.primary.id);
            for (const cardMsg of token.item.cardMessages) {
              ids.add(cardMsg.id);
            }
            for (const mediaMsg of token.item.mediaMessages) {
              ids.add(mediaMsg.id);
            }
          }
          emitVisibleMessageIds(ids);
        }}
        contentStyle={{
          paddingTop: space[12],
          paddingBottom: space[12],
          paddingHorizontal: space[20],
          gap: space[4],
        }}
        empty={() => (
          <NextEmptyState
            testID="next-chat-messages-empty"
            size="page"
            load={props.load}
            loading={
              <NextMessagesSkeleton label={uiText("loadingConversation")} />
            }
            empty={{
              icon: "chat",
              title: text("nextNoMessagesYet"),
            }}
          />
        )}
      >
        {(entry) => {
          const msg = () => entry().primary;
          const tailQuestion = () => streamModel().tailQ.get(msg().id);
          const tailProposal = () => streamModel().tailP.get(msg().id);
          const proposalOp = () =>
            tailProposal() ??
            operationForProposalMessage(
              msg(),
              host.list<CaptainOperationView>("captain", "operations"),
            );
          const isUser = () => msg().author === "user";
          const reviewItems = () => reviewItemsOf(msg());
          const isReview = () => reviewItems().length > 0;
          const isNotice = () =>
            !isReview() &&
            !proposalOp() &&
            !channelMarkOf(msg()) &&
            isSystemNotice(msg());
          const hasInsertAction = () =>
            (host.state().status === "open" &&
              recipientsOf(msg().id).length > 0) ||
            insertingId() === msg().id;
          const renderInsertTrigger = (align: "start" | "end") => (
            <NextInsertTrigger
              message={msg()}
              recipients={recipientsOf(msg().id)}
              open={insertingId() === msg().id}
              align={align}
              onOpen={() => insertingId.set(msg().id)}
              onClose={() => {
                if (insertingId() === msg().id) insertingId.set(undefined);
              }}
              onLate={props.onLate}
            />
          );
          const rowContent = (
            <View
              testID="next-chat-stream-col"
              style={{
                width: "100%",
                maxWidth: chatMaxWidth(props.chatWidth ?? "standard"),
                alignSelf: "center",
                backgroundColor:
                  isMessageHighlighted(msg().id) && !highlighted()?.cardKey
                    ? c().selectedSoft
                    : undefined,
              }}
            >
              <If
                when={tailQuestion()}
                else={
                  <If
                    when={proposalOp()}
                    else={
                      <If
                        when={isReview()}
                        else={
                          <If
                            when={isNotice()}
                            else={
                              <If
                                when={channelMarkOf(msg())}
                                else={
                                  <If
                                    when={isUser()}
                                    else={
                                      <AgentMessageRow
                                        message={msg()}
                                        members={props.members ?? []}
                                        hideBody={
                                          entry().cardOnly || entry().mediaOnly
                                        }
                                        sameFailureAsNext={sameFailures().has(
                                          msg().id,
                                        )}
                                        mentionRefs={mentionRefs()}
                                        attachments={resolveGroupAttachments(
                                          entry().cardMessages,
                                        )}
                                        mediaMessages={entry().mediaMessages}
                                        routineMessages={entry().cardMessages.filter(
                                          (m) =>
                                            m.kind === "routine_draft" ||
                                            m.kind === "routine_card",
                                        )}
                                        watches={
                                          watchesByTurnId().get(msg().id) ??
                                          EMPTY_WATCHES
                                        }
                                        questions={
                                          questionsByReplyId().get(msg().id) ??
                                          []
                                        }
                                        isCardHighlighted={isCardHighlighted}
                                        highlightedMessage={
                                          isMessageHighlighted(msg().id) &&
                                          !highlighted()?.cardKey
                                        }
                                        insertAction={renderInsertTrigger(
                                          "end",
                                        )}
                                        additions={groupAdditionsOf(entry())}
                                        onOpenArtifact={props.onOpenArtifact}
                                        onOpenTask={props.onOpenTask}
                                        onOpenRoutines={props.onOpenRoutines}
                                        onEditDraft={props.onEditDraft}
                                        onEditRoutineDraft={
                                          props.onEditRoutineDraft
                                        }
                                        onMessageUpdated={
                                          props.onMessageUpdated
                                        }
                                        onRetryReply={props.onRetryReply}
                                        onWidgetDraft={props.onWidgetDraft}
                                        proseMaxWidth={proseMaxWidth()}
                                        onSelectionChange={
                                          props.onQuote
                                            ? (event, reply) =>
                                                quoteSelection.select(
                                                  msg(),
                                                  event,
                                                  reply,
                                                )
                                            : undefined
                                        }
                                      />
                                    }
                                  >
                                    <UserMessageRow
                                      message={msg()}
                                      mentionRefs={mentionRefs()}
                                      additions={additionsOf(msg().id)}
                                      insertAction={renderInsertTrigger("end")}
                                      hasInsertAction={hasInsertAction()}
                                    />
                                  </If>
                                }
                              >
                                {(mark) => (
                                  <NextChannelMessageRow
                                    message={msg()}
                                    mark={mark()}
                                    proseMaxWidth={proseMaxWidth()}
                                    onQuote={props.onQuote}
                                  />
                                )}
                              </If>
                            }
                          >
                            <SystemNoticeRow
                              message={msg()}
                              onOpenRoutines={props.onOpenRoutines}
                            />
                          </If>
                        }
                      >
                        <View
                          style={{
                            gap: space[8],
                            paddingBottom: space[12],
                          }}
                        >
                          <NextCaptainReview
                            items={reviewItems()}
                            time={messageTime(msg().createdAt, false)}
                            action={renderInsertTrigger("end")}
                            onOpenTask={props.onOpenTask}
                            onPending={props.onPending}
                          />
                          <NextInsertedAdditions
                            additions={additionsOf(msg().id)}
                            mentionRefs={mentionRefs()}
                            attachedFiles={attachedFilesOf}
                          />
                        </View>
                      </If>
                    }
                  >
                    {(op) => (
                      <View
                        style={{
                          gap: space[8],
                          paddingBottom: space[12],
                        }}
                      >
                        <NextProposalCard
                          operation={op()}
                          time={messageTime(msg().createdAt, false)}
                          action={
                            tailProposal()
                              ? undefined
                              : renderInsertTrigger("end")
                          }
                          highlighted={
                            isCardHighlighted(`p:${op().id}`) ||
                            isMessageHighlighted(msg().id)
                          }
                          highlightId={`p:${op().id}`}
                        />
                        <If when={!tailProposal()}>
                          <NextInsertedAdditions
                            additions={additionsOf(msg().id)}
                            mentionRefs={mentionRefs()}
                            attachedFiles={attachedFilesOf}
                          />
                        </If>
                      </View>
                    )}
                  </If>
                }
              >
                {(q) => (
                  <View style={{ paddingBottom: space[12] }}>
                    <NextQuestionCard
                      interaction={q()}
                      showAgentHeader
                      highlighted={
                        isCardHighlighted(`q:${q().id}`) ||
                        isMessageHighlighted(msg().id)
                      }
                      highlightId={`q:${q().id}`}
                    />
                  </View>
                )}
              </If>
            </View>
          );
          return rowContent;
        }}
      </List>
      <If when={awayFromBottom() || Boolean(props.detached)}>
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: space[12],
            alignItems: "center",
            pointerEvents: "box-none",
          }}
        >
          <View
            testID="next-jump-to-latest-btn"
            role="button"
            accessibilityLabel={uiText("jumpToLatest")}
            onPress={handleJumpToLatest}
            hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.pill,
              ...nextElevation(c()).cardStyle,
              ...row,
              gap: space[8],
              pointerEvents: "auto",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="arrowDown" sm tone="ink" />
            <NextText variant="small" tone="ink" weight={weight.medium}>
              {uiText("jumpToLatest")}
            </NextText>
          </View>
        </View>
      </If>
      <NextQuoteSelectionOverlay controller={quoteSelection} />
    </View>
  );
}
