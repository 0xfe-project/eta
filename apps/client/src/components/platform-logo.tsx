import type { ChannelPlatform } from "@eta/client-contracts";
import { Image } from "nsh";
import { PLATFORM_LOGO_SOURCES } from "../shared/channel-message";
import { avatar } from "./tokens";

/** A chat platform's logo, at an avatar's size. */
export function PlatformLogo(props: {
  platform: ChannelPlatform;
  size?: number;
}) {
  const size = () => props.size ?? avatar.md;
  return (
    <Image
      src={PLATFORM_LOGO_SOURCES[props.platform]}
      fadeDuration={0}
      style={{ width: size(), height: size(), flexShrink: 0 }}
    />
  );
}
