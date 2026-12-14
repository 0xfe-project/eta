import type { LifecycleStateId } from "../../shared/etavatar";
import { View } from "nsh";
import { EtavatarFace } from "../../app/etavatar-face";
import { Host } from "../../services/host";
import {
  resolveAgentAvatarSeed,
  resolveCaptainAvatarSeed,
} from "../../shared/etavatar";
import { colors, nextElevation, row } from "../../shared/theme";
import { avatar, radius } from "../../shared/tokens";

// design-value: concept v73 .wf-av-lg is 26px, .av-stack img is 18px with -6px/-3px overlap
const avatarLargeSize = 26;
const stackAvatarSize = 18;
// design-value: 18px avatar + 2 * 1.5px ring = 21px outer diameter
const stackItemOuter = 21;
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
      frozen={props.frozen ?? true}
      compact={props.compact}
      state={props.state}
      clip={props.shape === "circle"}
      borderRadius={props.shape === "circle" ? radius.pill : undefined}
    />
  );
}

/** Captain's 26px etavatar (.wf-av-lg). */
export function CaptainBloomAvatar(props: { size?: number }) {
  const host = Host();
  return (
    <WinkfoldAvatar
      seed={resolveCaptainAvatarSeed(host)}
      size={props.size ?? avatarLargeSize}
      shape="rounded"
    />
  );
}

/**
 * Overlapping 18px circular avatar stack matching concept v73 `.av-stack`:
 * - Ring color matches row ground (`canvas` when active, `surface` at rest).
 * - Spreads slightly from `-6px` to `-3px` when the parent row is hovered.
 */
export function WinkfoldAvatarStack(props: {
  seeds: readonly string[];
  active?: boolean;
  hovered?: boolean;
  max?: number;
}) {
  const c = colors();
  const items = () => props.seeds.slice(0, props.max ?? 3);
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
      <Each of={items()}>
        {(seed, index) => (
          <View
            style={{
              marginLeft:
                index() === 0
                  ? 0
                  : props.hovered
                    ? stackOverlapHover
                    : stackOverlapRest,
              borderRadius: radius.pill,
              // design-value: 1.5px ring around overlapping avatars in concept v73 .av-stack
              borderWidth: 1.5,
              borderColor: props.active
                ? nextElevation(c()).card
                : nextElevation(c()).recessed,
              backgroundColor: nextElevation(c()).card,
              overflow: "hidden",
            }}
          >
            <WinkfoldAvatar
              seed={seed()}
              size={stackAvatarSize}
              shape="circle"
            />
          </View>
        )}
      </Each>
    </View>
  );
}
