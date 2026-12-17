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
import whatsapp from "../../assets/channels/whatsapp.png";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { channelLogos } from "./channel-logos";
import { platformName, useChannelPlatforms } from "./channel-model";
import { channelMarkOf } from "./chat-timeline";

type Profile = ChannelResults["senderAvatar"];
type Host = ReturnType<typeof useHost>;

export const PLATFORM_LOGO_SOURCES: Record<string, string | ImageAsset> = {
  ...channelLogos,
  whatsapp,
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
