import type { ContextReading, SessionCompaction } from "@eta/client-contracts";
import type { JSX } from "nsh";
import { displayContext } from "@eta/client-contracts";
import {
  Canvas,
  cleanup,
  computed,
  createAnimatedValue,
  effect,
  reduceMotion,
  untracked,
  View,
} from "nsh";
import { formatLocale, uiText } from "../i18n";
import { followSession, useHost } from "../services/host";
import { hint } from "./controls";
import { motion } from "./motion";
import { colors, fill } from "./theme";

/** Follow the main session selected by this member row. */
export function useContextUsage(session: () => string | undefined) {
  const host = useHost();
  followSession(session);
  return computed(() => {
    const id = session();
    if (!id) return undefined;
    const reading = host.section<ContextReading>(`sessions.${id}`, "context");
    return displayContext(reading, id, formatLocale());
  });
}

/**
 * What the session says of its compaction: whether one is under way, how the last one ended and
 * whether it can be asked for (an older host says nothing). The caller follows the session.
 */
export function useCompaction(session: () => string | undefined | null) {
  const host = useHost();
  return () => {
    const id = session();
    return id
      ? host.section<SessionCompaction>(`sessions.${id}`, "compaction")
      : undefined;
  };
}

/** The part of the ring the sweep covers while a compaction runs. */
const sweepLength = 0.25;
/** How much of the usage arc stays while it is being compacted. */
const compactingDim = 0.35;

/**
 * The context ring around a face: the used part of the context as a blue arc from the top, over a
 * faint track. The geometry is the web member ring's (a 48 box, radius 20, 3 wide); the Captain's
 * rail ring passes its own tighter box and radius.
 *
 * It moves only when the context does. A new reading draws the arc to it rather than jumping
 * (`motion.ring.settle`). While the session compacts, the arc it had dims and holds — the host
 * stops reading the context while it is being rewritten — and a short blue sweep goes round the
 * track (`motion.ring.sweep` a turn); once it is done the sweep fades and the arc settles to what
 * is left. With less motion asked for nothing moves: the dimmed arc alone says it, and the
 * arc lands on the new reading at once.
 */
export function ContextRing(props: {
  /** How full the context is (`useContextUsage`); undefined draws only the empty track. */
  usage: () => ReturnType<typeof displayContext> | undefined;
  size: number;
  children: JSX.Element;
  box?: number;
  radius?: number;
  /** Whether hovering or reading the ring says the numbers (off where the parent already speaks). */
  label?: boolean;
  /** Whether the session is compacting its context right now. */
  compacting?: boolean;
}) {
  const c = colors();
  const usage = () => props.usage();
  const compacting = () => props.compacting === true;
  const fraction = () => Math.min(1, Math.max(0, usage()?.fraction ?? 0));

  // What the arc shows: the reading, except while compacting, when it keeps the last one it had
  // until the host has a new one to give.
  const held = computed<{ value: number; label?: string }>(
    (last: { value: number; label?: string } | undefined) => {
      const current = usage();
      if (compacting() && !(fraction() > 0) && last) return last;
      return { value: fraction(), label: current?.label };
    },
  );

  const arc = createAnimatedValue(untracked(() => held().value));
  const arcAlpha = createAnimatedValue(
    untracked(compacting) ? compactingDim : 1,
  );
  const sweep = createAnimatedValue(0);
  const sweepAlpha = createAnimatedValue(0);
  const settle = { duration: motion.ring.settle, easing: motion.open };
  const fade = { duration: motion.ring.fade, easing: "linear" as const };

  effect(() => {
    const to = held().value;
    if (untracked(reduceMotion)) arc.set(to);
    else void arc.timing(to, settle);
  });

  let sweeping = false;
  effect(() => {
    const on = compacting();
    const still = reduceMotion();
    untracked(() => {
      if (still) {
        arcAlpha.set(on ? compactingDim : 1);
        sweepAlpha.set(0);
        if (sweeping) void sweep.stop();
        sweeping = false;
        return;
      }
      void arcAlpha.timing(on ? compactingDim : 1, fade);
      if (on) {
        void sweepAlpha.timing(1, fade);
        if (!sweeping) {
          sweeping = true;
          sweep.set(0);
          void sweep.keyframes([0, 1], {
            duration: motion.ring.sweep,
            easing: "linear",
            iterations: "infinite",
          });
        }
      } else if (sweeping) {
        void sweepAlpha.timing(0, fade).then(({ finished }) => {
          if (!finished || untracked(compacting)) return;
          sweeping = false;
          void sweep.stop();
        });
      }
    });
  });
  cleanup(() => {
    void sweep.stop();
    void arc.stop();
  });

  const label = () => {
    if (props.label === false) return undefined;
    if (compacting())
      return uiText("contextRingCompacting", {
        label: held().label ?? "N/A",
      });
    const current = usage();
    return current
      ? uiText("contextRing", { detail: current.detail })
      : undefined;
  };
  const turn = 2 * Math.PI;
  const top = -Math.PI / 2;
  return (
    <View
      testID={compacting() ? "context-ring:compacting" : undefined}
      accessibilityLabel={label()}
      tooltip={hint(label(), c)}
      style={{
        width: props.size,
        height: props.size,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Canvas
        accessibilityElementsHidden
        style={fill}
        draw={(cx, size) => {
          const color = c();
          const box = props.box ?? 48;
          const radius = props.radius ?? 20;
          const centre = box / 2;
          cx.save();
          cx.scale(size.width / box, size.height / box);
          cx.lineWidth = 3;
          cx.lineCap = "butt";
          cx.strokeStyle = color.ink;
          cx.globalAlpha = 0.03;
          cx.beginPath();
          cx.arc(centre, centre, radius, 0, turn);
          cx.stroke();
          cx.strokeStyle = color.blue;
          cx.globalAlpha = arcAlpha;
          cx.beginPath();
          cx.arc(centre, centre, radius, top, arc.mul(turn).add(top));
          cx.stroke();
          const from = sweep.mul(turn).add(top);
          cx.globalAlpha = sweepAlpha;
          cx.beginPath();
          cx.arc(centre, centre, radius, from, from.add(sweepLength * turn));
          cx.stroke();
          cx.restore();
        }}
      />
      {props.children}
    </View>
  );
}
