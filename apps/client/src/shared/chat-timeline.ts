import type {
  AttachmentView,
  ChannelMessageMark,
  MessageView,
} from "@eta/client-contracts";
import type { HistoryWindow } from "./history-window";
import {
  captainProposalOf,
  isCaptainOutcome,
  isHiddenFromQueue,
  isPictureType,
  isWatchWake,
  publishedRefs,
  savedArtifacts,
  savedSteps,
  systemNoticeOf,
  uniqueArtifactRefs,
} from "@eta/client-contracts";
import { uiText } from "../i18n";
import { reviewItemsOf } from "./captain-review";
import { shownRows } from "./history-window";
import { activeReply } from "./member-status";

/**
 * What a channel wrote: a row the host authored (`author` is "system"; its `kind` is "message" as
 * written today, "system" is read the same) whose `data.channel` only the host sets. Other rows the
 * host authors have no `data.channel`, which is what tells them apart.
 */
export function channelMarkOf(
  message: Pick<MessageView, "author" | "data">,
): ChannelMessageMark | undefined {
  if (message.author !== "system") return undefined;
  const mark = message.data.channel as Partial<ChannelMessageMark> | undefined;
  return typeof mark?.channelId === "string" &&
    typeof mark.platform === "string" &&
    typeof mark.senderId === "string" &&
    typeof mark.senderName === "string"
    ? (mark as ChannelMessageMark)
    : undefined;
}

/** A row drawn as a notice: a system row, except Captain's proposals, which stay cards. */
export function isSystemNotice(
  message: Pick<MessageView, "kind" | "data">,
): boolean {
  return message.kind === "system" && captainProposalOf(message) === undefined;
}

/**
 * Whether a timeline row is hidden from the visible transcript.
 *
 * Captain's proposal outcome is context for Captain's next turn; the proposal card already
 * shows how it ended, so the timeline skips it. `task_draft_decided` is likewise a machine-facing
 * decision marker whose outcome is already shown on the draft card itself.
 */
export function isHiddenTimelineMessage(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  return (
    isCaptainOutcome(message) ||
    isWatchWake(message) ||
    (message.kind === "task_card" &&
      message.data?.handoffRolledBack === true) ||
    message.data?.event === "task_draft_decided" ||
    message.data?.event === "routine_draft_decided"
  );
}

/**
 * Filters out held messages and any agent reply rows queued under them.
 *
 * A message that waits for a lane is not in the conversation yet, and neither is the reply the
 * host queued for it. The host leaves the message out of the window but not the reply rows under
 * it (they carry no `held` of their own), so they are held back here: otherwise the transcript
 * draws an empty turn, as if the message had gone out.
 */
export function filterHeldMessages(
  rows: readonly MessageView[],
  held: readonly MessageView[],
): MessageView[] {
  if (held.length === 0) return [...rows];
  const waiting = new Set(held.map((message) => message.id));
  return rows.filter(
    (message) =>
      !waiting.has(message.id) &&
      !(
        message.author === "agent" &&
        (waiting.has(message.rootMessageId ?? "") ||
          waiting.has(message.replyToId ?? ""))
      ),
  );
}

/**
 * Filters a timeline slice for display: suppresses held messages, held agent reply rows,
 * and hidden internal system rows (such as Captain proposal outcomes).
 */
export function filterTimelineMessages(
  rows: readonly MessageView[],
  held: readonly MessageView[] = [],
): MessageView[] {
  return filterHeldMessages(rows, held).filter(
    (message) => !isHiddenTimelineMessage(message),
  );
}

/**
 * Computes the visible timeline rows for a history window, combining `shownRows`,
 * held-row suppression, and hidden-system-message filtering.
 */
export function visibleTimelineRows(
  state: HistoryWindow,
  timeline: readonly MessageView[],
  held: readonly MessageView[] = [],
): MessageView[] {
  return filterTimelineMessages(shownRows(state, timeline), held);
}

/**
 * Held messages listed in the queue above the composer (excludes Captain messages and
 * internal agent notices).
 */
export function visibleQueueMessages(
  held: readonly MessageView[],
): MessageView[] {
  return held.filter((message) => !isHiddenFromQueue(message));
}

/**
 * Formats a visible system notice into localized display text.
 * Agents are named by what they are called now via `agentName`.
 */
export function systemNoticeText(
  message: Pick<MessageView, "data" | "text">,
  agentName: (id: string) => string | undefined,
): string {
  const name = (id: string) => agentName(id) ?? uiText("taskDeletedAgent");
  const notice = systemNoticeOf(message);
  switch (notice.kind) {
    case "stewardChanged":
      return uiText("systemStewardChanged", {
        to: name(notice.to),
        from: name(notice.from),
      });
    case "stewardSet":
      return uiText("systemStewardSet", { to: name(notice.to) });
    case "stewardCleared":
      return uiText("systemStewardCleared", { from: name(notice.from) });
    case "stewardLeft":
      return uiText("systemStewardLeft", { from: name(notice.from) });
    case "wakeBudget":
      return uiText("systemWakeBudget", { budget: notice.budget });
    case "taskWakeBudget":
      return notice.taskNumber === null
        ? uiText("systemTaskWakeBudgetBare", { budget: notice.budget })
        : uiText("systemTaskWakeBudget", {
            number: notice.taskNumber,
            budget: notice.budget,
          });
    case "createdByCaptain":
      return uiText("systemCreatedByCaptain");
    case "routineReport":
      return notice.title === null
        ? uiText("systemRoutineReportUntitled", { name: notice.name })
        : uiText("systemRoutineReport", {
            name: notice.name,
            title: notice.title,
          });
    case "text":
      return notice.text;
  }
}

/** A timeline entry whose consecutive same-agent card-only rows and image `send_file` rows are folded. */
export interface FoldedTimelineMessage {
  primary: MessageView;
  cardMessages: MessageView[];
  cardOnly: boolean;
  mediaMessages: MessageView[];
  mediaOnly: boolean;
}

/** A Legacy timeline entry whose consecutive same-agent `send_file` image rows are grouped. */
export interface GroupedTimelineRow {
  primary: MessageView;
  mediaMessages: MessageView[];
  mediaOnly: boolean;
}

/** Extracts `data.attachments` from a message row safely. */
export function attachedFilesOf(
  message: Pick<MessageView, "data">,
): AttachmentView[] {
  return Array.isArray(message.data?.attachments)
    ? (message.data.attachments as AttachmentView[])
    : [];
}

function isSendFileMessage(message: MessageView): boolean {
  if (!isAgentOrCaptain(message)) return false;
  if (message.kind !== "message") return false;
  if (activeReply(message.status) || message.status === "failed") return false;
  if (!isFoldTarget(message)) return false;
  if (reviewItemsOf(message).length > 0) return false;
  const files = attachedFilesOf(message);
  if (files.length === 0) return false;
  const data = message.data ?? {};
  if (typeof data.captainAssignmentId === "string") return false;
  if (savedSteps({ thinking: message.thinking ?? "", data }).length > 0) {
    return false;
  }
  if (savedArtifacts(data).length > 0) return false;
  return true;
}

/**
 * Whether `message` is a finished `send_file` image message from an agent or Captain
 * containing only image attachment(s) (with optional caption text) and no steps/artifacts.
 */
export function isImageSendFileMessage(message: MessageView): boolean {
  return (
    isSendFileMessage(message) &&
    attachedFilesOf(message).every((file) => isPictureType(file.contentType))
  );
}

/**
 * Whether `message` is a finished `send_file` non-image message from an agent or Captain
 * containing at least one non-image attachment (with optional caption text) and no steps/artifacts.
 */
export function isFileSendFileMessage(message: MessageView): boolean {
  return (
    isSendFileMessage(message) &&
    !attachedFilesOf(message).every((file) => isPictureType(file.contentType))
  );
}

function isMediaFoldTarget(message: MessageView): boolean {
  if (!isAgentOrCaptain(message)) return false;
  if (message.kind !== "message") return false;
  if (!isFoldTarget(message)) return false;
  if (reviewItemsOf(message).length > 0) return false;
  if (isCardOnlyMessage(message)) return false;
  if (attachedFilesOf(message).length > 0) return false;
  return true;
}

function resolveSendFileTargets(
  messages: readonly MessageView[],
  predicate: (message: MessageView) => boolean,
): Map<string, string> {
  const targetByFileId = new Map<string, string>();
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (!predicate(m) || !m.rootMessageId) continue;
    let matchedId: string | undefined;
    for (let j = i - 1; j >= 0; j -= 1) {
      const candidate = messages[j]!;
      if (
        isMediaFoldTarget(candidate) &&
        sameAgentAuthor(candidate, m) &&
        candidate.rootMessageId === m.rootMessageId
      ) {
        matchedId = candidate.id;
        break;
      }
    }
    if (matchedId === undefined) {
      for (let j = i + 1; j < messages.length; j += 1) {
        const candidate = messages[j]!;
        if (
          isMediaFoldTarget(candidate) &&
          sameAgentAuthor(candidate, m) &&
          candidate.rootMessageId === m.rootMessageId
        ) {
          matchedId = candidate.id;
          break;
        }
      }
    }
    if (matchedId !== undefined) {
      targetByFileId.set(m.id, matchedId);
    }
  }
  return targetByFileId;
}

function isAgentOrCaptain(message: Pick<MessageView, "author">): boolean {
  return message.author === "agent" || message.author === "captain";
}

function sameAgentAuthor(
  a: Pick<MessageView, "author" | "agentId">,
  b: Pick<MessageView, "author" | "agentId">,
): boolean {
  if (!isAgentOrCaptain(a) || !isAgentOrCaptain(b)) return false;
  if (a.author !== b.author) return false;
  if (a.author === "captain") return a.agentId === b.agentId;
  return a.agentId !== null && a.agentId === b.agentId;
}

/**
 * Whether an agent/captain message is card-only (`task_draft`, `task_card`, Captain dispatch card,
 * or an artifact-only row with no text, file attachments, or process steps).
 */
export function isCardOnlyMessage(message: MessageView): boolean {
  if (!isAgentOrCaptain(message)) return false;
  if (
    message.kind === "task_draft" ||
    message.kind === "task_card" ||
    message.kind === "routine_draft" ||
    message.kind === "routine_card"
  ) {
    return true;
  }
  if ((message.text ?? "").trim() !== "") return false;
  const data = message.data ?? {};
  if (Array.isArray(data.attachments) && data.attachments.length > 0) {
    return false;
  }
  const steps = savedSteps({ thinking: message.thinking ?? "", data });
  if (steps.length > 0) return false;

  if (
    message.kind === "message" &&
    message.author === "captain" &&
    typeof data.captainAssignmentId === "string" &&
    typeof data.taskId === "string"
  ) {
    return true;
  }

  const refs = uniqueArtifactRefs([
    ...savedArtifacts(data),
    ...publishedRefs(steps),
  ]);
  return refs.length > 0;
}

function turnMessageIdOf(
  message: Pick<MessageView, "data">,
): string | undefined {
  const id = message.data?.turnMessageId;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

function isFoldTarget(message: MessageView): boolean {
  return (
    message.kind !== "system" &&
    !isSystemNotice(message) &&
    !channelMarkOf(message) &&
    captainProposalOf(message) === undefined
  );
}

function hasTurnLineageConflict(a: MessageView, b: MessageView): boolean {
  if (
    a.rootMessageId &&
    b.rootMessageId &&
    a.rootMessageId !== b.rootMessageId
  ) {
    return true;
  }
  if (a.replyToId && b.replyToId && a.replyToId !== b.replyToId) {
    return true;
  }
  return false;
}

function hasMatchingTurnLineage(a: MessageView, b: MessageView): boolean {
  return (
    (Boolean(a.rootMessageId) && a.rootMessageId === b.rootMessageId) ||
    (Boolean(a.replyToId) && a.replyToId === b.replyToId)
  );
}

function canFoldLegacyCardOnto(
  prev: FoldedTimelineMessage | undefined,
  message: MessageView,
): prev is FoldedTimelineMessage {
  if (!prev) return false;
  if (!isFoldTarget(prev.primary)) return false;
  if (!sameAgentAuthor(prev.primary, message)) return false;
  if (turnMessageIdOf(prev.primary) !== undefined) return false;
  if (hasTurnLineageConflict(prev.primary, message)) return false;
  if (
    activeReply(prev.primary.status) &&
    (message.kind === "task_draft" ||
      message.kind === "task_card" ||
      message.kind === "routine_draft" ||
      message.kind === "routine_card") &&
    !hasMatchingTurnLineage(prev.primary, message)
  ) {
    return false;
  }
  return true;
}

/**
 * Folds card-only messages (`task_draft`, `task_card`, artifact-only) onto their owning turn
 * message and groups consecutive `send_file` image messages from the same agent turn (`rootMessageId`)
 * into a unified `mediaMessages` tray attached to the reply (or standalone media turn).
 */
export function foldConsecutiveAgentCards(
  messages: readonly MessageView[],
): FoldedTimelineMessage[] {
  const targetById = new Map<string, MessageView>();
  for (const message of messages) {
    if (isFoldTarget(message)) {
      targetById.set(message.id, message);
    }
  }
  const mediaTargetById = resolveSendFileTargets(
    messages,
    isImageSendFileMessage,
  );
  const fileTargetById = resolveSendFileTargets(
    messages,
    isFileSendFileMessage,
  );

  const groups: FoldedTimelineMessage[] = [];
  const groupByPrimaryId = new Map<string, FoldedTimelineMessage>();
  const pendingByTurnId = new Map<string, MessageView[]>();
  const pendingMediaByTargetId = new Map<string, MessageView[]>();
  const pendingFilesByTargetId = new Map<string, MessageView[]>();
  const cardGroupByTurnKey = new Map<string, FoldedTimelineMessage>();
  const mediaGroupByKey = new Map<string, FoldedTimelineMessage>();
  const fileGroupByKey = new Map<string, FoldedTimelineMessage>();

  for (const message of messages) {
    if (isImageSendFileMessage(message)) {
      const targetId = mediaTargetById.get(message.id);
      if (targetId !== undefined) {
        const targetGroup = groupByPrimaryId.get(targetId);
        if (targetGroup) {
          targetGroup.mediaMessages.push(message);
        } else {
          const list = pendingMediaByTargetId.get(targetId);
          if (list) list.push(message);
          else pendingMediaByTargetId.set(targetId, [message]);
        }
        continue;
      }

      if (message.rootMessageId) {
        const key = `${message.author}\0${message.agentId ?? ""}\0${message.rootMessageId}`;
        const existing = mediaGroupByKey.get(key);
        if (existing) {
          existing.mediaMessages.push(message);
          continue;
        }
        const group: FoldedTimelineMessage = {
          primary: message,
          cardMessages: [message],
          cardOnly: false,
          mediaMessages: [message],
          mediaOnly: true,
        };
        groups.push(group);
        mediaGroupByKey.set(key, group);
        groupByPrimaryId.set(message.id, group);
        continue;
      }

      const prev = groups.at(-1);
      if (
        prev?.mediaOnly &&
        sameAgentAuthor(prev.primary, message) &&
        prev.primary.rootMessageId === null
      ) {
        prev.mediaMessages.push(message);
        continue;
      }

      const group: FoldedTimelineMessage = {
        primary: message,
        cardMessages: [message],
        cardOnly: false,
        mediaMessages: [message],
        mediaOnly: true,
      };
      groups.push(group);
      groupByPrimaryId.set(message.id, group);
      continue;
    }

    if (isFileSendFileMessage(message)) {
      const targetId = fileTargetById.get(message.id);
      if (targetId !== undefined) {
        const targetGroup = groupByPrimaryId.get(targetId);
        if (targetGroup) {
          targetGroup.cardMessages.push(message);
        } else {
          const list = pendingFilesByTargetId.get(targetId);
          if (list) list.push(message);
          else pendingFilesByTargetId.set(targetId, [message]);
        }
        continue;
      }

      if (message.rootMessageId) {
        const key = `${message.author}\0${message.agentId ?? ""}\0${message.rootMessageId}`;
        const existing = fileGroupByKey.get(key);
        if (existing) {
          existing.cardMessages.push(message);
          continue;
        }
        const group: FoldedTimelineMessage = {
          primary: message,
          cardMessages: [message],
          cardOnly: true,
          mediaMessages: [],
          mediaOnly: false,
        };
        groups.push(group);
        fileGroupByKey.set(key, group);
        groupByPrimaryId.set(message.id, group);
        continue;
      }

      const prev = groups.at(-1);
      if (
        prev?.cardOnly &&
        isFileSendFileMessage(prev.primary) &&
        sameAgentAuthor(prev.primary, message) &&
        prev.primary.rootMessageId === null
      ) {
        prev.cardMessages.push(message);
        continue;
      }

      const group: FoldedTimelineMessage = {
        primary: message,
        cardMessages: [message],
        cardOnly: true,
        mediaMessages: [],
        mediaOnly: false,
      };
      groups.push(group);
      groupByPrimaryId.set(message.id, group);
      continue;
    }

    const cardOnly = isCardOnlyMessage(message);
    const turnId = cardOnly ? turnMessageIdOf(message) : undefined;

    if (cardOnly && turnId !== undefined) {
      const target = targetById.get(turnId);
      if (
        target &&
        target.id !== message.id &&
        sameAgentAuthor(target, message)
      ) {
        const targetGroup = groupByPrimaryId.get(turnId);
        if (targetGroup) {
          targetGroup.cardMessages.push(message);
        } else {
          const list = pendingByTurnId.get(turnId);
          if (list) list.push(message);
          else pendingByTurnId.set(turnId, [message]);
        }
        continue;
      }

      const key = `${turnId}\0${message.author}\0${message.agentId ?? ""}`;
      const existing = cardGroupByTurnKey.get(key);
      if (existing) {
        existing.cardMessages.push(message);
        continue;
      }
      const group: FoldedTimelineMessage = {
        primary: message,
        cardMessages: [message],
        cardOnly: true,
        mediaMessages: [],
        mediaOnly: false,
      };
      groups.push(group);
      cardGroupByTurnKey.set(key, group);
      groupByPrimaryId.set(message.id, group);
      continue;
    }

    if (cardOnly) {
      const prev = groups.at(-1);
      if (canFoldLegacyCardOnto(prev, message)) {
        prev.cardMessages.push(message);
        continue;
      }
    }

    const pendingMedia = pendingMediaByTargetId.get(message.id);
    if (pendingMedia) pendingMediaByTargetId.delete(message.id);
    const pendingFiles = pendingFilesByTargetId.get(message.id);
    if (pendingFiles) pendingFilesByTargetId.delete(message.id);

    const group: FoldedTimelineMessage = {
      primary: message,
      cardMessages: [message],
      cardOnly,
      mediaMessages: pendingMedia ? [...pendingMedia] : [],
      mediaOnly: false,
    };
    if (pendingFiles) {
      group.cardMessages.push(...pendingFiles);
    }
    const pending = pendingByTurnId.get(message.id);
    if (pending) {
      group.cardMessages.push(...pending);
      pendingByTurnId.delete(message.id);
    }
    groups.push(group);
    if (isFoldTarget(message)) {
      groupByPrimaryId.set(message.id, group);
    }
  }
  return groups;
}

/**
 * Groups consecutive `send_file` image messages from the same agent turn (`rootMessageId`)
 * onto their owning reply (or standalone media turn) for Legacy UI while leaving task drafts,
 * task cards, and artifact rows separate.
 */
export function groupConsecutiveAgentImages(
  messages: readonly MessageView[],
): GroupedTimelineRow[] {
  const mediaTargetById = resolveSendFileTargets(
    messages,
    isImageSendFileMessage,
  );
  const groups: GroupedTimelineRow[] = [];
  const groupByPrimaryId = new Map<string, GroupedTimelineRow>();
  const pendingMediaByTargetId = new Map<string, MessageView[]>();
  const mediaGroupByKey = new Map<string, GroupedTimelineRow>();

  for (const message of messages) {
    if (isImageSendFileMessage(message)) {
      const targetId = mediaTargetById.get(message.id);
      if (targetId !== undefined) {
        const targetGroup = groupByPrimaryId.get(targetId);
        if (targetGroup) {
          targetGroup.mediaMessages.push(message);
        } else {
          const list = pendingMediaByTargetId.get(targetId);
          if (list) list.push(message);
          else pendingMediaByTargetId.set(targetId, [message]);
        }
        continue;
      }

      if (message.rootMessageId) {
        const key = `${message.author}\0${message.agentId ?? ""}\0${message.rootMessageId}`;
        const existing = mediaGroupByKey.get(key);
        if (existing) {
          existing.mediaMessages.push(message);
          continue;
        }
        const group: GroupedTimelineRow = {
          primary: message,
          mediaMessages: [message],
          mediaOnly: true,
        };
        groups.push(group);
        mediaGroupByKey.set(key, group);
        continue;
      }

      const prev = groups.at(-1);
      if (
        prev?.mediaOnly &&
        sameAgentAuthor(prev.primary, message) &&
        prev.primary.rootMessageId === null
      ) {
        prev.mediaMessages.push(message);
        continue;
      }

      groups.push({
        primary: message,
        mediaMessages: [message],
        mediaOnly: true,
      });
      continue;
    }

    const pendingMedia = pendingMediaByTargetId.get(message.id);
    if (pendingMedia) pendingMediaByTargetId.delete(message.id);

    const group: GroupedTimelineRow = {
      primary: message,
      mediaMessages: pendingMedia ? [...pendingMedia] : [],
      mediaOnly: false,
    };
    groups.push(group);
    if (isMediaFoldTarget(message)) {
      groupByPrimaryId.set(message.id, group);
    }
  }
  return groups;
}
