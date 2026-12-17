import type { ChannelPlatform } from "@eta/client-contracts";
import { Image, View } from "nsh";
import { PlatformLogo } from "../../components/platform-logo";
import { useHost } from "../../services/host";
import {
  channelSenderProfile,
  channelSenderName as senderName,
  useChannelAccountName as useAccountName,
} from "../../shared/channel-message";

export { senderName, useAccountName };

/**
 * The sender's picture, the platform's logo until it comes, and when there is none, it is hidden,
 * or the ask fails. `size` is the picture and the logo; `box` the room they are centred in.
 */
export function SocialFace(props: {
  channelId: string;
  platform: ChannelPlatform;
  senderId: string;
  size: number;
  box?: number;
}) {
  const host = useHost();
  const photo = () =>
    channelSenderProfile(
      host,
      props.channelId,
      props.platform,
      props.senderId,
    )()?.image ?? null;
  const box = () => props.box ?? props.size;
  return (
    <View
      style={{
        width: box(),
        height: box(),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If
        when={photo()}
        else={
          <View testID="social-face:logo">
            <PlatformLogo platform={props.platform} size={props.size} />
          </View>
        }
      >
        {(src) => (
          <View testID="social-face:photo">
            <Image
              src={src()}
              fadeDuration={0}
              style={{
                width: props.size,
                height: props.size,
                borderRadius: props.size / 2,
              }}
            />
          </View>
        )}
      </If>
    </View>
  );
}
