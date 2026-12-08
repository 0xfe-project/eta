import type { JSX } from "nsh";
import { View } from "nsh";
import { Label } from "../../../components";
import { space, weight } from "../../../components/tokens";

/** Rows under their group's name. Space sets the groups apart; lines are between a group's rows. */
export function Group(props: {
  title: string;
  count?: number;
  children: JSX.Element;
}) {
  return (
    <View style={{ flexShrink: 0, overflow: "hidden" }}>
      <Label
        variant="small"
        tone="muted"
        weight={weight.strong}
        style={{
          paddingHorizontal: space[16],
          paddingTop: space[24],
          paddingBottom: space[8],
        }}
      >
        {props.count === undefined
          ? props.title
          : `${props.title} ${props.count}`}
      </Label>
      {/* Each row draws a line under itself; the last one's falls outside the group. */}
      <View style={{ marginBottom: -1 }}>{props.children}</View>
    </View>
  );
}
