import type { CollageFace } from "../../app/group-avatar-collage";
import type { LifecycleStateId } from "../../shared/etavatar";
import { EtavatarFace } from "../../app/etavatar-face";
import { GroupAvatarCollage } from "../../app/group-avatar-collage";
import { Host } from "../../services/host";
import {
  resolveAgentAvatarSeed,
  resolveCaptainAvatarSeed,
} from "../../shared/etavatar";
import { avatar, control, radius } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";

// Expanded Captain face (28px)
const avatarLargeSize = control.md;
// design-value: threshold where empty collage icon switches from sm (12px) to md (16px)
const largeEmptyIconThreshold = 36;

export function WinkfoldAvatar(props: {
  id?: string | null;
  seed?: string;
  size?: number;
  shape?: "rounded" | "circle";
  frozen?: boolean;
  compact?: boolean;
  state?: LifecycleStateId;
  testID?: string;
}) {
  const host = Host();
  const size = () => props.size ?? avatar.md;
  const seed = () => resolveAgentAvatarSeed(host, props.id, props.seed);

  return (
    <EtavatarFace
      testID={props.testID}
      seed={seed()}
      size={size()}
      frozen={props.frozen}
      compact={props.compact}
      state={props.state}
      clip={props.shape === "circle"}
      borderRadius={props.shape === "circle" ? radius.pill : undefined}
    />
  );
}

/** Captain's 28px etavatar. */
export function CaptainBloomAvatar(props: {
  size?: number;
  state?: LifecycleStateId;
  testID?: string;
}) {
  const host = Host();
  return (
    <WinkfoldAvatar
      testID={props.testID}
      seed={resolveCaptainAvatarSeed(host)}
      size={props.size ?? avatarLargeSize}
      state={props.state}
      shape="rounded"
    />
  );
}

/**
 * Fixed-square 0/1/2/3/4+ group avatar collage for Colorful (Next UI) lists.
 * Keeps every group row's avatar slot identical in width to align titles and previews
 * cleanly alongside Captain.
 */
export function WinkfoldAvatarCollage(props: {
  faces: readonly CollageFace[];
  size?: number;
  testID?: string;
  avatarTestIDPrefix?: string;
}) {
  const size = () => props.size ?? avatarLargeSize;
  return (
    <GroupAvatarCollage
      testID={props.testID}
      avatarTestIDPrefix={props.avatarTestIDPrefix}
      faces={props.faces}
      size={size()}
      tileRadius={radius.lg}
      emptyFallback={
        <KubaiIcon
          name="chat"
          sm={size() < largeEmptyIconThreshold}
          tone="muted"
        />
      }
    />
  );
}
