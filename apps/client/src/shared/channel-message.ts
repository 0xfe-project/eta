import type {
  ChannelMessageMark,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelResults,
  ChannelView,
  TimelineSection,
} from "@eta/client-contracts";
import type { ImageAsset } from "nsh";
import { directPlatform } from "@eta/client-contracts";
import { computed, signal, untracked } from "nsh";
import dingtalk from "../../assets/channels/dingtalk.png";
import feishu from "../../assets/channels/feishu.png";
import kook from "../../assets/channels/kook.png";
import line from "../../assets/channels/line.png";
import matrix from "../../assets/channels/matrix.png";
import qq from "../../assets/channels/qq.png";
import slack from "../../assets/channels/slack.png";
import teams from "../../assets/channels/teams.png";
import wecom from "../../assets/channels/wecom.png";
import weixin from "../../assets/channels/weixin.png";
import whatsapp from "../../assets/channels/whatsapp.png";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { platformName, useChannelPlatforms } from "./channel-model";
import { channelMarkOf } from "./chat-timeline";

type Profile = ChannelResults["senderAvatar"];
type Host = ReturnType<typeof useHost>;

const platformLogoSvgs = {
  telegram: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#29a9eb"/><path fill="#fff" d="M5.4 11.8l11.9-4.6c.55-.2 1 .13.83.95l-2.03 9.55c-.15.68-.55.84-1.1.52l-3.1-2.28-1.5 1.44c-.17.17-.3.3-.62.3l.22-3.15 5.73-5.18c.25-.22-.05-.34-.39-.13l-7.08 4.46-3.05-.95c-.66-.2-.67-.66.14-.98z"/></svg>`,
  discord: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#5865f2"/><path fill="#fff" d="M17.2 7.4a11 11 0 0 0-2.7-.85l-.35.7a10 10 0 0 0-2.95 0l-.35-.7a11 11 0 0 0-2.7.85C6.4 9.9 5.9 12.3 6.15 14.7a11 11 0 0 0 3.3 1.7l.7-1.15a7 7 0 0 1-1.1-.53l.27-.2a7.9 7.9 0 0 0 6.76 0l.27.2c-.35.2-.72.38-1.1.53l.7 1.15a11 11 0 0 0 3.3-1.7c.3-2.8-.5-5.2-1.75-7.3zM9.7 13.3c-.65 0-1.18-.6-1.18-1.33s.52-1.33 1.18-1.33 1.2.6 1.18 1.33c0 .73-.52 1.33-1.18 1.33zm4.6 0c-.65 0-1.18-.6-1.18-1.33s.52-1.33 1.18-1.33 1.2.6 1.18 1.33c0 .73-.52 1.33-1.18 1.33z"/></svg>`,
} as const;

export const PLATFORM_LOGO_SOURCES: Record<string, string | ImageAsset> = {
  dingtalk,
  feishu,
  kook,
  line,
  matrix,
  qq,
  slack,
  teams,
  wecom,
  weixin,
  whatsapp,
  telegram: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.telegram)}`,
  discord: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.discord)}`,
};

const freshProfile = () => signal<Profile | null>(null);
const keptProfiles = new WeakMap<
  Host,
  Map<string, ReturnType<typeof freshProfile>>
>();

/** Fetches & caches a remote channel sender's avatar and platform display name once per host. */
export function channelSenderProfile(
  host: Host,
  channelId: string,
  platform: ChannelPlatform,
  senderId: string,
): () => Profile | null {
  if (
    platform !== "telegram" &&
    platform !== "discord" &&
    !directPlatform(platform)
  )
    return () => null;
  let byKey = keptProfiles.get(host);
  if (byKey === undefined) {
    byKey = new Map();
    keptProfiles.set(host, byKey);
  }
  const key = `${channelId}\n${senderId}`;
  let profile = byKey.get(key);
  if (profile === undefined) {
    const slot = freshProfile();
    profile = slot;
    byKey.set(key, slot);
    untracked(() => {
      host
        .call<Profile>(
          "channels",
          "senderAvatar",
          { channelId, senderId },
          { silent: true },
        )
        .then((result) => slot.set(result))
        .catch(() => undefined);
    });
  }
  return profile;
}

/** Resolves a channel sender's display name: local override > platform profile > message > fallback. */
export function channelSenderName(
  host: Host,
  channelId: string,
  platform: ChannelPlatform,
  senderId: string,
  written: string | undefined,
  given?: string,
  fallback: string = senderId,
): string {
  if (typeof given === "string") return given;
  const name = channelSenderProfile(host, channelId, platform, senderId)()
    ?.name;
  return name ?? written ?? fallback;
}

/** Generic fallback account label for an external channel platform. */
export function channelAccountName(
  platform: ChannelPlatform,
  descriptor?: ChannelPlatformDescriptor,
): string {
  return uiText("socialAccountName", {
    platform: platformName(platform, descriptor),
  });
}

/** Hook returning a formatter for generic fallback account labels, resolving plugin platform descriptors. */
export function useChannelAccountName() {
  const platforms = useChannelPlatforms();
  return (id: ChannelPlatform) =>
    channelAccountName(
      id,
      platforms().find((item) => item.id === id),
    );
}

/** One row per allowed sender on each bound channel, including silent senders. */
export function useChannelAccounts(props: {
  conversationId: string;
  captain?: boolean;
}) {
  const host = useHost();
  const accountName = useChannelAccountName();
  const names = computed(() => {
    const found = new Map<string, string>();
    const timeline = host.section<TimelineSection>(
      `conversations.${props.conversationId}`,
      "timeline",
    );
    for (const message of timeline?.messages ?? []) {
      const mark = channelMarkOf(message);
      if (mark && mark.senderName !== "" && mark.senderName !== mark.senderId)
        found.set(`${mark.channelId}\n${mark.senderId}`, mark.senderName);
    }
    return found;
  });
  return computed(() =>
    host
      .list<ChannelView>("channels")
      .filter(({ target }) =>
        props.captain
          ? target.kind === "captain"
          : target.kind === "group" && target.id === props.conversationId,
      )
      .flatMap((channel) =>
        [...new Set(channel.allowedSenders)].map((senderId) => {
          const { id: channelId, platform } = channel;
          const key = `${channelId}\n${senderId}`;
          return {
            key,
            channelId,
            platform,
            senderId,
            name: () =>
              channelSenderName(
                host,
                channelId,
                platform,
                senderId,
                names().get(key),
                channel.senderNames[senderId],
                accountName(platform),
              ),
          };
        }),
      ),
  );
}

function stripTrailingSenderId(
  source: string,
  mark: ChannelMessageMark,
): string {
  const tail = ` · from ${mark.senderId}`;
  return source.endsWith(tail) ? source.slice(0, -tail.length) : source;
}

/**
 * Splits a host-authored external channel message into its attribution header (`source`)
 * and user-written message body (`body`).
 */
export function channelMessageParts(
  text: string,
  mark: ChannelMessageMark,
): { source: string; body: string } {
  const end = text.indexOf("\n\n");
  if (text.startsWith("> ") && end !== -1) {
    return {
      source: stripTrailingSenderId(text.slice(2, end), mark),
      body: text.slice(end + 2),
    };
  }
  return {
    source:
      mark.senderName === mark.senderId
        ? mark.platform
        : `${mark.platform} · ${mark.senderName}`,
    body: text,
  };
}
