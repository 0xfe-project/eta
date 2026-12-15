import { View } from "nsh";
import { colors, Label, row } from "../../../components";
import { BackButton } from "../../../components/navigation-buttons";
import { control, icon, space, weight } from "../../../components/tokens";

export {
  serverStatus,
  statusTone,
  toolsDescription,
  transportDescription,
  transportName,
} from "../../../shared/mcp-presentation";

export function McpPhoneHeader(props: { title: string; onBack: () => void }) {
  const c = colors();
  return (
    <View
      style={{
        ...row,
        height: space[48],
        flexShrink: 0,
        paddingHorizontal: space[8],
        gap: space[4],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <BackButton
        size={control.touch}
        iconSize={icon.md}
        onPress={props.onBack}
      />
      <Label weight={weight.strong}>{props.title}</Label>
    </View>
  );
}
