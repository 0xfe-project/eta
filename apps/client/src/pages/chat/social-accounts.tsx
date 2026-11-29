import type {
  ChannelPlatform,
  ChannelResults,
  ChannelView,
  TimelineSection,
} from "@eta/client-contracts";
import { effect, Image, signal, untracked, View } from "nsh";
import { colors, Label, row } from "../../components";
import { PlatformLogo } from "../../components/platform-logo";
import { avatar, sizes, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { channelMarkOf } from "./channel-message";

/** One white-listed account of a channel bound to the group. */
interface Account {
  channel: ChannelView;
  senderId: string;
}

/**
 * The accounts of chat platforms that write into this group: each sender on the list of each
 * channel bound to it, one row each, whether or not they have written. Nothing when no channel is
 * bound. The list only holds ids: a name is what the sender called themselves in a message already
 * in the conversation (the newest), else the id.
 */
export function SocialAccounts(props: { conversationId: string }) {
  const host = useHost();
  const c = colors();
  const accounts = (): Account[] =>
    host
      .list<ChannelView>("channels")
      .filter(
        (channel) =>
          channel.target.kind === "group" &&
          channel.target.id === props.conversationId,
      )
      .flatMap((channel) =>
        channel.allowedSenders.map((senderId) => ({ channel, senderId })),
      );
  const names = () => {
    const found = new Map<string, string>();
    const timeline = host.section<TimelineSection>(
      `conversations.${props.conversationId}`,
      "timeline",
    );
    for (const message of timeline?.messages ?? []) {
      const mark = channelMarkOf(message);
      if (mark !== undefined && mark.senderName !== "")
        found.set(`${mark.channelId}\n${mark.senderId}`, mark.senderName);
    }
    return found;
  };
  return (
    <If when={accounts().length}>
      <View
        style={{
          ...row,
          height: sizes.sectionHeader,
          paddingHorizontal: space[12],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label variant="small" tone="muted">
          {uiText("socialAccounts")}
        </Label>
      </View>
      <Each
        of={accounts()}
        key={(item) => `${item.channel.id}\n${item.senderId}`}
      >
        {(item) => (
          <View
            testID={`social-account:${item().senderId}`}
            style={{
              ...row,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              gap: space[8],
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <SocialFace
              channelId={item().channel.id}
              platform={item().channel.platform}
              senderId={item().senderId}
            />
            <Label lines={1} style={{ flex: 1, minWidth: 0 }}>
              {names().get(`${item().channel.id}\n${item().senderId}`) ??
                item().senderId}
            </Label>
          </View>
        )}
      </Each>
    </If>
  );
}

/**
 * The sender's picture on Telegram, which the host fetches and keeps (the client never sees the
 * bot token or Telegram's file address); the platform's logo until it comes, and when there is
 * none, it is hidden, or the ask fails. WeChat gives no picture, so it is its logo.
 */
function SocialFace(props: {
  channelId: string;
  platform: ChannelPlatform;
  senderId: string;
}) {
  const host = useHost();
  const photo = signal<string | null>(null);
  let asked = "";
  effect(() => {
    const { channelId, platform, senderId } = props;
    const key = `${channelId}\n${senderId}`;
    if (platform !== "telegram" || key === asked) return;
    asked = key;
    photo.set(null);
    untracked(() => {
      host
        .call<ChannelResults["senderAvatar"]>("channels", "senderAvatar", {
          channelId,
          senderId,
        })
        .then((result) => {
          if (asked === key) photo.set(result.image);
        })
        // The host answers null for what the platform did wrong; a refusal here is the host being
        // away, or the sender gone from the list. Either way the logo stays.
        .catch(() => undefined);
    });
  });
  return (
    <View
      style={{
        width: avatar.xl,
        height: avatar.xl,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If
        when={photo()}
        else={
          <View testID="social-face:logo">
            <PlatformLogo platform={props.platform} size={avatar.md} />
          </View>
        }
      >
        {(src) => (
          <View testID="social-face:photo">
            <Image
              src={src()}
              fadeDuration={0}
              style={{
                width: avatar.md,
                height: avatar.md,
                borderRadius: avatar.md / 2,
              }}
            />
          </View>
        )}
      </If>
    </View>
  );
}
