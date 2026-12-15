import { View } from "nsh";
import { colors, nextElevation, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;

/**
 * Single clean desktop chat header: chat title + project path & machine meta chips.
 * No redundant right-sidebar toggle button (right sidebar is always flush and visible).
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  machineName?: string;
}) {
  const c = colors();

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

        <If when={props.projectPath}>
          {(path) => (
            <View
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

        <If when={props.machineName}>
          {(machine) => (
            <View
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                ...nextElevation(c()).surfaceStyle,
                flexShrink: 0,
              }}
            >
              <KubaiIcon name="monitor" sm />
              <NextText variant="caption" tone="mutedInk" mono lines={1}>
                {machine()}
              </NextText>
            </View>
          )}
        </If>
      </View>
    </View>
  );
}
