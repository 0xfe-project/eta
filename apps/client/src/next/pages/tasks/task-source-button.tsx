import { View } from "nsh";
import { useTaskSource } from "../../../shared/task-source";
import { colors, focusRing, row } from "../../../shared/theme";
import { control, radius, space } from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";

export function NextTaskSourceButton(props: {
  taskId: string;
  beforeOpen?: () => void;
}) {
  const c = colors();
  const source = useTaskSource(() => props.taskId);
  return (
    <If when={source()}>
      {(action) => (
        <View
          role="button"
          testID="next-task-view-source"
          accessibilityLabel={action().label}
          onPress={() => {
            const open = action().open;
            props.beforeOpen?.();
            open();
          }}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            alignSelf: "flex-start",
            minHeight: control.sm,
            borderRadius: radius.md,
            paddingHorizontal: space[4],
            gap: space[4],
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="external" sm />
          <NextText variant="caption" tone="mutedInk">
            {action().label}
          </NextText>
        </View>
      )}
    </If>
  );
}
