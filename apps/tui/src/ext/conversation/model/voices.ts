import type {
  AgentView,
  ChannelMessageMark,
  MessageView,
} from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import type { Translate } from "../../../i18n/messages";
import type { TranscriptItem } from "../contract";
import {
  captainRequestResolutionOf,
  groupCoordinationInboundOf,
  groupCoordinationResolutionOf,
} from "@eta/client-contracts";
import { translatorFor } from "../../../i18n/messages";
import { feedMessages } from "../feed/messages";
import { attachmentsOf } from "./attachments";

type Agents = readonly Pick<AgentView, "id" | "name">[];
type Texts = Translate<keyof (typeof feedMessages)["en"]>;
export type VoiceItem = Extract<TranscriptItem, { kind: "voice" }>;

const CAPTAIN_NAME = "Captain";
const SOURCE_SEPARATOR = " · ";

const PLATFORM_NAMES: Readonly<
  Record<string, keyof (typeof feedMessages)["en"]>
> = {
  telegram: "platformTelegram",
  weixin: "platformWeixin",
  discord: "platformDiscord",
  feishu: "platformFeishu",
  kook: "platformKook",
  qq: "platformQq",
  wecom: "platformWecom",
  dingtalk: "platformDingtalk",
  matrix: "platformMatrix",
  line: "platformLine",
  whatsapp: "platformWhatsapp",
  teams: "platformTeams",
  slack: "platformSlack",
};

export function voiceOf(
  row: MessageView,
  agents: Agents,
  t: Texts,
): VoiceItem | undefined {
  if (row.author === "captain") return captainVoice(row, agents, t);
  return (
    channelVoice(row, t) ??
    requestVoice(row, agents, t) ??
    resolutionVoice(row, agents, t)
  );
}

export function queuedLine(
  row: MessageView,
  agents: Agents,
  locale: Locale,
): string {
  const t: Texts = translatorFor(feedMessages, locale);
  const voice = voiceOf(row, agents, t);
  const text = voice?.text ?? row.text;
  const files = attachmentsOf(row.data);
  const shown =
    text === "" && files.length > 0
      ? t("queuedFiles", {
          names: files.map((file) => file.name).join(t("nameSeparator")),
        })
      : (text.split("\n")[0] ?? "");
  if (voice === undefined) return shown;
  return `‹ ${headingOf(voice)}: ${shown}`;
}

function headingOf(voice: VoiceItem): string {
  return voice.source === undefined
    ? voice.name
    : `${voice.name}${SOURCE_SEPARATOR}${voice.source}`;
}

function voice(
  row: MessageView,
  name: string,
  source: string | undefined,
  text: string,
  markdown: boolean,
): VoiceItem {
  return {
    kind: "voice",
    key: row.id,
    name,
    source,
    text,
    markdown,
    attachments: attachmentsOf(row.data),
  };
}

function agentNamed(agents: Agents, id: string | null): string | undefined {
  return agents.find((agent) => agent.id === id)?.name;
}

function channelMarkOf(row: MessageView): ChannelMessageMark | undefined {
  if (row.author !== "system") return undefined;
  const mark = row.data.channel as Partial<ChannelMessageMark> | undefined;
  return typeof mark?.channelId === "string" &&
    typeof mark.platform === "string" &&
    typeof mark.senderId === "string" &&
    typeof mark.senderName === "string"
    ? (mark as ChannelMessageMark)
    : undefined;
}

function withoutHeader(text: string): string {
  if (!text.startsWith("> ")) return text;
  const end = text.indexOf("\n\n");
  if (end !== -1) return text.slice(end + 2);
  return text.includes("\n") ? text : "";
}

function channelVoice(row: MessageView, t: Texts): VoiceItem | undefined {
  const mark = channelMarkOf(row);
  if (mark === undefined) return undefined;
  const key = Object.hasOwn(PLATFORM_NAMES, mark.platform)
    ? PLATFORM_NAMES[mark.platform]
    : undefined;
  const platform = key === undefined ? mark.platform : t(key);
  const named =
    mark.senderName.trim() !== "" && mark.senderName !== mark.senderId;
  return voice(
    row,
    named ? mark.senderName : platform,
    named ? platform : undefined,
    withoutHeader(row.text),
    false,
  );
}

function requestVoice(
  row: MessageView,
  agents: Agents,
  t: Texts,
): VoiceItem | undefined {
  const request = groupCoordinationInboundOf(row);
  if (request === undefined) return undefined;
  const text = [
    request.requestText,
    ...(request.targetHint
      ? [t("requestTarget", { target: request.targetHint })]
      : []),
    ...(request.contextText ? [request.contextText] : []),
  ].join("\n\n");
  return voice(
    row,
    agentNamed(agents, request.fromAgentId) ?? request.fromAgentName,
    t("fromGroup", { group: request.fromConversationName }),
    text,
    true,
  );
}

function resolutionVoice(
  row: MessageView,
  agents: Agents,
  t: Texts,
): VoiceItem | undefined {
  const answer = groupCoordinationResolutionOf(row);
  if (answer === undefined) return undefined;
  return voice(
    row,
    agentNamed(agents, answer.fromAgentId) ?? answer.fromAgentName,
    t(answer.status === "declined" ? "declinedFromGroup" : "replyFromGroup", {
      group: answer.fromConversationName,
    }),
    row.text,
    true,
  );
}

function captainVoice(row: MessageView, agents: Agents, t: Texts): VoiceItem {
  const name = agentNamed(agents, row.agentId) ?? CAPTAIN_NAME;
  const answer = captainRequestResolutionOf(row);
  const asker =
    answer &&
    (agentNamed(agents, answer.toAgentId) ??
      answer.toAgentName ??
      answer.toAgentId.slice(0, 6));
  const parts = [
    ...(name === CAPTAIN_NAME ? [] : [t("captainSource")]),
    ...(answer === undefined
      ? []
      : [
          t(answer.status === "declined" ? "declinedTo" : "replyTo", {
            name: asker!,
          }),
        ]),
  ];
  return voice(
    row,
    name,
    parts.length === 0 ? undefined : parts.join(SOURCE_SEPARATOR),
    row.text,
    true,
  );
}
