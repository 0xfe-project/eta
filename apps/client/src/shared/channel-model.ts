import type {
  CHANNEL_PLATFORMS,
  ChannelArgs,
  ChannelLanguage,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelStatus,
  ChannelTarget,
  ChannelTargetInput,
  ChannelView,
  ConversationSummary,
  WeixinLoginFailure,
  WeixinLoginView,
} from "@eta/client-contracts";
import { DIRECT_PLATFORMS, directPlatform } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { uiText } from "../i18n";
import { clientMessages } from "../i18n/messages";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";

type MessageKey = Parameters<typeof uiText>[0];

type Builtin = (typeof CHANNEL_PLATFORMS)[number];

const builtinLabel = {
  telegram: "channelPlatformTelegram",
  weixin: "channelPlatformWeixin",
  discord: "channelPlatformDiscord",
  feishu: "channelPlatformFeishu",
  kook: "channelPlatformKook",
  qq: "channelPlatformQQ",
  wecom: "channelPlatformWeCom",
  slack: "channelPlatformSlack",
  dingtalk: "channelPlatformDingTalk",
  matrix: "channelPlatformMatrix",
  line: "channelPlatformLine",
  whatsapp: "channelPlatformWhatsApp",
  teams: "channelPlatformTeams",
} as const satisfies Record<Builtin, MessageKey>;

/** Hosts predating the catalog support only the three original platforms. */
const legacyPlatforms: ChannelPlatformDescriptor[] = (
  ["telegram", "weixin", "discord"] as const
).map((id) => ({
  id,
  label: clientMessages[builtinLabel[id]][0],
  guilds: id === "discord",
}));

export function useChannelPlatforms() {
  const host = useHost();
  return (): readonly ChannelPlatformDescriptor[] =>
    host.section<ChannelPlatformDescriptor[]>("channels", "platforms") ??
    legacyPlatforms;
}

export function isBuiltinPlatform(id: string): id is Builtin {
  return Object.hasOwn(builtinLabel, id);
}

export function platformName(
  id: string,
  descriptor?: ChannelPlatformDescriptor,
): string {
  return isBuiltinPlatform(id)
    ? uiText(builtinLabel[id])
    : (descriptor?.label ?? id);
}

/** The words of the form that depend on the platform. */
const words = {
  namePlaceholder: {
    telegram: "channelNamePlaceholder",
    weixin: "channelNamePlaceholderWeixin",
    discord: "channelNamePlaceholderDiscord",
    feishu: "channelNamePlaceholderFeishu",
    kook: "channelNamePlaceholderKook",
    qq: "channelNamePlaceholderQQ",
    wecom: "channelNamePlaceholderWeCom",
    slack: "channelNamePlaceholderSlack",
    dingtalk: "channelNamePlaceholderDingTalk",
    matrix: "channelNamePlaceholderMatrix",
    line: "channelNamePlaceholderLine",
    whatsapp: "channelNamePlaceholderWhatsApp",
    teams: "channelNamePlaceholderTeams",
    plugin: "channelNamePlaceholderPlugin",
  },
  tokenHint: {
    telegram: "channelTokenHint",
    weixin: "channelTokenHintWeixin",
    discord: "channelTokenHintDiscord",
    feishu: "channelTokenHintFeishu",
    kook: "channelTokenHintKook",
    qq: "channelTokenHintQQ",
    wecom: "channelTokenHintWeCom",
    slack: "channelTokenHintSlack",
    dingtalk: "channelTokenHintDingTalk",
    matrix: "channelTokenHintMatrix",
    line: "channelTokenHintLine",
    whatsapp: "channelTokenHintWhatsApp",
    teams: "channelTokenHintTeams",
    plugin: "channelConfigHint",
  },
  sendersHint: {
    telegram: "channelSendersHint",
    weixin: "channelSendersHintWeixin",
    discord: "channelSendersHintDiscord",
    feishu: "channelSendersHintFeishu",
    kook: "channelSendersHintKook",
    qq: "channelSendersHintQQ",
    wecom: "channelSendersHintWeCom",
    slack: "channelSendersHintSlack",
    dingtalk: "channelSendersHintDingTalk",
    matrix: "channelSendersHintMatrix",
    line: "channelSendersHintLine",
    whatsapp: "channelSendersHintWhatsApp",
    teams: "channelSendersHintTeams",
    plugin: "channelSendersHintPlugin",
  },
  senderPlaceholder: {
    telegram: "channelSenderPlaceholder",
    weixin: "channelSenderPlaceholderWeixin",
    discord: "channelSenderPlaceholderDiscord",
    feishu: "channelSenderPlaceholderFeishu",
    kook: "channelSenderPlaceholderKook",
    qq: "channelSenderPlaceholderQQ",
    wecom: "channelSenderPlaceholderWeCom",
    slack: "channelSenderPlaceholderSlack",
    dingtalk: "channelSenderPlaceholderDingTalk",
    matrix: "channelSenderPlaceholderMatrix",
    line: "channelSenderPlaceholderLine",
    whatsapp: "channelSenderPlaceholderWhatsApp",
    teams: "channelSenderPlaceholderTeams",
    plugin: "channelSenderPlaceholderPlugin",
  },
} as const satisfies Record<string, Record<Builtin | "plugin", MessageKey>>;

export function platformText(
  key: keyof typeof words,
  id: ChannelPlatform,
): MessageKey {
  return words[key][isBuiltinPlatform(id) ? id : "plugin"];
}

/** The gateway a WeChat channel starts with: where the QR login hands out tokens. */
export const DEFAULT_WEIXIN_BASE_URL = "https://ilinkai.weixin.qq.com";

/** The label of each status the host can report. */
export const statusLabel = {
  connecting: "channelStatusConnecting",
  connected: "channelStatusConnected",
  needs_reauth: "channelStatusNeedsReauth",
  error: "channelStatusError",
  conflict: "channelStatusConflict",
  target_unavailable: "channelStatusTargetUnavailable",
  plugin_missing: "channelStatusPluginMissing",
  disabled: "channelStatusDisabled",
} as const satisfies Record<ChannelStatus, MessageKey>;

/** What a status asks of the user, for the ones that do. */
const statusHint = {
  needs_reauth: "channelHintNeedsReauth",
  conflict: "channelHintConflict",
  target_unavailable: "channelHintTargetUnavailable",
  plugin_missing: "channelHintPluginMissing",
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
      channel.status === "plugin_missing" ||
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
    case "plugin_missing":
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

/** What a sender id looks like on each platform, and what is said when it does not. */
const senderFormat = {
  feishu: {
    format: DIRECT_PLATFORMS.feishu.sender,
    problem: "channelSenderInvalidFeishu",
  },
  kook: {
    format: DIRECT_PLATFORMS.kook.sender,
    problem: "channelSenderInvalidKook",
  },
  qq: {
    format: DIRECT_PLATFORMS.qq.sender,
    problem: "channelSenderInvalidQQ",
  },
  wecom: {
    format: DIRECT_PLATFORMS.wecom.sender,
    problem: "channelSenderInvalidWeCom",
  },
  dingtalk: {
    format: DIRECT_PLATFORMS.dingtalk.sender,
    problem: "channelSenderInvalidDingTalk",
  },
  matrix: {
    format: DIRECT_PLATFORMS.matrix.sender,
    problem: "channelSenderInvalidMatrix",
  },
  line: {
    format: DIRECT_PLATFORMS.line.sender,
    problem: "channelSenderInvalidLine",
  },
  whatsapp: {
    format: DIRECT_PLATFORMS.whatsapp.sender,
    problem: "channelSenderInvalidWhatsApp",
  },
  teams: {
    format: DIRECT_PLATFORMS.teams.sender,
    problem: "channelSenderInvalidTeams",
  },
  slack: {
    format: DIRECT_PLATFORMS.slack.sender,
    problem: "channelSenderInvalidSlack",
  },
  telegram: { format: /^\d{1,20}$/, problem: "channelSenderInvalid" },
  weixin: {
    format: /^[\w.=-]+@im\.wechat$/,
    problem: "channelSenderInvalidWeixin",
  },
  discord: { format: /^\d{17,20}$/, problem: "channelSenderInvalidDiscord" },
} as const satisfies Record<Builtin, { format: RegExp; problem: MessageKey }>;

/**
 * Built-ins accept pasted lists. For plugins, each line is one opaque platform ID;
 * only the host's adapter can check its platform-specific format.
 */
export function addSenders(
  senders: readonly string[],
  input: string,
  platform: ChannelPlatform = "telegram",
): { senders: string[]; problem?: MessageKey } {
  const builtin = isBuiltinPlatform(platform);
  const ids = builtin
    ? input.split(/[\s,;，；]+/).filter(Boolean)
    : input
        .split(/\r?\n/)
        .map((id) => id.trim())
        .filter(Boolean);
  const { format, problem } = builtin
    ? senderFormat[platform]
    : {
        format: /^[^\s\p{Cc}]+$/u,
        problem: "channelSenderInvalidPlugin" as const,
      };
  if (ids.some((id) => !format.test(id)))
    return { senders: [...senders], problem };
  return { senders: [...new Set([...senders, ...ids])] };
}

/** Names that read apart: one that more than one account has is numbered, in order, so a list of them is not the same words twice. */
export function distinctNames(names: readonly string[]): string[] {
  const total = new Map<string, number>();
  for (const name of names) total.set(name, (total.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return names.map((name) => {
    if ((total.get(name) ?? 0) < 2) return name;
    const number = (seen.get(name) ?? 0) + 1;
    seen.set(name, number);
    return `${name} ${number}`;
  });
}

/** A channel with nobody on its list cannot be on: the host refuses it, so the form says so first. */
export function canEnable(senders: readonly string[]): boolean {
  return senders.length > 0;
}

/** The names typed for the senders on the list: trimmed, a blank one left out, one for someone no longer on the list dropped. */
function namesOf(
  senders: readonly string[],
  names: Readonly<Record<string, string>>,
): Record<string, string> {
  const kept: Record<string, string> = Object.create(null);
  for (const id of senders) {
    const name = Object.hasOwn(names, id) ? names[id]?.trim() : undefined;
    if (name) kept[id] = name;
  }
  return kept;
}

function sameNames(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((id) => a[id] === b[id])
  );
}

interface AddForm extends EditForm {
  accountId?: string;
  enabled: boolean;
}

function credential(platform: ChannelPlatform, form: AddForm | EditForm) {
  const bot = form.token.trim();
  const app = form.appToken?.trim();
  const spec = directPlatform(platform);
  if (!spec?.appLabel) return bot;
  const parts = spec.verifyLabel
    ? [app, form.verifyToken?.trim(), bot]
    : [app, bot];
  return parts.some(Boolean) ? parts.join(":") : "";
}

function credentialProblem(
  platform: ChannelPlatform,
  form: AddForm | EditForm,
  editing = false,
): MessageKey | undefined {
  const pattern = directPlatform(platform)?.credential;
  if (!pattern) return;
  const value = credential(platform, form);
  if ((value || !editing) && !pattern.test(value))
    return platform === "slack"
      ? "channelSlackTokens"
      : "channelCallbackTokens";
}

export function addProblem(form: AddForm): MessageKey | undefined {
  const spec = directPlatform(form.platform.id);
  if (spec && !spec.account.test(form.accountId?.trim() ?? ""))
    return "channelInvalidAccount";
  return (
    credentialProblem(form.platform.id, form) ?? targetProblem(form.target)
  );
}

export function addReady(form: AddForm): boolean {
  return (
    form.name.trim() !== "" &&
    (form.platform.fields === undefined
      ? form.token.trim() !== ""
      : form.platform.fields.every(
          ({ key }) => configValue(form.config, key).trim() !== "",
        )) &&
    addProblem(form) === undefined &&
    (!form.enabled || canEnable(form.senders))
  );
}

export function addArgs(form: AddForm): ChannelArgs["add"] {
  const target = targetInput(form.target);
  const { platform } = form;
  const baseUrl = platform.id === "weixin" ? form.baseUrl?.trim() : undefined;
  const senderNames = namesOf(form.senders, form.senderNames ?? {});
  return {
    platform: platform.id,
    ...(directPlatform(platform.id)
      ? { accountId: form.accountId!.trim() }
      : {}),
    name: form.name.trim(),
    ...(platform.fields
      ? { config: configPatch(platform.fields, form.config) }
      : { token: credential(platform.id, form) }),
    allowedSenders: [...form.senders],
    ...(Object.keys(senderNames).length > 0 ? { senderNames } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    ...(target ? { target } : {}),
    language: form.language,
    ...(form.mirror ? { mirror: true } : {}),
    ...(platform.guilds && form.guilds ? { guilds: true } : {}),
    enabled: form.enabled,
  };
}

interface EditForm {
  platform: ChannelPlatformDescriptor;
  config?: Readonly<Record<string, string>>;
  name: string;
  /** The gateway address, for WeChat only; empty keeps the saved one. */
  baseUrl?: string | undefined;
  /** Empty keeps the saved token. */
  token: string;
  appToken?: string;
  verifyToken?: string;
  senders: readonly string[];
  /** The names typed for some of `senders`, by id; absent leaves the saved ones. */
  senderNames?: Readonly<Record<string, string>> | undefined;
  target: TargetChoice;
  language: ChannelLanguage;
  mirror?: boolean | undefined;
  guilds?: boolean | undefined;
}

export function configValue(values: EditForm["config"], key: string): string {
  return values && Object.hasOwn(values, key) ? values[key]! : "";
}

function configPatch(
  fields: NonNullable<ChannelPlatformDescriptor["fields"]>,
  values: EditForm["config"],
) {
  const patch: Record<string, string> = Object.create(null);
  for (const { key } of fields) {
    const value = configValue(values, key);
    if (value.trim() !== "") patch[key] = value;
  }
  return patch;
}

export function editProblem(
  channel: ChannelView,
  form: EditForm,
): MessageKey | undefined {
  const problem = credentialProblem(channel.platform, form, true);
  if (problem) return problem;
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
  const fields = form.platform.fields;
  const config = fields && configPatch(fields, form.config);
  const token = fields ? "" : credential(channel.platform, form);
  const target = targetInput(form.target);
  const baseUrl =
    channel.platform === "weixin" ? form.baseUrl?.trim() : undefined;
  const names =
    form.senderNames === undefined
      ? undefined
      : namesOf(form.senders, form.senderNames);
  const saved = namesOf(form.senders, channel.senderNames);
  const args: ChannelArgs["update"] = {
    channelId: channel.id,
    ...(name !== "" && name !== channel.name ? { name } : {}),
    ...(baseUrl && baseUrl !== channel.baseUrl ? { baseUrl } : {}),
    ...(token !== "" ? { token } : {}),
    ...(config && Object.keys(config).length > 0 ? { config } : {}),
    ...(form.senders.length !== channel.allowedSenders.length ||
    form.senders.some((id, index) => id !== channel.allowedSenders[index])
      ? { allowedSenders: [...form.senders] }
      : {}),
    ...(names && !sameNames(names, saved) ? { senderNames: names } : {}),
    ...(target && !sameTarget(form.target, channel.target) ? { target } : {}),
    ...(form.language !== channel.language ? { language: form.language } : {}),
    ...(form.mirror !== undefined && form.mirror !== channel.mirror
      ? { mirror: form.mirror }
      : {}),
    ...(form.platform.guilds &&
    form.guilds !== undefined &&
    form.guilds !== channel.guilds
      ? { guilds: form.guilds }
      : {}),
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

/** What the QR login shows while it waits: the states that are not the end. */
export const loginStateLabel = {
  wait: "channelScanWait",
  scanned: "channelScanScanned",
  verify: "channelScanVerify",
} as const satisfies Partial<Record<WeixinLoginView["state"], MessageKey>>;

/** Why a login ended without credentials. `error` and `cancelled` have no fixed words: the host's own, or none. */
export const loginFailureLabel = {
  binded: "channelScanBinded",
  expired: "channelScanExpired",
  blocked: "channelScanBlocked",
  timeout: "channelScanTimeout",
  host_rejected: "channelScanHostRejected",
  incomplete: "channelScanIncomplete",
} as const satisfies Partial<Record<WeixinLoginFailure, MessageKey>>;

/** Why the QR code on screen is a new one. */
export const loginRenewedLabel = {
  expired: "channelScanRenewedExpired",
  blocked: "channelScanRenewedBlocked",
} as const satisfies Record<
  NonNullable<WeixinLoginView["renewed"]>,
  MessageKey
>;

/** A login that has ended, one way or the other: the host has no session for it any more. */
export function loginEnded(view: WeixinLoginView): boolean {
  return view.state === "confirmed" || view.state === "failed";
}

/** The words for why a login ended, when there are fixed ones. */
export function loginFailureKey(
  reason: WeixinLoginFailure | undefined,
): MessageKey | undefined {
  return reason === undefined
    ? undefined
    : (loginFailureLabel as Partial<Record<WeixinLoginFailure, MessageKey>>)[
        reason
      ];
}

/** What a confirmed login hands to the form; absent when it came without a token. */
export function loginCredentials(
  view: WeixinLoginView,
): { token: string; baseUrl: string; userId?: string } | undefined {
  if (view.state !== "confirmed" || !view.botToken || !view.baseUrl)
    return undefined;
  return {
    token: view.botToken,
    baseUrl: view.baseUrl,
    ...(view.userId ? { userId: view.userId } : {}),
  };
}

/** The person who scanned is on the list of senders, once. */
export function withSender(
  senders: readonly string[],
  userId: string | undefined,
): string[] {
  return userId === undefined || senders.includes(userId)
    ? [...senders]
    : [...senders, userId];
}
