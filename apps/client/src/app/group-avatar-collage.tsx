import type { JSX } from "nsh";
import type { LifecycleStateId } from "../shared/etavatar";
import { View } from "nsh";
import { colors } from "../shared/theme";
import { radius, space } from "../shared/tokens";
import { EtavatarFace } from "./etavatar-face";

export interface CollageFace {
  seed: string;
  state?: LifecycleStateId;
}

interface CollageSlot {
  left: number;
  top: number;
  size: number;
}

// design-value: threshold where collage switches from 1px to 2px inner tile padding
const spaciousTileThreshold = 36;
// design-value: diagonal 2-member face scale inside a fixed-square collage tile
const pairFaceRatio = 0.56;

/**
 * Computes fixed-square collage sub-avatar geometry for 0/1/2/3/4+ members:
 * - 0: empty (caller renders fallback icon)
 * - 1: centered full-slot avatar matching Captain visual weight
 * - 2: balanced diagonal pair inside the square
 * - 3: triangle (1 top centered, 2 bottom) inside the square
 * - 4+: 2x2 grid (first 4 members) inside the square
 */
export function computeCollageSlots(
  size: number,
  count: number,
): readonly CollageSlot[] {
  const clamped = Math.min(4, Math.max(0, count));
  if (clamped === 0) return [];
  if (clamped === 1) return [{ left: 0, top: 0, size }];

  const pad = size >= spaciousTileThreshold ? space[2] : space[1];

  if (clamped === 2) {
    const cell = Math.round(size * pairFaceRatio);
    const end = size - pad - cell;
    return [
      { left: pad, top: pad, size: cell },
      { left: end, top: end, size: cell },
    ];
  }

  const inner = size - pad * 2;
  const cell = Math.floor(inner / 2);
  const gap = inner - cell * 2;
  const far = pad + cell + gap;

  if (clamped === 3) {
    return [
      { left: Math.round((size - cell) / 2), top: pad, size: cell },
      { left: pad, top: far, size: cell },
      { left: far, top: far, size: cell },
    ];
  }

  return [
    { left: pad, top: pad, size: cell },
    { left: far, top: pad, size: cell },
    { left: pad, top: far, size: cell },
    { left: far, top: far, size: cell },
  ];
}

export interface GroupAvatarCollageProps {
  faces: readonly CollageFace[];
  /** Fixed square outer width & height in px (e.g. 40 on phone, 28 on desktop sidebar). */
  size: number;
  /** Border radius for the square backing tile (radius.lg for Colorful, radius.none for Minimalist). */
  tileRadius?: number;
  /** Optional custom backing color for 0-member and multi-member tiles. */
  tileBackground?: string;
  /** Fallback element rendered centered when `faces` is empty. */
  emptyFallback?: JSX.Element;
  /** Test ID on the outer fixed-square container. */
  testID?: string;
  /** Prefix for each rendered member face (`${prefix}-${index}`). */
  avatarTestIDPrefix?: string;
}

/**
 * Fixed-square 0/1/2/3/4+ group avatar collage slot.
 * Keeps every conversation row's avatar slot width identical so group titles and
 * previews align on a straight vertical left edge alongside the Captain card.
 */
export function GroupAvatarCollage(props: GroupAvatarCollageProps) {
  const c = colors();
  const visible = () => props.faces.slice(0, 4);
  const slots = () => computeCollageSlots(props.size, visible().length);
  const showTile = () => visible().length !== 1;
  const tileRadius = () => props.tileRadius ?? radius.lg;
  const tileBg = () =>
    props.tileBackground ??
    (visible().length === 0 ? c().selected : c().selectedSoft);

  return (
    <View
      testID={props.testID}
      accessibilityElementsHidden
      style={{
        width: props.size,
        height: props.size,
        position: "relative",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: showTile() ? tileRadius() : radius.none,
        backgroundColor: showTile() ? tileBg() : "transparent",
      }}
    >
      <If when={visible().length > 0} else={props.emptyFallback}>
        <Each of={visible()} key={(face, index) => `${index}:${face.seed}`}>
          {(face, index) => {
            const slot = () => slots()[index()]!;
            return (
              <View
                style={{
                  position: "absolute",
                  left: slot().left,
                  top: slot().top,
                  width: slot().size,
                  height: slot().size,
                  zIndex: (face().state ?? "idle") === "idle" ? 0 : 1,
                }}
              >
                <EtavatarFace
                  testID={
                    props.avatarTestIDPrefix
                      ? `${props.avatarTestIDPrefix}-${index()}`
                      : undefined
                  }
                  seed={face().seed}
                  size={slot().size}
                  state={face().state}
                  clip={visible().length > 1}
                  borderRadius={visible().length > 1 ? radius.pill : undefined}
                />
              </View>
            );
          }}
        </Each>
      </If>
    </View>
  );
}
