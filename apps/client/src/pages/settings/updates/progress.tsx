import type { UpgradePhase } from "@eta/client-contracts";
import type { light } from "../../../components/theme";
import type { ResultTone } from "../../../shared/update-progress";
import { View } from "nsh";
import { colors, Label, row } from "../../../components";
import { StatusDot } from "../../../components/status-dot";
import { space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { stepNames, stepOf } from "../../../shared/update-progress";

export type { UpgradeResult } from "../../../shared/update-progress";
export {
  downloadPercent,
  megabytes,
  resultLabel,
  resultNotice,
  resultTone,
} from "../../../shared/update-progress";

// What Settings › Update and the restart screen say about an upgrade: the steps it goes through,
// how far the download is, and how a finished one ended (Paper: Eta · Settings › Supplement /
// Settings / Update flow).

/** The steps as a thin strip under the Host's row, the current one marked. */
export function UpdateSteps(props: { phase: UpgradePhase; percent?: number }) {
  const c = colors();
  const current = () => stepOf[props.phase];
  return (
    <View testID="update-steps" style={{ ...row, gap: space[4] }}>
      <Each of={[...stepNames]} key={(name) => name}>
        {(name, index) => {
          const state = () =>
            index() < current()
              ? "done"
              : index() === current()
                ? "current"
                : "todo";
          const fill = (): `${number}%` =>
            state() === "current" &&
            index() === 0 &&
            props.percent !== undefined
              ? `${Math.max(4, props.percent)}%`
              : state() === "todo"
                ? "0%"
                : "100%";
          return (
            <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
              <View
                style={{
                  height: space[4],
                  backgroundColor: c().border,
                  flexDirection: "row",
                }}
              >
                <View
                  style={{
                    height: space[4],
                    width: fill(),
                    backgroundColor: state() === "done" ? c().green : c().blue,
                  }}
                />
              </View>
              <Label
                variant="small"
                lines={1}
                tone={
                  state() === "current"
                    ? "ink"
                    : state() === "done"
                      ? "muted"
                      : "faint"
                }
              >
                {uiText(name())}
              </Label>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** A finished upgrade's notice: a bordered box with a mark, its title and detail. */
export function UpdateNotice(props: {
  tone: ResultTone;
  title: string;
  body?: string;
  testID?: string;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID}
      style={{
        ...row,
        alignItems: "flex-start",
        gap: space[8],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderWidth: 1,
        borderColor: c().border,
      }}
    >
      <View style={{ paddingTop: space[4] }}>
        <StatusDot color={c()[props.tone as keyof typeof light]} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <Label variant="small" weight={weight.regular}>
          {props.title}
        </Label>
        <If when={props.body}>
          {(body) => (
            <Label variant="small" tone="mutedInk">
              {body()}
            </Label>
          )}
        </If>
      </View>
    </View>
  );
}
