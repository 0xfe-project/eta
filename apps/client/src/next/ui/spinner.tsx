import type { MotionSpec } from "nsh";
import type { light } from "../../shared/theme";
import { cleanup, createMotion, effect, reduceMotion, View } from "nsh";
import { motion } from "../../shared/motion";
import { icon } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";

const spinTurn: MotionSpec = {
  keyframes: { rotate: [0, 360] },
  duration: motion.spin,
  easing: "linear",
};

/** Compact Kubai spinner for live process steps, headers, notifications, and action buttons. */
export function NextSpinner(props: {
  size?: number;
  tone?: keyof typeof light;
  testID?: string;
}) {
  const spin = createMotion();
  effect(() => {
    if (reduceMotion()) {
      spin.stop();
      spin.reset();
      return;
    }
    void spin.play({ ...spinTurn, iterations: "infinite" });
  });
  cleanup(() => spin.stop());
  return (
    <View
      testID={props.testID}
      style={reduceMotion() ? undefined : spin.style}
      accessibilityElementsHidden
    >
      <KubaiIcon name="loader" size={props.size ?? icon.sm} tone={props.tone} />
    </View>
  );
}
