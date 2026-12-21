import type { Edges, JSX, ViewStyle } from "nsh";
import { View } from "nsh";
import { screenInsets } from "../shared/safe-area";
import { grow } from "./theme";

export {
  keyboardShown,
  overlaySafeInsets,
  screenInsets,
} from "../shared/safe-area";

/**
 * The one place the app keeps clear of the screen's unsafe edges: a view
 * padded by `screenInsets()` around a view that holds the content. The app's
 * root is one, so every page, header, composer and tab bar inside it is laid
 * out in the safe part of the screen, and so is a control floating
 * (`position: "absolute"`) in the content view: an absolute child of the
 * padded view itself would reach the screen's edge, as CSS lays it out
 * against the padding box. A surface drawn over the whole screen (an
 * `Overlay`) holds its content in one of its own.
 */
export function SafeArea(props: {
  /** The insets to keep clear, when the caller read them outside an
   * `Overlay` (whose content no longer sees the surface's safe area). */
  insets?: () => Edges;
  /** The padded view's style: what shows under the system UI (a fill). */
  style?: ViewStyle;
  /** The content view's style (its alignment). */
  contentStyle?: ViewStyle;
  testID?: string;
  children?: JSX.Element;
}) {
  const own = props.insets ? undefined : screenInsets();
  const insets = () => (props.insets ?? own!)();
  return (
    <View
      style={{
        ...grow,
        ...props.style,
        paddingTop: insets().top,
        paddingRight: insets().right,
        paddingBottom: insets().bottom,
        paddingLeft: insets().left,
      }}
    >
      <View testID={props.testID} style={{ ...grow, ...props.contentStyle }}>
        {props.children}
      </View>
    </View>
  );
}
