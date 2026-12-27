import type { LifecycleStateId } from "../shared/etavatar";
import { NativeAvatar } from "etavatar";
import { cleanup, effect, reduceMotion, signal, untracked, View } from "nsh";
import { decodeAvatarSeed } from "../shared/etavatar";

/**
 * `etavatar/src/flat.rs` draws `BODY_RADIUS = 120` inside `VIEWBOX_SIZE = 360`
 * (66.7% diameter for circles, ~76% diagonal for squircles). Scaling the inner
 * canvas by 1.24 brings circles to ~83% of the outer box while keeping the
 * widest silhouette diagonals (~94%) inside circular `overflow: "hidden"` clips.
 */
const CANVAS_SCALE = 1.24;

/** How long a face stays live after its state ends, to flow back to rest before it holds still. */
const settleMs = 600;

export interface EtavatarFaceProps {
  seed: string;
  size: number;
  frozen?: boolean;
  compact?: boolean;
  draggable?: boolean;
  followPointer?: boolean;
  handover?: boolean;
  state?: LifecycleStateId;
  clip?: boolean;
  borderRadius?: number;
  testID?: string;
}

/**
 * Shared native Rust `etavatar` renderer used across Colorful (Next) and
 * Minimalist (Legacy) UIs. A face at rest is a still thumbnail and only a face whose `state` is
 * not `idle` moves, so a list runs a frame loop for the agents at work and no other; `frozen`
 * says otherwise. `pointerEvents: "none"` keeps non-interactive avatars from swallowing presses
 * on parent buttons/rows.
 *
 * A face acting out a state reaches past its box, moving or held still, so `clip` holds only at rest.
 */
export function EtavatarFace(props: EtavatarFaceProps) {
  const decoded = () => decodeAvatarSeed(props.seed);
  const atRest = () => (props.state ?? "idle") === "idle";
  /** False from the moment a state starts until its face has flowed back to rest. */
  const settled = signal(true);
  effect(() => {
    const rest = atRest();
    if (rest === untracked(settled)) return;
    const timer = setTimeout(() => settled.set(rest), rest ? settleMs : 0);
    cleanup(() => clearTimeout(timer));
  });
  const isFrozen = () =>
    (props.frozen ?? (atRest() && settled())) || reduceMotion();
  const interactive = () => Boolean(props.draggable || props.followPointer);
  const canvasSize = () => Math.round(props.size * CANVAS_SCALE);
  const offset = () => (props.size - canvasSize()) / 2;

  const renderNative = (frozen: boolean) => (
    <NativeAvatar
      mode={decoded().mode}
      preset={decoded().preset}
      color={decoded().color}
      state={props.state ?? "idle"}
      stateSeq={0}
      progress={0}
      face=""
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
        ...(props.clip && atRest() && isFrozen() ? { overflow: "hidden" } : {}),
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
