import type { BackgroundTaskView } from "@eta/client-contracts";
import { cleanup, effect, signal, View } from "nsh";
import { Button, colors, Label, row } from "../../../components";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";

/** How long a task has run, "4 min" or "1 h 12 min"; under a minute, "12 s". */
function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return uiText("backgroundSeconds", { count: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return uiText("taskMinutes", { count: minutes });
  return `${uiText("taskHours", { count: Math.floor(minutes / 60) })} ${uiText("taskMinutes", { count: minutes % 60 })}`;
}

const statusWords = {
  running: "running",
  pending: "backgroundPending",
  paused: "backgroundPaused",
} as const;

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
  /** The tasks a stop was asked for, until they leave the list. */
  const stopping = signal<Record<string, boolean>>({});
  effect(() => {
    if (tasks().length === 0) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });
  function stop(task: BackgroundTaskView) {
    stopping.update((all) => ({ ...all, [task.id]: true }));
    void host
      .action(() =>
        host.call("sessions", "stopTask", {
          session: props.session,
          taskId: task.id,
        }),
      )
      .then((result) => {
        // Refused: the button comes back. Taken: the task leaves when the runtime says it ended.
        const stopped =
          (result as { stopped?: boolean } | undefined)?.stopped === true;
        if (!stopped) stopping.update((all) => ({ ...all, [task.id]: false }));
      });
  }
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
        <Label variant="caption" tone="muted">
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
                <Label variant="small" lines={1}>
                  {task().name}
                </Label>
                <Label variant="caption" tone="muted" lines={1}>
                  {[
                    uiText(statusWords[task().status]),
                    elapsed(now() - task().startedAt),
                    task().detail,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Label>
              </View>
              <Button
                label={uiText(
                  stopping()[task().id] ? "stopping" : "stopBackgroundTask",
                )}
                accessibilityLabel={`${uiText("stopBackgroundTask")} · ${task().name}`}
                disabled={stopping()[task().id] === true}
                onPress={() => stop(task())}
              />
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
