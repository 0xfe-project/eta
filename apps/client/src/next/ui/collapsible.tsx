import type { Bounds, JSX, ViewStyle } from "nsh";
import { reduceMotion, View } from "nsh";
import { motion, passing } from "../../shared/motion";
import { space } from "../../shared/tokens";

function CollapsibleBody(props: {
  style?: ViewStyle;
  testID?: string;
  onLayout?: (event: { bounds: Bounds }) => void;
  children?: JSX.Element;
}) {
  const reveal = passing();
  if (!reduceMotion()) {
    void reveal.play({
      keyframes: {
        opacity: [0, 1],
        translateY: [-space[4], 0],
      },
      duration: motion.micro.collapse,
      easing: motion.easeOut,
    });
  }
  return (
    <View
      testID={props.testID}
      onLayout={props.onLayout}
      style={{
        ...props.style,
        ...reveal.style(),
      }}
    >
      {props.children}
    </View>
  );
}

/**
 * Animated collapsible reveal wrapper that preserves `<If when={props.open}>` mount/unmount semantics
 * while fading and gently sliding revealed content in (`200ms` ease-out, skipped under `reduceMotion()`).
 */
export function NextCollapsible(props: {
  open: boolean;
  style?: ViewStyle;
  testID?: string;
  onLayout?: (event: { bounds: Bounds }) => void;
  children?: JSX.Element;
}) {
  return (
    <If when={props.open}>
      <CollapsibleBody
        testID={props.testID}
        onLayout={props.onLayout}
        style={props.style}
      >
        {props.children}
      </CollapsibleBody>
    </If>
  );
}
