import type { RunBlock } from "@eta/client-contracts";
import type { JSX, MotionSpec, ScrollRef, ViewProps } from "nsh";
import type { light } from "../../../shared/theme";
import { cleanup, context, createMotion, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { ProcessDetails } from "../../../services/process-detail";
import { motion } from "../../../shared/motion";
import {
  formatProcessTally,
  toolTally,
  toolTitle,
} from "../../../shared/process-helpers";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { icon, layer, radius, space } from "../../../shared/tokens";
import { KubaiIcon, NextMarkdown, NextScroll, NextText } from "../../ui";

/** A step's row height in a reply's process. */
const stepRowHeight = 32;

/** Scroll threshold (px) from the bottom within which the process window stays auto-pinned. */
const pinThreshold = 16;

/** Most tool kinds named in a tally line before the rest becomes "+N more". */
const tallyKinds = 3;

/** Wide enough for any tally line, so an unseen candidate lays out at its own width. */
const unboundedWidth = 10000; // design-value: measuring width, never drawn

const spinTurn: MotionSpec = {
  keyframes: { rotate: [0, 360] },
  duration: motion.spin,
  easing: "linear",
};

/** Compact Kubai spinner for live process steps, headers, and action buttons. */
export function NextSpinner(props: {
  size?: number;
  tone?: keyof typeof light;
  testID?: string;
}) {
  const spin = createMotion();
  void spin.play({ ...spinTurn, iterations: "infinite" });
  cleanup(() => spin.stop());
  return (
    <View testID={props.testID} style={spin.style} accessibilityElementsHidden>
      <KubaiIcon name="loader" size={props.size ?? icon.sm} tone={props.tone} />
    </View>
  );
}

/** The process window's scroll, for a step folded while it holds the window's top. */
const ProcessScroll = context<{ reveal: (top: number) => void } | undefined>(
  undefined,
);

function stepRow() {
  const window = ProcessScroll();
  let top = 0;
  return {
    onLayout: (event: Parameters<NonNullable<ViewProps["onLayout"]>>[0]) => {
      top = event.bounds.origin.y;
    },
    reveal: () => window?.reveal(top),
  };
}

/**
 * A single process step row inside the live process window:
 * - `tool`: title + detail, running/completed/failed status, expandable output
 * - `thinking`: collapsible thought block (starts folded in standard, open in detailed)
 * - `text`: intermediate note (starts open, rendered with streaming `NextMarkdown`)
 * - `steer`: centered faint marker for an inserted message
 */
export function NextProcessStep(props: { value: RunBlock }) {
  const c = colors();
  const rowBox = stepRow();
  const tool = () => (props.value.type === "tool" ? props.value : undefined);
  const opened = signal<string | undefined>(undefined);
  const expanded = () => opened() === props.value.id;
  const toggle = () => {
    if (expanded()) rowBox.reveal();
    opened.set(expanded() ? undefined : props.value.id);
  };
  const title = () => {
    const step = tool();
    if (!step) return "";
    const { name, detail } = toolTitle(step);
    return name + (detail ? ` · ${detail}` : "");
  };

  return (
    <If
      when={tool()}
      else={
        <If
          when={props.value.type === "steer"}
          else={
            <TextStep
              id={props.value.id}
              kind={props.value.type === "thinking" ? "thinking" : "note"}
              text={
                props.value.type === "thinking" || props.value.type === "text"
                  ? props.value.text
                  : ""
              }
            />
          }
        >
          <View
            style={{
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              alignItems: "center",
            }}
          >
            <NextText variant="caption" tone="faint">
              {uiText("insertReceived")}
            </NextText>
          </View>
        </If>
      }
    >
      {(step) => (
        <View onLayout={rowBox.onLayout}>
          <View
            role={step().output ? "button" : undefined}
            accessibilityLabel={step().output ? title() : undefined}
            accessibilityState={
              step().output ? { expanded: expanded() } : undefined
            }
            onPress={step().output ? toggle : undefined}
            hoverStyle={
              step().output ? { backgroundColor: c().selected } : undefined
            }
            focusVisibleStyle={step().output ? focusRing(c()) : undefined}
            style={{
              ...row,
              minHeight: stepRowHeight,
              paddingHorizontal: space[12],
              gap: space[8],
              cursor: step().output ? "pointer" : "default",
              ...(expanded() && step().output
                ? {
                    position: "sticky",
                    top: 0,
                    zIndex: layer.sticky,
                    backgroundColor: nextElevation(c()).recessed,
                  }
                : {}),
            }}
          >
            <NextText variant="small" lines={1} style={{ flex: 1 }}>
              {title()}
            </NextText>
            <If
              when={step().status === "running"}
              else={
                <If
                  when={step().status === "completed"}
                  else={
                    <View
                      testID="next-step-failed"
                      accessibilityLabel={uiText("failed")}
                    >
                      <KubaiIcon name="warning" sm />
                    </View>
                  }
                >
                  <View
                    testID="next-step-check"
                    accessibilityLabel={uiText("done")}
                  >
                    <KubaiIcon name="check" sm />
                  </View>
                </If>
              }
            >
              <View
                testID="next-step-spinner"
                accessibilityLabel={uiText("inProgress")}
              >
                <NextSpinner />
              </View>
            </If>
          </View>
          <If when={expanded() && step().output}>
            <View
              style={{
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                backgroundColor: c().selected,
                borderRadius: radius.sm,
                marginHorizontal: space[8],
                marginBottom: space[4],
              }}
            >
              <NextText variant="caption" tone="mutedInk" mono>
                {step().output ?? ""}
              </NextText>
            </View>
          </If>
        </View>
      )}
    </If>
  );
}

function TextStep(props: {
  id: string;
  kind: "thinking" | "note";
  text: string;
}) {
  const c = colors();
  const rowBox = stepRow();
  const processDetail = ProcessDetails();
  const opensAtFirst = () =>
    props.kind === "note" || processDetail.detail() === "detailed";
  const chosen = signal<{ id: string; open: boolean } | undefined>(undefined);
  const open = () => {
    const choice = chosen();
    return choice?.id === props.id ? choice.open : opensAtFirst();
  };
  const label = () =>
    uiText(props.kind === "thinking" ? "runThinking" : "processNote");

  return (
    <View onLayout={rowBox.onLayout}>
      <View
        role="button"
        accessibilityLabel={label()}
        accessibilityState={{ expanded: open() }}
        onPress={() => {
          if (open() && props.kind === "thinking") rowBox.reveal();
          chosen.set({ id: props.id, open: !open() });
        }}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[4],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          cursor: "pointer",
          ...(open() && props.kind === "thinking"
            ? {
                position: "sticky",
                top: 0,
                zIndex: layer.sticky,
                backgroundColor: nextElevation(c()).recessed,
              }
            : {}),
        }}
      >
        <KubaiIcon name={open() ? "down" : "right"} sm />
        <NextText variant="caption" tone="faint">
          {label()}
        </NextText>
      </View>
      <If when={open()}>
        <View
          style={{
            paddingHorizontal: space[12],
            paddingBottom: space[8],
            ...(props.kind === "thinking" ? { paddingTop: space[4] } : {}),
          }}
        >
          <If
            when={props.kind === "note"}
            else={
              <NextText variant="small" tone="mutedInk">
                {props.text}
              </NextText>
            }
          >
            <NextMarkdown
              variant="small"
              streaming
              text={{ text: props.text }}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

/**
 * Step count followed by the reply's tool calls by kind on one line:
 * fits as many kinds as room allows, down to count alone.
 */
export function NextProcessTally(props: {
  count: string;
  steps: readonly RunBlock[];
  line: (text: string) => JSX.Element;
  align?: "flex-start" | "flex-end";
}) {
  const tally = () => toolTally(props.steps);
  const text = (kinds: number) =>
    formatProcessTally(
      props.count,
      tally(),
      kinds,
      (kind) => uiText("processToolCount", kind),
      (count) => uiText("processToolMore", { count }),
    );
  const choices = () =>
    Array.from(
      { length: Math.min(tallyKinds, tally().length) },
      (_, index) => index + 1,
    );
  const room = signal(0);
  const widths = signal<Record<number, number>>({});
  const kinds = () =>
    choices()
      .filter((k) => (widths()[k] ?? Infinity) <= room())
      .at(-1) ?? 0;

  return (
    <View
      style={{ flex: 1, minWidth: 0, alignItems: props.align }}
      onLayout={(event) => room.set(event.bounds.size.width)}
    >
      {props.line(text(kinds()))}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          position: "absolute",
          width: 0,
          height: 0,
          overflow: "hidden",
        }}
      >
        <View style={{ width: unboundedWidth, alignItems: "flex-start" }}>
          <Each of={choices()} key={(k) => String(k)}>
            {(k) => (
              <View
                onLayout={(event) =>
                  widths.update((known) => ({
                    ...known,
                    [k()]: event.bounds.size.width,
                  }))
                }
              >
                {props.line(text(k()))}
              </View>
            )}
          </Each>
        </View>
      </View>
    </View>
  );
}

/**
 * Fixed-height scrollable window for a reply's live steps:
 * auto-pins to the bottom as new steps arrive unless the user scrolls up,
 * and re-pins once scrolled back to the bottom.
 */
export function NextProcessWindow(props: {
  height: number;
  children: JSX.Element;
}) {
  let scroll: ScrollRef | undefined;
  let pinned = true;
  let offset = 0;

  return (
    <NextScroll
      ref={(node) => {
        scroll = node ?? undefined;
      }}
      style={{ height: props.height, flexShrink: 0 }}
      scrollEventThrottle={16}
      onScroll={(event) => {
        offset = event.offset.y;
        pinned =
          event.contentSize.height - event.offset.y - event.size.height <
          pinThreshold;
      }}
    >
      <View
        onLayout={(event) => {
          if (pinned)
            scroll?.scrollTo({ y: event.bounds.size.height, animated: false });
        }}
      >
        <ProcessScroll.Provider
          value={{
            reveal: (top) => {
              if (offset <= top) return;
              pinned = false;
              scroll?.scrollTo({ y: top, animated: false });
            },
          }}
        >
          {props.children}
        </ProcessScroll.Provider>
      </View>
    </NextScroll>
  );
}
