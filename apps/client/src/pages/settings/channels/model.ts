import type {
  ChannelArgs,
  ChannelLanguage,
  ChannelStatus,
  ChannelTarget,
  ChannelTargetInput,
  ChannelView,
  ConversationSummary,
} from "@eta/client-contracts";
import type { uiText } from "../../../i18n";
import { WireError } from "@eta/client-contracts/wire";
import { problemText } from "../../../services/problem-text";

type MessageKey = Parameters<typeof uiText>[0];

/** The label of each status: all seven the host can report. */
export const statusLabel = {
  connecting: "channelStatusConnecting",
  connected: "channelStatusConnected",
  needs_reauth: "channelStatusNeedsReauth",
  error: "channelStatusError",
  conflict: "channelStatusConflict",
  target_unavailable: "channelStatusTargetUnavailable",
  disabled: "channelStatusDisabled",
} as const satisfies Record<ChannelStatus, MessageKey>;

/** What a status asks of the user, for the ones that do. */
const statusHint = {
  needs_reauth: "channelHintNeedsReauth",
  conflict: "channelHintConflict",
  target_unavailable: "channelHintTargetUnavailable",
} as const satisfies Partial<Record<ChannelStatus, MessageKey>>;

export function hintFor(status: ChannelStatus): MessageKey | undefined {
  return status in statusHint
    ? statusHint[status as keyof typeof statusHint]
    : undefined;
}

/** An enabled channel that is not reading and will not mend itself: the summary counts it. */
export function needsAttention(channel: ChannelView): boolean {
  return (
    channel.enabled &&
    (channel.status === "needs_reauth" ||
      channel.status === "error" ||
      channel.status === "conflict" ||
      channel.status === "target_unavailable")
  );
}

/**
 * Why a call failed, in the host's own words: its message is the text (a refused group, an empty
 * list), not translated and not replaced. Only a failure that is not the host's (no connection, a
 * timeout) is said as the app says it.
 */
export function channelProblem(problem: unknown): string {
  return problem instanceof WireError && problem.code === "server"
    ? problem.message
    : problemText(problem);
}

/** The colour of a status's dot: a palette name. */
export function statusTone(
  status: ChannelStatus,
): "green" | "warning" | "red" | "muted" {
  switch (status) {
    case "connected":
      return "green";
    case "conflict":
    case "target_unavailable":
      return "warning";
    case "needs_reauth":
    case "error":
      return "red";
    case "connecting":
    case "disabled":
      return "muted";
  }
}

/** The host's own words are not translated: only a link to the Network settings is added to them. */
export function mentionsPrivateNetwork(error: string | null): boolean {
  return error !== null && /private network/i.test(error);
}

/** The language a new channel starts with: the one the interface is in. */
export function startLanguage(locale: string): ChannelLanguage {
  return locale.startsWith("zh") ? "zh" : "en";
}

/** The label of each language the host can speak to a platform in; each names itself. */
export const languageLabel = {
  zh: "channelLanguageZh",
  en: "channelLanguageEn",
} as const satisfies Record<ChannelLanguage, MessageKey>;

/** Where messages go, as the user chooses it; `new` is only offered when adding. */
export type TargetChoice =
  | { kind: "new" }
  | { kind: "group"; id: string }
  | { kind: "captain" };

/** `new` is no `target` at all: the host makes the group. */
export function targetInput(
  choice: TargetChoice,
): ChannelTargetInput | undefined {
  switch (choice.kind) {
    case "new":
      return undefined;
    case "group":
      return { kind: "group", id: choice.id };
    case "captain":
      return { kind: "captain" };
  }
}

export function choiceOf(target: ChannelTarget): TargetChoice {
  return target.kind === "group"
    ? { kind: "group", id: target.id }
    : { kind: "captain" };
}

function sameTarget(choice: TargetChoice, target: ChannelTarget): boolean {
  return choice.kind === "group"
    ? target.kind === "group" && target.id === choice.id
    : choice.kind === target.kind;
}

/** A group is chosen with its id: a group choice with none says what is missing. */
export function targetProblem(choice: TargetChoice): MessageKey | undefined {
  return choice.kind === "group" && choice.id === ""
    ? "channelTargetGroupMissing"
    : undefined;
}

export interface GroupOption {
  id: string;
  name: string;
}

/**
 * The groups a channel may be bound to: the ones not archived. A channel's own group stays in the
 * list even when it is archived or gone, so the form can say what it is bound to now.
 */
export function groupOptions(
  conversations: readonly ConversationSummary[],
  current?: ChannelTarget,
): GroupOption[] {
  const groups = conversations
    .filter((item) => item.kind === "group" && !item.archived)
    .map((item) => ({ id: item.id, name: item.name }));
  if (
    current?.kind === "group" &&
    !groups.some((item) => item.id === current.id)
  )
    groups.unshift({ id: current.id, name: current.name });
  return groups;
}

/**
 * A Telegram user id is a number. Several can be pasted at once, split by commas, spaces or lines;
 * one that is not a number refuses them all, and one already on the list is not added twice.
 */
export function addSenders(
  senders: readonly string[],
  input: string,
): { senders: string[]; problem?: MessageKey } {
  const ids = input.split(/[\s,;，；]+/).filter((item) => item !== "");
  if (ids.some((id) => !/^\d{1,20}$/.test(id)))
    return { senders: [...senders], problem: "channelSenderInvalid" };
  return { senders: [...new Set([...senders, ...ids])] };
}

/** A channel with nobody on its list cannot be on: the host refuses it, so the form says so first. */
export function canEnable(senders: readonly string[]): boolean {
  return senders.length > 0;
}

export interface AddForm {
  name: string;
  token: string;
  senders: readonly string[];
  target: TargetChoice;
  language: ChannelLanguage;
  enabled: boolean;
}

export function addProblem(form: AddForm): MessageKey | undefined {
  return targetProblem(form.target);
}

export function addReady(form: AddForm): boolean {
  return (
    form.name.trim() !== "" &&
    form.token.trim() !== "" &&
    addProblem(form) === undefined &&
    (!form.enabled || canEnable(form.senders))
  );
}

export function addArgs(form: AddForm): ChannelArgs["add"] {
  const target = targetInput(form.target);
  return {
    platform: "telegram",
    name: form.name.trim(),
    token: form.token.trim(),
    allowedSenders: [...form.senders],
    ...(target ? { target } : {}),
    language: form.language,
    enabled: form.enabled,
  };
}

export interface EditForm {
  name: string;
  /** Empty keeps the saved token. */
  token: string;
  senders: readonly string[];
  target: TargetChoice;
  language: ChannelLanguage;
}

export function editProblem(
  channel: ChannelView,
  form: EditForm,
): MessageKey | undefined {
  if (channel.enabled && !canEnable(form.senders))
    return "channelSendersEnabledEmpty";
  return targetProblem(form.target);
}

/** Only what differs from the channel; `undefined` when nothing does. A blank token is not sent. */
export function updateArgs(
  channel: ChannelView,
  form: EditForm,
): ChannelArgs["update"] | undefined {
  const name = form.name.trim();
  const token = form.token.trim();
  const target = targetInput(form.target);
  const args: ChannelArgs["update"] = {
    channelId: channel.id,
    ...(name !== "" && name !== channel.name ? { name } : {}),
    ...(token !== "" ? { token } : {}),
    ...(form.senders.join(",") !== channel.allowedSenders.join(",")
      ? { allowedSenders: [...form.senders] }
      : {}),
    ...(target && !sameTarget(form.target, channel.target) ? { target } : {}),
    ...(form.language !== channel.language ? { language: form.language } : {}),
  };
  return Object.keys(args).length > 1 ? args : undefined;
}

/** A time of day, with the date when it is not today. */
export function formatTime(at: number, locale: string, now = Date.now()) {
  const date = new Date(at);
  const today = date.toDateString() === new Date(now).toDateString();
  return date.toLocaleString(
    locale,
    today
      ? { hour: "numeric", minute: "2-digit" }
      : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  );
}
