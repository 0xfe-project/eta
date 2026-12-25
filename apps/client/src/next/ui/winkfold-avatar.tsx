import type { LifecycleStateId } from "../../shared/etavatar";
import { View } from "nsh";
import { EtavatarFace } from "../../app/etavatar-face";
import { Host } from "../../services/host";
import {
  resolveAgentAvatarSeed,
  resolveCaptainAvatarSeed,
} from "../../shared/etavatar";
import { colors, nextElevation, row } from "../../shared/theme";
import { avatar, control, icon, radius } from "../../shared/tokens";

// Expanded Captain face (28px) and group stack coin (20px inner + 2 * 1.5px ring = 23px outer)
const avatarLargeSize = control.md;
const stackAvatarSize = icon.lg;
// design-value: 20px avatar + 2 * 1.5px ring = 23px outer diameter
const stackItemOuter = 23;
const stackOverlapRest = -6;
const stackOverlapHover = -3;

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
 * Overlapping 20px circular avatar stack matching concept v73 `.av-stack`:
 * - Ring color matches row ground (`canvas` when active, `surface` at rest).
 * - Spreads slightly from `-6px` to `-3px` when the parent row is hovered.
 * - A face at work moves, out of its ring and in front of the faces at rest.
 */
export function WinkfoldAvatarStack(props: {
  faces: readonly { seed: string; state?: LifecycleStateId }[];
  active?: boolean;
  hovered?: boolean;
  max?: number;
  avatarTestIDPrefix?: string;
}) {
  const c = colors();
  const items = () => props.faces.slice(0, props.max ?? 3);
  const stackReservedWidth = () => {
    const count = items().length;
    return count > 0
      ? count * stackItemOuter + (count - 1) * stackOverlapHover
      : 0;
  };

  return (
    <View
      style={{
        ...row,
        width: stackReservedWidth(),
        justifyContent: "flex-end",
        flexShrink: 0,
      }}
    >
      <Each of={items()} key={(face, index) => `${index}:${face.seed}`}>
        {(face, index) => (
          <View
            style={{
              marginLeft:
                index() === 0
                  ? 0
                  : props.hovered
                    ? stackOverlapHover
                    : stackOverlapRest,
              zIndex: (face().state ?? "idle") === "idle" ? 0 : 1,
              borderRadius: radius.pill,
              // design-value: 1.5px ring around overlapping avatars in concept v73 .av-stack
              borderWidth: 1.5,
              borderColor: props.active
                ? nextElevation(c()).card
                : nextElevation(c()).recessed,
              backgroundColor: nextElevation(c()).card,
              overflow:
                (face().state ?? "idle") === "idle" ? "hidden" : "visible",
            }}
          >
            <WinkfoldAvatar
              testID={
                props.avatarTestIDPrefix
                  ? `${props.avatarTestIDPrefix}-${index()}`
                  : undefined
              }
              seed={face().seed}
              state={face().state}
              size={stackAvatarSize}
              shape="circle"
            />
          </View>
        )}
      </Each>
    </View>
  );
}
