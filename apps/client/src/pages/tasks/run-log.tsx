import type { MachineView, TaskRunView } from "@eta/client-contracts";
import type { Layout } from "../../components";
import { View } from "nsh";
import { Button, colors, grow, Label, row } from "../../components";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { problemText } from "../../services/problem-text";
import {
  activeTaskRun,
  isActiveRunStatus,
  latestExecutorRun,
  liveRuns,
  runClock,
  runDoingText,
  runElapsed,
  runNumber,
  runState,
  runTitle,
  startedTaskRun,
} from "../../shared/task-runs";
import { MemberRun } from "../chat/run/member-run";
import { RunPanel } from "../chat/run/run-panel";

export type { RunDoing } from "../../shared/task-runs";
export {
  activeTaskRun,
  isActiveRunStatus,
  latestExecutorRun,
  liveRuns,
  runClock,
  runDoingText,
  runElapsed,
  runTitle,
  startedTaskRun,
};

/** The bar under a running run's log, with its stop button. */
const stopBarHeight = { phone: 56, regular: 44 } as const;

export function TaskRunLog(props: {
  run: TaskRunView;
  /** The task's runs, oldest first: which of its agent's runs this one is. */
  runs: TaskRunView[];
  /** Whose run it is: the executor's name, or the mentioned agent's. */
  executor: string;
  agentId: string;
  layout: Layout;
  nextRunAt?: number;
  stopping: boolean;
  onStop: () => void;
  onClose: () => void;
}) {
  const c = colors();
  const phone = () => props.layout === "phone";
  const host = useHost();
  follow(() => "machines");
  const machine = () =>
    host
      .list<MachineView>("machines")
      .find((entry) => entry.id === props.run.machineId)?.name;
  /** "Run 1 · took 4m 12s · Running · Machine This machine". */
  const meta = () => {
    const elapsed = runElapsed(props.run);
    return [
      elapsed &&
        uiText(props.run.agentId === null ? "taskRunTook" : "taskAnswerTook", {
          number: runNumber(props.runs, props.run),
          elapsed,
        }),
      runState(props.run),
      machine() && uiText("taskRunMachine", { name: machine()! }),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <RunPanel
      title={
        phone()
          ? runTitle(props.runs, props.run, props.executor)
          : [
              runTitle(props.runs, props.run, props.executor),
              runElapsed(props.run),
            ]
              .filter(Boolean)
              .join(" · ")
      }
      phone={phone()}
      hideHeader={!phone() && !!props.run.sessionId}
      onClose={props.onClose}
    >
      <If
        when={props.run.sessionId}
        else={
          <View style={{ ...grow, padding: space[16], gap: space[8] }}>
            <Label variant="small" tone={props.run.error ? "red" : "muted"}>
              {(props.run.error && problemText(props.run.error)) ??
                (props.run.status === "queued"
                  ? uiText("awaitingTaskSession")
                  : uiText("noLogEntriesYet"))}
            </Label>
          </View>
        }
      >
        {(session) => (
          <MemberRun
            session={session()}
            agentId={props.agentId}
            executorName={props.executor}
            taskRun={props.run}
            meta={phone() ? undefined : meta()}
            nextRunAt={props.nextRunAt}
            phone={phone()}
            onClose={props.onClose}
          />
        )}
      </If>
      <If when={activeTaskRun(props.run)}>
        <View
          style={{
            ...row,
            paddingHorizontal: space[16],
            minHeight: phone() ? stopBarHeight.phone : stopBarHeight.regular,
            gap: space[8],
            borderTopWidth: 1,
            borderColor: c().border,
          }}
        >
          <Label variant="small" tone="muted" style={{ flex: 1 }}>
            {uiText("readOnlyReplyOnTheTask", { executor: props.executor })}
          </Label>
          <Button
            label={uiText("stop")}
            disabled={props.stopping}
            onPress={props.onStop}
          />
        </View>
      </If>
    </RunPanel>
  );
}
