import type {
  ChannelMessageMark,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelResults,
  ChannelView,
  TimelineSection,
} from "@eta/client-contracts";
import { directPlatform } from "@eta/client-contracts";
import { computed, signal, untracked } from "nsh";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { platformName, useChannelPlatforms } from "./channel-model";
import { channelMarkOf } from "./chat-timeline";

type Profile = ChannelResults["senderAvatar"];
type Host = ReturnType<typeof useHost>;

/** Platform brand marks on a 24x24 viewbox, shared across Legacy and Next channel views. */
const platformLogoSvgs = {
  feishu:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#3370ff"/><path fill="white" d="M7 5h11v3h-8v3h6v3h-6v5H7z"/></svg>',
  qq: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#1689db"/><path d="M8 15a5 5 0 1 1 1 1l-1-1m5-2 5 5" stroke="white" stroke-width="2" fill="none"/></svg>',
  wecom:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2269cc"/><path d="M5 7l3 10 4-7 4 7 3-10" fill="none" stroke="white" stroke-width="2"/></svg>',
  dingtalk:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#1677ff"/><path fill="white" d="M5 5l14 4-6 11 1-6-4-1 3-2-6-2 6 1z"/></svg>',
  matrix:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#222"/><path fill="white" d="M5 6h2v12H5zM17 6h2v12h-2zM8 9h8v6h-2v-4h-1v4h-2v-4h-1v4H8z"/></svg>',
  line: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#06a84f"/><path fill="white" d="M4 6h16v11h-6l-4 3v-3H4z"/></svg>',
  whatsapp:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#128c7e"/><path fill="white" d="M7 5l3 4-2 2 5 5 2-2 4 2q-1 5-7 2L6 12Q3 7 7 5"/></svg>',
  teams:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#5059c9"/><path fill="white" d="M5 6h14v3h-5v10h-4V9H5z"/></svg>',
  slack:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#4a154b"/><path d="M17 8C17 4 7 4 7 9S17 11 17 15 7 20 7 16" fill="none" stroke="white" stroke-width="2"/></svg>',
  kook: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#18795b"/><path fill="white" d="M6 5h3v6l6-6h4l-7 7 7 7h-4l-6-6v6H6z"/></svg>',
  telegram: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#29a9eb"/><path fill="#fff" d="M5.4 11.8l11.9-4.6c.55-.2 1 .13.83.95l-2.03 9.55c-.15.68-.55.84-1.1.52l-3.1-2.28-1.5 1.44c-.17.17-.3.3-.62.3l.22-3.15 5.73-5.18c.25-.22-.05-.34-.39-.13l-7.08 4.46-3.05-.95c-.66-.2-.67-.66.14-.98z"/></svg>`,
  weixin: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#07c160"/><ellipse cx="10" cy="10.2" rx="5.6" ry="4.6" fill="#fff"/><ellipse cx="15" cy="14.2" rx="4.6" ry="3.8" fill="#fff" stroke="#07c160" stroke-width="1"/><circle cx="8.2" cy="9" r=".8" fill="#07c160"/><circle cx="11.8" cy="9" r=".8" fill="#07c160"/></svg>`,
  discord: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#5865f2"/><path fill="#fff" d="M17.2 7.4a11 11 0 0 0-2.7-.85l-.35.7a10 10 0 0 0-2.95 0l-.35-.7a11 11 0 0 0-2.7.85C6.4 9.9 5.9 12.3 6.15 14.7a11 11 0 0 0 3.3 1.7l.7-1.15a7 7 0 0 1-1.1-.53l.27-.2a7.9 7.9 0 0 0 6.76 0l.27.2c-.35.2-.72.38-1.1.53l.7 1.15a11 11 0 0 0 3.3-1.7c.3-2.8-.5-5.2-1.75-7.3zM9.7 13.3c-.65 0-1.18-.6-1.18-1.33s.52-1.33 1.18-1.33 1.2.6 1.18 1.33c0 .73-.52 1.33-1.18 1.33zm4.6 0c-.65 0-1.18-.6-1.18-1.33s.52-1.33 1.18-1.33 1.2.6 1.18 1.33c0 .73-.52 1.33-1.18 1.33z"/></svg>`,
} as const;

export const PLATFORM_LOGO_SOURCES: Record<string, string> = {
  feishu: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.feishu)}`,
  kook: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.kook)}`,
  qq: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.qq)}`,
  wecom: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.wecom)}`,
  dingtalk: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.dingtalk)}`,
  matrix: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.matrix)}`,
  line: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.line)}`,
  whatsapp: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.whatsapp)}`,
  teams: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.teams)}`,
  slack: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.slack)}`,
  telegram: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.telegram)}`,
  weixin: `data:image/svg+xml;utf8,${encodeURIComponent(platformLogoSvgs.weixin)}`,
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
