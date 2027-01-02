import { safeArea, View } from "nsh";
import { androidStatusBarHeight } from "../shared/safe-area";
import { border } from "../shared/tokens";

/**
 * A pane at the top of the workspace can paint through the root's padding.
 * Stay out of flow so controls (including absolute children) and scroll
 * clips keep their original safe bounds. The pane owns the width.
 */
export function StatusBarBackground(props: {
  color: string;
  left?: boolean;
  right?: boolean;
  divider?: string;
  leftBorder?: string;
  testID?: string;
}) {
  return (
    <If when={androidStatusBarHeight() > 0}>
      <View
        testID={props.testID}
        style={{
          position: "absolute",
          pointerEvents: "none",
          top: -androidStatusBarHeight(),
          height: androidStatusBarHeight(),
          left: props.left ? -safeArea().left : 0,
          // Absolute layout starts inside the pane's border.
          right: props.divider
            ? -border.hair
            : props.right
              ? -safeArea().right
              : 0,
          borderRightWidth: props.divider ? border.hair : 0,
          borderColor: props.divider,
          borderLeftWidth: props.leftBorder ? border.hair : 0,
          borderLeftColor: props.leftBorder,
          backgroundColor: props.color,
        }}
      />
    </If>
  );
}
