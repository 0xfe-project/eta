import type { JSX, ViewStyle } from "nsh";
import { cleanup, createMotion, effect, reduceMotion, View } from "nsh";
import { shownWhile } from "../../shared/pending";
import { colors, nextElevation, row } from "../../shared/theme";
import {
  avatar,
  border,
  icon,
  opacity,
  radius,
  space,
} from "../../shared/tokens";

const barHeight = { line: 12, title: 20, row: 36, reply: 36 } as const;
const barWidth = {
  trailing: 40,
  title: 184,
  meta: 92,
  name: 96,
  message: 220,
  reply: 152,
} as const;

const shimmerWidth = 64;
const shimmerTravel = 384;
const SHIMMER_MS = 1200;
const MIN_SHIMMER_WIDTH = 24; // design-value: skip shimmer sweep on tiny <=24px icon/avatar squares

type ShimmerMotion = ReturnType<typeof createMotion>;

function useSharedShimmer(): ShimmerMotion {
  const sweep = createMotion();
  effect(() => {
    if (reduceMotion()) {
      sweep.stop();
      sweep.reset();
      return;
    }
    void sweep.play({
      keyframes: { translateX: [-shimmerWidth, shimmerTravel] },
      duration: SHIMMER_MS,
      easing: "easeInOut",
      iterations: "infinite",
    });
  });
  cleanup(() => sweep.stop());
  return sweep;
}

/**
 * Delays skeleton rendering by `motion.reveal` (300 ms) so fast loads never flash a placeholder,
 * and hosts a single shared shimmer `createMotion()` driver for all bars inside.
 */
function NextRevealed(props: {
  children: (sweep: ShimmerMotion) => JSX.Element;
}) {
  const shown = shownWhile(() => true);
  return (
    <If when={shown()}>
      {(() => {
        const sweep = useSharedShimmer();
        return props.children(sweep);
      })()}
    </If>
  );
}

/**
 * Tonal skeleton bar using Next UI surface tokens driven by a shared 1.2s shimmer sweep
 * (static when `reduceMotion()` is enabled or for tiny `<= 24px` bars).
 */
function NextSkeletonBar(props: {
  width: ViewStyle["width"];
  height: number;
  sweep: ShimmerMotion;
  pill?: boolean;
  style?: ViewStyle;
}) {
  const c = colors();
  const animate = () =>
    !reduceMotion() &&
    !(typeof props.width === "number" && props.width <= MIN_SHIMMER_WIDTH);

  return (
    <View
      style={{
        width: props.width,
        maxWidth: "100%",
        height: props.height,
        flexShrink: 0,
        overflow: "hidden",
        borderRadius: props.pill ? radius.pill : radius.md,
        backgroundColor: c().selected,
        ...props.style,
      }}
    >
      <If when={animate()}>
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: shimmerWidth,
            backgroundColor: c().surface,
            opacity: opacity.muted,
            transform: props.sweep.transform,
          }}
        />
      </If>
    </View>
  );
}

/** Loading · list: tonal rows of an icon/avatar placeholder, title bar, and trailing bar. */
export function NextListSkeleton(props: {
  label: string;
  rows?: number;
  compact?: boolean;
  style?: ViewStyle;
}) {
  const widths = [208, 140, 176, 244, 104, 160];
  const count = () => props.rows ?? 5;
  const items = () =>
    Array.from({ length: count() }, (_, i) => widths[i % widths.length]!);

  return (
    <NextRevealed>
      {(sweep) => (
        <View
          role="progressbar"
          accessibilityLabel={props.label}
          accessibilityState={{ busy: true }}
          style={{ paddingVertical: space[8], gap: space[4], ...props.style }}
        >
          <Each of={items()}>
            {(width) => (
              <View
                style={{
                  ...row,
                  height: props.compact ? space[32] : barHeight.row,
                  flexShrink: 0,
                  paddingHorizontal: space[8],
                  gap: space[12],
                }}
              >
                <NextSkeletonBar
                  width={icon.md}
                  height={icon.md}
                  sweep={sweep}
                  pill
                />
                <NextSkeletonBar
                  width={props.compact ? Math.min(width(), 140) : width()}
                  height={barHeight.line}
                  sweep={sweep}
                />
                <If when={!props.compact}>
                  <View style={{ marginLeft: "auto" }}>
                    <NextSkeletonBar
                      width={barWidth.trailing}
                      height={barHeight.line}
                      sweep={sweep}
                    />
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      )}
    </NextRevealed>
  );
}

function MessageBars(props: { width: number; sweep: ShimmerMotion }) {
  return (
    <View style={{ gap: space[8] }}>
      <View style={{ ...row, gap: space[8] }}>
        <NextSkeletonBar
          width={avatar.sm}
          height={avatar.sm}
          sweep={props.sweep}
          pill
        />
        <NextSkeletonBar
          width={barWidth.name}
          height={barHeight.line}
          sweep={props.sweep}
        />
      </View>
      <NextSkeletonBar
        width="100%"
        height={barHeight.line}
        sweep={props.sweep}
      />
      <NextSkeletonBar
        width={props.width}
        height={barHeight.line}
        sweep={props.sweep}
      />
    </View>
  );
}

/** Loading · messages: two agent messages around a user reply bubble. */
export function NextMessagesSkeleton(props: {
  label: string;
  style?: ViewStyle;
}) {
  return (
    <NextRevealed>
      {(sweep) => (
        <View
          role="progressbar"
          accessibilityLabel={props.label}
          accessibilityState={{ busy: true }}
          style={{ padding: space[16], gap: space[20], ...props.style }}
        >
          <MessageBars width={barWidth.message} sweep={sweep} />
          <View style={{ alignItems: "flex-end" }}>
            <NextSkeletonBar
              width={barWidth.reply}
              height={barHeight.reply}
              sweep={sweep}
            />
          </View>
          <MessageBars width={barWidth.reply} sweep={sweep} />
        </View>
      )}
    </NextRevealed>
  );
}

/** Loading · inline quote / source context: compact tonal bars inside a left-bordered quote slot. */
export function NextQuoteSkeleton(props: {
  label: string;
  testID?: string;
  style?: ViewStyle;
}) {
  const c = colors();
  return (
    <NextRevealed>
      {(sweep) => (
        <View
          testID={props.testID}
          role="progressbar"
          accessibilityLabel={props.label}
          accessibilityState={{ busy: true }}
          style={{
            gap: space[8],
            paddingLeft: space[12],
            borderLeftWidth: border.thick,
            borderColor: c().border,
            ...props.style,
          }}
        >
          <NextSkeletonBar
            width={barWidth.meta}
            height={barHeight.line}
            sweep={sweep}
          />
          <NextSkeletonBar
            width={barWidth.message}
            height={barHeight.line}
            sweep={sweep}
          />
          <NextSkeletonBar
            width={barWidth.reply}
            height={barHeight.line}
            sweep={sweep}
          />
        </View>
      )}
    </NextRevealed>
  );
}

/** Loading · detail: title bar, meta bar, and body lines. */
export function NextDetailSkeleton(props: {
  label: string;
  style?: ViewStyle;
}) {
  return (
    <NextRevealed>
      {(sweep) => (
        <View
          role="progressbar"
          accessibilityLabel={props.label}
          accessibilityState={{ busy: true }}
          style={{ padding: space[16], gap: space[12], ...props.style }}
        >
          <NextSkeletonBar
            width={barWidth.title}
            height={barHeight.title}
            sweep={sweep}
          />
          <NextSkeletonBar
            width={barWidth.meta}
            height={barHeight.line}
            sweep={sweep}
          />
          <View style={{ gap: space[8], paddingTop: space[12] }}>
            <Each of={[212, 364, 184, 364, 120]}>
              {(width) => (
                <NextSkeletonBar
                  width={width()}
                  height={barHeight.line}
                  sweep={sweep}
                />
              )}
            </Each>
          </View>
        </View>
      )}
    </NextRevealed>
  );
}

/** Loading · cards: tonal surface cards for grids, usage panels, plugins, and settings sections. */
export function NextCardSkeleton(props: {
  label: string;
  count?: number;
  style?: ViewStyle;
}) {
  const c = colors();
  const cards = () =>
    Array.from({ length: props.count ?? 3 }, (_, index) => index);

  return (
    <NextRevealed>
      {(sweep) => (
        <View
          role="progressbar"
          accessibilityLabel={props.label}
          accessibilityState={{ busy: true }}
          style={{ gap: space[12], ...props.style }}
        >
          <Each of={cards()}>
            {() => (
              <View
                style={{
                  ...nextElevation(c()).surfaceStyle,
                  borderRadius: radius.lg,
                  padding: space[12],
                  gap: space[8],
                }}
              >
                <View style={{ ...row, gap: space[8] }}>
                  <NextSkeletonBar
                    width={avatar.md}
                    height={avatar.md}
                    sweep={sweep}
                    pill
                  />
                  <NextSkeletonBar
                    width={barWidth.title}
                    height={barHeight.line}
                    sweep={sweep}
                  />
                </View>
                <NextSkeletonBar
                  width="100%"
                  height={barHeight.line}
                  sweep={sweep}
                />
                <NextSkeletonBar
                  width={barWidth.message}
                  height={barHeight.line}
                  sweep={sweep}
                />
              </View>
            )}
          </Each>
        </View>
      )}
    </NextRevealed>
  );
}
