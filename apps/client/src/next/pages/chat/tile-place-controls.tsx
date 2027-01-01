import type { ScrollRef } from "nsh";
import {
  cleanup,
  createMotion,
  effect,
  PanResponder,
  reduceMotion,
  signal,
  untracked,
  View,
} from "nsh";
import { useText } from "../../../i18n";
import { motion } from "../../../shared/motion";
import { colors, focusRing, nextElevation } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { NextScroll, NextText } from "../../ui";

/** What a column's menu needs to move it along the strip. */
export interface TilePlace {
  /** The strip's columns in order, and which of them is this column. */
  columns: () => { ids: readonly string[]; index: number };
  /** Moves the column to `index` in the strip, gliding the way a dragged one lands. */
  move: (index: number) => void;
  /** A move made from the control itself: the column lifts, lands where it is drawn, and for good on end. */
  drag: {
    start: () => void;
    at: (index: number) => void;
    end: (cancelled?: boolean) => void;
  };
}

/** The bridge's handle (this column's node), its other nodes, and its deck. */
const handleSize = 16;
const nodeSize = 6;
const deckThickness = border.thick;
/** How far the handle moves sideways before its press is a drag of the column, or the deck's before it is a scroll. */
const pieceSlack = space[4];
/** The least room a node gets. Past that the deck is longer than the menu and scrolls within it. */
const nodeRoom = space[24];
/** How much of the deck fades at an end with more beyond it, and the room the handle keeps from such an edge. */
const edgeFade = space[16];

/**
 * The column menu's bridge, under a line naming it and saying where the column is (`2 / 6`): a
 * deck across the menu, with a node a column along it and this column's node as the handle. It takes the place of four rows (to the front, left, right, to
 * the end) with one control that goes any distance. A node pressed, the column goes there; the
 * handle dragged, it carries the column along the deck as it goes and lands where it is let go;
 * the keyboard steps as a slider's. The nodes sit closer the more columns there are, to
 * `nodeRoom` apart; past that the deck outgrows the menu and scrolls within its width.
 */
export function TilePlaceControl(props: { place: TilePlace }) {
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();
  const columns = () => props.place.columns();
  const index = () => columns().index;
  const count = () => columns().ids.length;
  /** The control as laid out: the deck shows in it. */
  const box = signal(0);
  /** How far the deck is scrolled into it. */
  const scrolled = signal(0);
  /** The deck: as wide as the control, or longer once the nodes would sit closer than `nodeRoom`. */
  const deck = () => Math.max(box(), handleSize + (count() - 1) * nodeRoom);
  const scrollable = () => deck() > box();
  /** How far one node is from the next: the deck less the handle's ends, shared out. */
  const spacing = () => {
    const n = count();
    return n > 1 ? (deck() - handleSize) / (n - 1) : 0;
  };
  let deckScroll: ScrollRef | undefined;
  /** Brings node `at` into the control, a fade's width in from an edge with more deck beyond it. */
  const reveal = (at: number, animated: boolean) => {
    const left = at * spacing();
    const view = untracked(scrolled);
    const width = untracked(box);
    const inset = scrollable() ? edgeFade : 0;
    let to = view;
    if (left < view + inset) to = left - inset;
    else if (left + handleSize > view + width - inset)
      to = left + handleSize + inset - width;
    to = Math.max(0, Math.min(deck() - width, to));
    if (to !== view) deckScroll?.scrollTo({ x: to, animated });
  };

  const dragging = signal(false);
  /** The handle's slide from its node (`spacing` past the deck's start per column): carried by a drag, gliding back to rest. */
  const handle = createMotion();
  cleanup(() => handle.stop());
  // Over its node wherever the column is, in view: a move landed, it is drawn there.
  let laidOut = false;
  effect(() => {
    index();
    spacing();
    if (untracked(dragging)) return;
    handle.stop();
    handle.translateX.set(0);
    if (laidOut) reveal(index(), true);
  });

  /** The handle carried `dx` from its node with the pointer: the column lands past the middle of each node it crosses. */
  let started = false;
  let landing = 0;
  const carried = (dx: number) => {
    const from = index();
    const step = spacing();
    if (step <= 0) return;
    landing = Math.max(0, Math.min(count() - 1, from + Math.round(dx / step)));
    handle.translateX.set(
      Math.max(-from * step, Math.min((count() - 1 - from) * step, dx)),
    );
    // Not off its node yet: nothing lifts.
    if (!started && landing === from) return;
    if (!started) {
      started = true;
      dragging.set(true);
      props.place.drag.start();
    }
    props.place.drag.at(landing);
    // Carried to a node past an edge: the deck goes after it.
    reveal(landing, false);
  };
  /** The handle comes to rest over `at`: the node the column lands on (its own, when it goes back). */
  const rest = (at: number) => {
    handle.stop();
    const to = (at - index()) * spacing();
    if (reduceMotion()) handle.translateX.set(to);
    else
      void handle.play({
        keyframes: { translateX: [to] },
        duration: motion.switchSlide,
        easing: motion.open,
      });
  };
  const handleResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => count() > 1,
    onPanResponderGrant: () => {
      started = false;
    },
    onPanResponderMove: (_, gesture) => carried(gesture.dx),
    onPanResponderRelease: () => {
      if (!started) return;
      dragging.set(false);
      props.place.drag.end();
      rest(landing);
    },
    onPanResponderTerminate: () => {
      if (!started) return;
      dragging.set(false);
      props.place.drag.end(true);
      rest(index());
    },
  });
  /** The deck dragged sideways scrolls (a node's press that moves is not a press). */
  let scrollFrom = 0;
  const deckResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => scrollable(),
    onPanResponderGrant: () => {
      scrollFrom = untracked(scrolled);
    },
    onPanResponderMove: (_, gesture) =>
      deckScroll?.scrollTo({
        x: Math.max(0, Math.min(deck() - box(), scrollFrom - gesture.dx)),
        animated: false,
      }),
  });

  /** The keyboard, as a slider's: the arrows step, Home and End go to the ends. */
  const step = (to: number) =>
    props.place.move(Math.max(0, Math.min(count() - 1, to)));
  const centred = (size: number) => (control.md - size) / 2;
  /** The end of a deck with more beyond it fades into the menu. */
  const fade = (side: "left" | "right") => ({
    position: "absolute" as const,
    [side]: 0,
    top: 0,
    bottom: 0,
    width: edgeFade,
    pointerEvents: "none" as const,
    backgroundImage: `linear-gradient(to ${side}, ${String(el().popoverStyle.backgroundColor)}, transparent)`,
  });
  const beyond = () => deck() - box() - scrolled() > 0.5;
  const before = () => scrolled() > 0.5;
  return (
    <View
      testID="next-chat-tile-place-group"
      style={{
        paddingHorizontal: space[8],
        paddingTop: space[4],
        paddingBottom: space[2],
      }}
    >
      <View
        testID="next-chat-tile-place-label"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space[2],
          paddingBottom: space[2],
        }}
      >
        <NextText
          variant="caption"
          tone="faint"
          weight={weight.medium}
          mono
          tracking="caps"
          style={{ textTransform: "uppercase" }}
        >
          {text("tilePositionLabel")}
        </NextText>
        <NextText variant="caption" tone="muted" mono tabular>
          {`${index() + 1} / ${count()}`}
        </NextText>
      </View>
      <View
        testID="next-chat-tile-place"
        role="adjustable"
        focusable
        accessibilityLabel={text("tilePosition")}
        accessibilityValue={{ min: 1, max: count(), now: index() + 1 }}
        onWheel={(e) => {
          // A wheel turned up or down scrolls the deck (a trackpad's sideways turn the scroll
          // view takes itself); how far, as far as it turned.
          const by = e.delta.y;
          if (by === 0 || !scrollable()) return;
          deckScroll?.scrollTo({
            x: Math.max(0, Math.min(deck() - box(), untracked(scrolled) + by)),
            animated: false,
          });
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") step(index() - 1);
          else if (e.key === "ArrowRight") step(index() + 1);
          else if (e.key === "Home") step(0);
          else if (e.key === "End") step(count() - 1);
        }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{ height: control.md, borderRadius: radius.sm }}
      >
        <NextScroll
          ref={(node) => {
            deckScroll = node ?? undefined;
          }}
          horizontal
          scrollbar={false}
          bounces={false}
          {...deckResponder.panHandlers}
          panActivation={{
            activeOffsetX: pieceSlack,
            failOffsetY: space[12],
          }}
          onLayout={({ bounds }) => {
            box.set(bounds.size.width);
            if (!laidOut) {
              laidOut = true;
              setTimeout(() => reveal(untracked(index), false), 0);
            }
          }}
          onScroll={(event) => scrolled.set(event.offset.x)}
          style={{ height: control.md, borderRadius: radius.sm }}
          contentStyle={{ height: control.md, width: deck() }}
        >
          {/* The deck, from the first node to the last. */}
          <View
            style={{
              position: "absolute",
              left: handleSize / 2,
              right: handleSize / 2,
              top: centred(deckThickness),
              height: deckThickness,
              borderRadius: radius.pill,
              backgroundColor: c().strong,
            }}
          />
          {/* A node a column, pressed on its stretch of the deck. */}
          <Each of={columns().ids} key="index">
            {(_, at) => {
              const edge = () => at() === 0 || at() === count() - 1;
              return (
                <View
                  testID={`next-chat-tile-place-node-${at() + 1}`}
                  accessibilityElementsHidden
                  onPress={() => {
                    if (at() !== index()) props.place.move(at());
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
                  activeStyle={{ opacity: opacity.hover }}
                  style={{
                    position: "absolute",
                    top: 0,
                    height: control.md,
                    left:
                      at() === 0
                        ? 0
                        : handleSize / 2 + at() * spacing() - spacing() / 2,
                    width: edge() ? spacing() / 2 + handleSize / 2 : spacing(),
                    // An end's stretch is a half one: its node sits at the deck's end, under
                    // where the handle rests, not in the middle of the stretch.
                    alignItems:
                      at() === 0
                        ? "flex-start"
                        : at() === count() - 1
                          ? "flex-end"
                          : "center",
                    paddingHorizontal: edge() ? (handleSize - nodeSize) / 2 : 0,
                    justifyContent: "center",
                    borderRadius: radius.sm,
                    cursor: "pointer",
                  }}
                >
                  <View
                    testID={`next-chat-tile-place-dot-${at() + 1}`}
                    style={{
                      width: nodeSize,
                      height: nodeSize,
                      borderRadius: radius.pill,
                      backgroundColor: c().strong,
                    }}
                  />
                </View>
              );
            }}
          </Each>
          {/* This column's node, the handle: a ring that rides the deck, with room to catch it. */}
          <View
            testID="next-chat-tile-place-handle"
            {...handleResponder.panHandlers}
            hitSlop={pieceSlack}
            panActivation={{
              activeOffsetX: pieceSlack,
              failOffsetY: space[12],
            }}
            style={{
              position: "absolute",
              left: index() * spacing(),
              top: centred(handleSize),
              width: handleSize,
              height: handleSize,
              borderRadius: radius.pill,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: c().ink,
              cursor: dragging() ? "grabbing" : "grab",
              ...(dragging() ? { boxShadow: [...el().shadow.float] } : {}),
              transform: handle.transform,
            }}
          >
            <View
              style={{
                width: nodeSize,
                height: nodeSize,
                borderRadius: radius.pill,
                backgroundColor: c().canvas,
              }}
            />
          </View>
        </NextScroll>
        <If when={before()}>
          <View testID="next-chat-tile-place-fade-left" style={fade("left")} />
        </If>
        <If when={beyond()}>
          <View
            testID="next-chat-tile-place-fade-right"
            style={fade("right")}
          />
        </If>
      </View>
    </View>
  );
}
