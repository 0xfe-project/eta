import type { ChannelView, TimelineSection } from "@eta/client-contracts";
import { Image, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  channelAccountName,
  channelSenderName,
  channelSenderProfile,
  PLATFORM_LOGO_SOURCES,
} from "../../../shared/channel-message";
import { channelMarkOf } from "../../../shared/chat-timeline";
import { row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import { NextText, TonalCard } from "../../ui";

// design-value: social account face 20px inside a 24px box, matching member card avatars
const faceSize = 20;
const faceBox = 24;

/** One white-listed account of a channel bound to the conversation. */
interface Account {
  channel: ChannelView;
  senderId: string;
}

/**
 * The accounts of chat platforms that write into this conversation: each sender on the list of each
 * channel bound to it, one row each, whether or not they have written. A group's are the channels
 * bound to that group; Captain's (`captain`) are the channels bound to Captain, and the two do not
 * mix. Nothing when no channel is bound. A name is the one the user gave in the channel's settings,
 * else the one the platform gives (the host looks it up), else what the sender called themselves in
 * a message already in the conversation (the newest), else the platform's name and "account".
 */
export function NextSocialAccounts(props: {
  conversationId: string;
  captain?: boolean;
}) {
  const host = useHost();
  const accounts = (): Account[] =>
    host
      .list<ChannelView>("channels")
      .filter((channel) => {
        const kind = channel.target?.kind;
        return props.captain
          ? kind === "captain"
          : kind === "group" && channel.target?.id === props.conversationId;
      })
      .flatMap((channel) =>
        (channel.allowedSenders ?? []).map((senderId) => ({
          channel,
          senderId,
        })),
      );
  const names = () => {
    const found = new Map<string, string>();
    const timeline = host.section<TimelineSection>(
      `conversations.${props.conversationId}`,
      "timeline",
    );
    for (const message of timeline?.messages ?? []) {
      const mark = channelMarkOf(message);
      if (
        mark !== undefined &&
        mark.senderName !== "" &&
        mark.senderName !== mark.senderId
      )
        found.set(`${mark.channelId}\n${mark.senderId}`, mark.senderName);
    }
    return found;
  };
  return (
    <If when={accounts().length > 0}>
      <TonalCard testID="next-social-accounts">
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            paddingHorizontal: space[2],
          }}
        >
          <NextText variant="caption" tone="muted">
            {uiText("socialAccounts")}
          </NextText>
        </View>
        <Each
          of={accounts()}
          key={(item) => `${item.channel.id}\n${item.senderId}`}
        >
          {(item) => {
            const photo = () =>
              channelSenderProfile(
                host,
                item().channel.id,
                item().channel.platform,
                item().senderId,
              )()?.image ?? PLATFORM_LOGO_SOURCES[item().channel.platform];
            const name = () =>
              channelSenderName(
                host,
                item().channel.id,
                item().channel.platform,
                item().senderId,
                names().get(`${item().channel.id}\n${item().senderId}`),
                item().channel.senderNames[item().senderId],
                channelAccountName(item().channel.platform),
              );
            return (
              <View
                testID={`next-social-account-${item().senderId}`}
                style={{ ...row, gap: space[8] }}
              >
                <View
                  style={{
                    width: faceBox,
                    height: faceBox,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <Image
                    src={photo()}
                    fadeDuration={0}
                    style={{
                      width: faceSize,
                      height: faceSize,
                      borderRadius: radius.pill,
                    }}
                  />
                </View>
                <NextText
                  variant="small"
                  weight={weight.strong}
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {name()}
                </NextText>
              </View>
            );
          }}
        </Each>
      </TonalCard>
    </If>
  );
}
