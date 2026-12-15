import { View } from "nsh";
import { shortenHomePath } from "../../../shared/path-format";
import { colors, nextElevation, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;

/**
 * Single clean desktop chat header: chat title + optional shortened project path chip
 * (hidden in Captain conversations; machine chip removed across all conversations).
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  isCaptain?: boolean;
}) {
  const c = colors();
  const displayPath = () => {
    if (props.isCaptain || !props.projectPath) return undefined;
    const shortened = shortenHomePath(props.projectPath.trim());
    return shortened || undefined;
  };

  return (
    <View
      testID="next-chat-header"
      style={{
        ...row,
        height: headerHeight,
        paddingHorizontal: space[20],
        gap: space[12],
        flexShrink: 0,
        backgroundColor: c().canvas,
      }}
    >
      <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
        <NextText
          variant="body"
          weight={weight.bold}
          tracking="tight"
          lines={1}
        >
          {props.title}
        </NextText>

        <If when={displayPath()}>
          {(path) => (
            <View
              testID="next-chat-header-path"
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                ...nextElevation(c()).surfaceStyle,
                maxWidth: pathChipMaxWidth,
                flexShrink: 1,
              }}
            >
              <KubaiIcon name="folder" sm />
              <NextText variant="caption" tone="mutedInk" mono lines={1}>
                {path()}
              </NextText>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
