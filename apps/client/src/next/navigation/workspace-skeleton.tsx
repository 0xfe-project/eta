import type { ViewStyle } from "nsh";
import {
  cleanup,
  context,
  createMotion,
  effect,
  reduceMotion,
  View,
  windowSize,
} from "nsh";
import { desktopPanelOpen } from "../../app/desktop-panel";
import { paneWidth } from "../../app/pane-width";
import { uiText } from "../../i18n";
import { chatMaxWidth } from "../../shared/appearance-types";
import {
  NEXT_PHONE_WIDTH,
  NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH,
} from "../../shared/next-responsive";
import { nextOuterSidebarWidth } from "../../shared/next-sidebar-width";
import { colors, fill, grow, nextElevation, row } from "../../shared/theme";
import {
  avatar,
  border,
  control,
  icon,
  opacity,
  radius,
  space,
} from "../../shared/tokens";

const headerHeight = 44;
const collapsedRailWidth = 56;
const composerHeight = 84;
const lineHeight = 12;
const captionLineHeight = 8;
const titleBarWidth = 140;
const chipWidth = 96;
const sendBtnWidth = 64;
const messageBubbleHeight = 36;
const messageBubbleWidth = 220;
const messageLineA = 360;
const messageLineB = 260;
const shimmerWidth = 64;
const shimmerTravel = 384;
const SHIMMER_MS = 1200;

const navWidths = [72, 64, 56] as const;
const groupRows = [
  { title: 108, preview: 148 },
  { title: 88, preview: 132 },
  { title: 120, preview: 140 },
  { title: 96, preview: 112 },
] as const;
const rightTabs = [40, 40, 40, 40, 40] as const;

const SkeletonSweep = context<ViewStyle["transform"] | undefined>(undefined);

function SkeletonPill(props: {
  testID?: string;
  width: ViewStyle["width"];
  height: number;
  pill?: boolean;
  style?: ViewStyle;
}) {
  const c = colors();
  const sharedTransform = SkeletonSweep();

  return (
    <View
      testID={props.testID}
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
      <If when={sharedTransform !== undefined && !reduceMotion()}>
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: shimmerWidth,
            backgroundColor: c().surface,
            opacity: opacity.muted,
            transform: sharedTransform,
          }}
        />
      </If>
    </View>
  );
}

/**
 * Startup and connection-backdrop skeleton matching Next UI's borderless tonal
 * sidebar, main canvas with floating rounded composer, and right context drawer.
 */
export function NextWorkspaceSkeleton(props: { backdrop?: boolean }) {
  const c = colors();
  const el = () => nextElevation(c());
  const streamMax = chatMaxWidth("standard");
  const narrowLeft = () => windowSize().width < NEXT_PHONE_WIDTH;
  const showRightRail = () =>
    windowSize().width >= NEXT_RIGHT_RAIL_AUTO_COLLAPSE_WIDTH &&
    desktopPanelOpen();

  // Share a single compositor sweep across all skeleton bars and keep blurred
  // connection backdrops static to avoid full-viewport blur re-rasterization.
  const sweep = createMotion();
  effect(() => {
    if (props.backdrop || reduceMotion()) {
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

  return (
    <SkeletonSweep.Provider
      value={props.backdrop ? undefined : sweep.transform}
    >
      <View
        testID={props.backdrop ? undefined : "next-workspace-skeleton"}
        role={props.backdrop ? undefined : "progressbar"}
        accessibilityLabel={props.backdrop ? undefined : uiText("loadingEta")}
        accessibilityState={props.backdrop ? undefined : { busy: true }}
        style={{
          ...fill,
          flexDirection: "row",
          backgroundColor: c().canvas,
          filter: props.backdrop ? "blur(3px)" : undefined,
        }}
      >
        {/* Left borderless tonal sidebar */}
        <View
          style={{
            width: narrowLeft()
              ? collapsedRailWidth
              : nextOuterSidebarWidth(windowSize().width),
            height: "100%",
            flexShrink: 0,
            overflow: "hidden",
            backgroundColor: el().recessed,
            borderRightWidth: el().isDark ? border.hair : 0,
            borderColor: el().railBorder,
            padding: space[8],
            gap: space[8],
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              padding: space[4],
            }}
          >
            <SkeletonPill width={chipWidth} height={control.sm} />
            <SkeletonPill width={control.sm} height={control.sm} />
          </View>

          {/* Captain elevated card */}
          <View
            style={{
              ...row,
              gap: space[8],
              padding: space[8],
              borderRadius: radius.lg,
              ...el().cardStyle,
            }}
          >
            <SkeletonPill width={control.md} height={control.md} pill />
            <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
              <SkeletonPill width={chipWidth} height={lineHeight} />
              <SkeletonPill width={titleBarWidth} height={captionLineHeight} />
            </View>
          </View>

          {/* Utility nav */}
          <View style={{ gap: space[4], paddingVertical: space[4] }}>
            <Each of={navWidths}>
              {(width) => (
                <View
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[8],
                    gap: space[8],
                  }}
                >
                  <SkeletonPill width={icon.md} height={icon.md} pill />
                  <SkeletonPill width={width()} height={lineHeight} />
                </View>
              )}
            </Each>
          </View>

          {/* Group chats list */}
          <View style={{ ...grow, gap: space[4] }}>
            <View
              style={{ paddingHorizontal: space[8], paddingVertical: space[4] }}
            >
              <SkeletonPill width={sendBtnWidth} height={captionLineHeight} />
            </View>
            <Each of={groupRows}>
              {(item, idx) => (
                <View
                  style={{
                    padding: space[8],
                    borderRadius: radius.lg,
                    gap: space[4],
                    ...(idx() === 0 ? el().cardStyle : {}),
                  }}
                >
                  <SkeletonPill width={item().title} height={lineHeight} />
                  <SkeletonPill
                    width={item().preview}
                    height={captionLineHeight}
                  />
                </View>
              )}
            </Each>
          </View>

          {/* Footer Settings row */}
          <View
            style={{
              ...row,
              height: control.md,
              paddingHorizontal: space[8],
              gap: space[8],
            }}
          >
            <SkeletonPill width={icon.md} height={icon.md} pill />
            <SkeletonPill width={sendBtnWidth} height={lineHeight} />
          </View>
        </View>

        {/* Main chat canvas + floating composer */}
        <View
          testID={props.backdrop ? undefined : "next-workspace-skeleton-canvas"}
          style={{ ...grow, overflow: "hidden", backgroundColor: c().canvas }}
        >
          <View
            style={{
              ...row,
              height: headerHeight,
              paddingHorizontal: space[20],
              gap: space[12],
              flexShrink: 0,
            }}
          >
            <SkeletonPill
              testID={
                props.backdrop ? undefined : "next-workspace-skeleton-title"
              }
              width={titleBarWidth}
              height={lineHeight}
              style={{ flexShrink: 1, minWidth: 0 }}
            />
            <SkeletonPill
              testID={
                props.backdrop ? undefined : "next-workspace-skeleton-chip"
              }
              width={chipWidth}
              height={control.sm}
              style={{ flexShrink: 1, minWidth: 0 }}
            />
            <SkeletonPill
              testID={
                props.backdrop ? undefined : "next-workspace-skeleton-action"
              }
              width={sendBtnWidth}
              height={control.sm}
              style={{ flexShrink: 1, minWidth: 0 }}
            />
          </View>

          <View
            style={{
              ...grow,
              width: "100%",
              maxWidth: streamMax,
              alignSelf: "center",
              paddingHorizontal: space[20],
              paddingTop: space[24],
              gap: space[24],
            }}
          >
            <View style={{ gap: space[8] }}>
              <View style={{ ...row, gap: space[8] }}>
                <SkeletonPill width={avatar.md} height={avatar.md} pill />
                <SkeletonPill width={chipWidth} height={lineHeight} />
              </View>
              <SkeletonPill width={messageLineA} height={lineHeight} />
              <SkeletonPill width={messageLineB} height={lineHeight} />
            </View>

            <View style={{ alignItems: "flex-end" }}>
              <SkeletonPill
                width={messageBubbleWidth}
                height={messageBubbleHeight}
                style={{ borderRadius: radius.lg }}
              />
            </View>

            <View style={{ gap: space[8] }}>
              <View style={{ ...row, gap: space[8] }}>
                <SkeletonPill width={avatar.md} height={avatar.md} pill />
                <SkeletonPill width={chipWidth} height={lineHeight} />
              </View>
              <SkeletonPill width={messageLineA} height={lineHeight} />
              <SkeletonPill width={titleBarWidth} height={lineHeight} />
            </View>
          </View>

          <View
            style={{
              marginTop: "auto",
              marginBottom: space[16],
              paddingHorizontal: space[20],
              width: "100%",
              maxWidth: streamMax,
              alignSelf: "center",
            }}
          >
            <View
              style={{
                height: composerHeight,
                padding: space[12],
                borderRadius: radius.lg,
                justifyContent: "space-between",
                ...el().popoverStyle,
              }}
            >
              <SkeletonPill width={messageBubbleWidth} height={lineHeight} />
              <View style={{ ...row, justifyContent: "space-between" }}>
                <SkeletonPill width={control.sm} height={control.sm} />
                <SkeletonPill width={sendBtnWidth} height={control.sm} />
              </View>
            </View>
          </View>
        </View>

        {/* Right tonal context drawer */}
        <If when={showRightRail()}>
          <View
            style={{
              width: paneWidth("nextPanel"),
              flexShrink: 0,
              backgroundColor: el().recessed,
              borderLeftWidth: el().isDark ? border.hair : 0,
              borderColor: el().railBorder,
              paddingHorizontal: space[12],
              gap: space[12],
            }}
          >
            <View style={{ ...row, height: headerHeight, gap: space[8] }}>
              <Each of={rightTabs}>
                {(width) => (
                  <SkeletonPill width={width()} height={lineHeight} />
                )}
              </Each>
            </View>
            <View
              style={{
                ...el().surfaceStyle,
                borderRadius: radius.lg,
                padding: space[12],
                gap: space[8],
              }}
            >
              <SkeletonPill width={chipWidth} height={lineHeight} />
              <SkeletonPill width="100%" height={lineHeight} />
              <SkeletonPill width={titleBarWidth} height={lineHeight} />
            </View>
            <View
              style={{
                ...el().surfaceStyle,
                borderRadius: radius.lg,
                padding: space[12],
                gap: space[8],
              }}
            >
              <SkeletonPill width={chipWidth} height={lineHeight} />
              <SkeletonPill width="100%" height={lineHeight} />
            </View>
          </View>
        </If>

        <If when={props.backdrop}>
          <View style={{ ...fill, backgroundColor: el().scrim }} />
        </If>
      </View>
    </SkeletonSweep.Provider>
  );
}
