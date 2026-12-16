import type { FaceName, LifecycleStateId } from "../shared/etavatar";
import { NativeAvatar } from "etavatar";
import { reduceMotion, View } from "nsh";
import { decodeAvatarSeed } from "../shared/etavatar";

/**
 * `etavatar/src/flat.rs` draws `BODY_RADIUS = 120` inside `VIEWBOX_SIZE = 360`
 * (66.7% diameter for circles, ~76% diagonal for squircles). Scaling the inner
 * canvas by 1.24 brings circles to ~83% of the outer box while keeping the
 * widest silhouette diagonals (~94%) inside circular `overflow: "hidden"` clips.
 */
const CANVAS_SCALE = 1.24;

export interface EtavatarFaceProps {
  seed: string;
  size: number;
  frozen?: boolean;
  compact?: boolean;
  draggable?: boolean;
  followPointer?: boolean;
  handover?: boolean;
  state?: LifecycleStateId;
  face?: FaceName | "";
  clip?: boolean;
  borderRadius?: number;
  testID?: string;
}

/**
 * Shared native Rust `etavatar` renderer used across Colorful (Next) and
 * Minimalist (Legacy) UIs. Defaults to frozen static thumbnails (`frozen: true`,
 * `compact: true`) with `pointerEvents: "none"` so non-interactive avatars never
 * spawn 60fps loops or swallow presses on parent buttons/rows.
 */
export function EtavatarFace(props: EtavatarFaceProps) {
  const decoded = () => decodeAvatarSeed(props.seed);
  const isFrozen = () => (props.frozen ?? true) || reduceMotion();
  const interactive = () => Boolean(props.draggable || props.followPointer);
  const canvasSize = () => Math.round(props.size * CANVAS_SCALE);
  const offset = () => (props.size - canvasSize()) / 2;

  const renderNative = (frozen: boolean) => (
    <NativeAvatar
      mode="2d"
      preset={decoded().shape}
      color={decoded().color}
      state={props.state ?? "idle"}
      stateSeq={0}
      face={props.face ?? ""}
      gesture=""
      gestureSeq={0}
      size={canvasSize()}
      frozen={frozen}
      compact={props.compact ?? true}
      draggable={props.draggable ?? false}
      followPointer={props.followPointer ?? false}
      handover={props.handover ?? true}
    />
  );

  // `etavatar` enters `free_pose` when mounted with `frozen: true` and does not
  // clear it if `frozen` toggles `true -> false`, so branch to remount cleanly.
  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      style={{
        width: props.size,
        height: props.size,
        position: "relative",
        flexShrink: 0,
        ...(props.borderRadius !== undefined
          ? { borderRadius: props.borderRadius }
          : {}),
        ...(props.clip ? { overflow: "hidden" } : {}),
      }}
    >
      <View
        style={{
          position: "absolute",
          left: offset(),
          top: offset(),
          width: canvasSize(),
          height: canvasSize(),
          pointerEvents: interactive() ? "auto" : "none",
        }}
      >
        <If when={isFrozen()} else={renderNative(false)}>
          {renderNative(true)}
        </If>
      </View>
    </View>
  );
}
