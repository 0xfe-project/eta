import type { TaskStepStatus, TaskStepView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { ChromeText, grow, Label, row, SmoothScroll } from "../../components";
import { icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { stepRows } from "../../shared/task-steps";
import { TaskGlyph } from "./status";

const stepPreviewLength = 120;

const statusText: Record<TaskStepStatus, Parameters<typeof uiText>[0]> = {
  pending: "pending",
  in_progress: "taskInProgress",
  completed: "taskCompleted",
  cancelled: "taskCancelled",
};

/**
 * The plan the task's executor keeps in its latest run, read only; nothing at all when it made
 * none. It takes what is left of the rail under the other rows, and a longer plan scrolls inside.
 */
export function TaskStepsBlock(props: { taskId: string }) {
  const host = useHost();
  const plan = () =>
    stepRows(host.section<TaskStepView[]>(`tasks.${props.taskId}`, "steps"));
  return (
    <If when={plan()}>
      <View style={{ ...grow, gap: space[4] }}>
        <Label variant="caption" tone="muted" mono>
          {uiText("stepCount", {
            completed: plan()!.completed,
            total: plan()!.total,
          })}
        </Label>
        <SmoothScroll style={grow}>
          <Each of={plan()!.rows} key={(step) => step.id}>
            {(step) => {
              const expanded = signal(false);
              const content = () => step().content;
              const long = () => content().length > stepPreviewLength;
              const shown = () =>
                expanded() || !long()
                  ? content()
                  : `${content().slice(0, stepPreviewLength)}…`;
              const toggleLabel = () =>
                uiText(expanded() ? "collapseFullText" : "expandFullText");
              return (
                <View style={{ gap: space[4] }}>
                  <View
                    role="text"
                    accessible
                    accessibilityLabel={`${uiText(statusText[step().status])} · ${content()}`}
                    style={{ ...row, gap: space[8], minHeight: space[24] }}
                  >
                    <TaskGlyph status={step().glyph} size={icon.sm} />
                    <Label
                      variant="small"
                      tone={step().status === "cancelled" ? "muted" : "ink"}
                      mono
                      lines={expanded() ? undefined : 1}
                      style={{ flex: 1, minWidth: 0 }}
                    >
                      {shown()}
                    </Label>
                  </View>
                  <If when={long()}>
                    <View
                      role="button"
                      accessibilityLabel={`${toggleLabel()} · ${content()}`}
                      accessibilityState={{ expanded: expanded() }}
                      onPress={() => expanded.set(!expanded())}
                      style={{
                        marginLeft: icon.sm + space[8],
                        alignSelf: "flex-start",
                        cursor: "pointer",
                      }}
                    >
                      <ChromeText>
                        <Label variant="caption" tone="muted" mono>
                          {toggleLabel()}
                        </Label>
                      </ChromeText>
                    </View>
                    <If when={expanded()}>
                      <Label
                        variant="caption"
                        tone="muted"
                        mono
                        style={{ marginLeft: icon.sm + space[8] }}
                      >
                        {uiText("taskStepNoExecutionRecord")}
                      </Label>
                    </If>
                  </If>
                </View>
              );
            }}
          </Each>
        </SmoothScroll>
      </View>
    </If>
  );
}
