import type { BackgroundTaskView } from "@eta/client-contracts";
import { cleanup, effect, signal, View } from "nsh";
import { Button, colors, Label, row } from "../../../components";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  BG_TASK_STATUS_KEYS,
  formatBackgroundElapsed,
} from "../../../shared/process-helpers";
import { useStopBackgroundTask } from "../../../shared/session-actions";

/**
 * The work a session's runtime runs in the background for the agent, from the session's own
 * `background` section, live: each task with its name, how long it has run, its latest state and a
 * stop that ends that task alone (`sessions.stopTask`, the runtime's single-task stop). Nothing when
 * there is none.
 */
export function BackgroundTasks(props: {
  session: string;
  phone: boolean;
  inset: number;
}) {
  const host = useHost();
  const c = colors();
  const tasks = () =>
    host.section<BackgroundTaskView[] | undefined>(
      `sessions.${props.session}`,
      "background",
    ) ?? [];
  const now = signal(Date.now());
  const stops = useStopBackgroundTask(() => props.session);
  effect(() => {
    if (tasks().length === 0) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });
  return (
    <If when={tasks().length > 0}>
      <View
        style={{
          paddingHorizontal: props.inset,
          paddingVertical: space[8],
          gap: space[4],
          flexShrink: 0,
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Label variant="caption" tone="muted" mono>
          {uiText("backgroundWork", { count: tasks().length })}
        </Label>
        <Each of={tasks()} key={(task) => task.id}>
          {(task) => (
            <View
              style={{
                ...row,
                gap: space[8],
                minHeight: props.phone ? space[40] : space[32],
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <Label variant="small" mono lines={1}>
                  {task().name}
                </Label>
                <Label variant="caption" tone="muted" mono lines={1}>
                  {[
                    uiText(BG_TASK_STATUS_KEYS[task().status]),
                    formatBackgroundElapsed(now() - task().startedAt),
                    task().detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Label>
              </View>
              <Button
                label={uiText(
                  stops.asked(task().id) ? "stopping" : "stopBackgroundTask",
                )}
                accessibilityLabel={`${uiText("stopBackgroundTask")} · ${task().name}`}
                disabled={stops.asked(task().id)}
                onPress={() => stops.stop(task().id)}
              />
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
