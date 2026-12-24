/**
 * What a status move or a rerun does to a task's runs, asked where it could surprise (#790). The
 * rule is the host's (`tasks.moveAnswer`): a client asks the user only when the host says the move
 * is ambiguous (offering its `choices`), or says what a move to done or cancelled stops. A plain
 * move asks nothing. Starting over always asks: it forgets the executor's session.
 *
 * One dialog for the whole app, mounted once (`TaskRunConfirm`); every place that moves a task
 * (the board's drag, the status control, the review buttons) awaits `confirmMove` first.
 */
import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskMoveAnswer,
  TaskMoveCause,
  TaskRunChoices,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { useHost } from "../../services/host";
import { signal, View } from "nsh";
import { ChromeText, colors, grow, Label, row } from "../../components";
import { CheckControl } from "../../components/check-control";
import { icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { ConfirmDialog } from "../../ui";
import { statusName } from "./status";

type Host = ReturnType<typeof useHost>;

interface Asked {
  number: number;
  agent: string;
  resolve: (answer: TaskRunChoices | undefined) => void;
}

type Question =
  | (Asked & {
      kind: "move";
      status: BoardTaskStatus;
      answer: TaskMoveAnswer;
    })
  | (Asked & { kind: "rerun" });

const asked = signal<Question | undefined>(undefined);

function facts(host: Host, taskId: string) {
  const task: BoardTaskView | undefined = host
    .tasks()
    .find((item) => item.id === taskId);
  const agentId = task?.assigneeAgentId ?? task?.createdBy.agentId;
  return {
    number: task?.number ?? 0,
    agent:
      (agentId ? host.agent(agentId)?.name : undefined) ??
      uiText("theExecutor"),
  };
}

function ask(question: Question) {
  // A question still open is answered "no": only one is asked at a time.
  asked()?.resolve(undefined);
  asked.set(question);
}

/**
 * What to send with a move of the task to `status` (`TaskRunChoices`): `{}` when the move is
 * plain, the user's choice when the host says it is not, `undefined` when the user said no. A host
 * too old to answer moves as it always did.
 */
export async function confirmMove(
  host: Host,
  taskId: string,
  status: BoardTaskStatus,
): Promise<TaskRunChoices | undefined> {
  if (!host.can("tasks.moveAnswer")) return {};
  let answer: TaskMoveAnswer;
  try {
    ({ answer } = await host.call<{ answer: TaskMoveAnswer }>(
      "tasks",
      "moveAnswer",
      { taskId, status },
    ));
  } catch {
    // The move itself says what is wrong, if anything is.
    return {};
  }
  if (!answer.ambiguous && !answer.stopsRuns) return {};
  return new Promise((resolve) =>
    ask({
      kind: "move",
      status,
      answer,
      resolve,
      ...facts(host, taskId),
    }),
  );
}

/** Whether the user wants the task started over in a fresh session. */
export async function confirmRerun(
  host: Host,
  taskId: string,
): Promise<boolean> {
  const answer = await new Promise<TaskRunChoices | undefined>((resolve) =>
    ask({ kind: "rerun", resolve, ...facts(host, taskId) }),
  );
  return answer !== undefined;
}

const causeKeys = {
  run_going: "moveCauseRunGoing",
  run_queued: "moveCauseRunQueued",
  background: "moveCauseBackground",
  waiting: "moveCauseWaiting",
  run_would_start: "moveWouldStart",
  run_would_continue: "moveWouldContinue",
} as const satisfies Record<TaskMoveCause, Parameters<typeof uiText>[0]>;

/** One answer to pick, with the line under it. */
interface Option {
  key: string;
  label: string;
  detail: string;
  choices: TaskRunChoices;
}

function optionsOf(question: Extract<Question, { kind: "move" }>): Option[] {
  const agent = question.agent;
  const only = {
    key: "only",
    label: uiText("moveOnlyStatus"),
    detail: uiText("moveOnlyStatusDetail", { agent }),
    choices: {},
  };
  const { choices, causes } = question.answer;
  if (choices.includes("start")) {
    const goesOn = causes.includes("run_would_continue");
    return [
      {
        key: "start",
        label: uiText(goesOn ? "moveContinueRun" : "moveStartRun", { agent }),
        detail: uiText(
          goesOn ? "moveContinueRunDetail" : "moveStartRunDetail",
          {
            agent,
          },
        ),
        choices: { start: true },
      },
      only,
    ];
  }
  if (choices.includes("stopRun"))
    return [
      {
        key: "keep",
        label: uiText("moveKeepRun"),
        detail: uiText("moveKeepRunDetail"),
        choices: {},
      },
      {
        key: "stop",
        label: uiText("moveStopRun"),
        detail: uiText("moveStopRunDetail"),
        choices: { stopRun: true },
      },
    ];
  return [];
}

/** The dialog the questions above open: mounted once, under the workspace. */
export function TaskRunConfirm(props: { layout: Layout }) {
  return (
    <If when={asked()}>
      {(question) => (
        <QuestionDialog
          question={question()}
          phone={props.layout === "phone"}
        />
      )}
    </If>
  );
}

function QuestionDialog(props: { question: Question; phone: boolean }) {
  const question = props.question;
  const close = (answer: TaskRunChoices | undefined) => {
    if (asked() === question) asked.set(undefined);
    question.resolve(answer);
  };
  if (question.kind === "rerun")
    return (
      <ConfirmDialog
        title={uiText("rerunTitle", { number: question.number })}
        description={uiText("rerunBody", { agent: question.agent })}
        confirmLabel={uiText("rerun")}
        tone="danger"
        phone={props.phone}
        onConfirm={() => close({})}
        onClose={() => close(undefined)}
      />
    );
  const options = optionsOf(question);
  const picked = signal(options[0]?.key ?? "");
  const agent = question.agent;
  const title = uiText("moveTaskTitle", {
    number: question.number,
    status: statusName(question.status),
  });
  // A move to done or cancelled: nothing to pick, what it stops is said.
  if (options.length === 0)
    return (
      <ConfirmDialog
        title={title}
        description={uiText("moveStops")}
        confirmLabel={uiText("moveAndStop")}
        tone="danger"
        phone={props.phone}
        onConfirm={() => close({})}
        onClose={() => close(undefined)}
      >
        <Causes causes={question.answer.causes} agent={agent} bullet />
      </ConfirmDialog>
    );
  return (
    <ConfirmDialog
      title={title}
      confirmLabel={uiText("moveTaskConfirm")}
      phone={props.phone}
      onConfirm={() =>
        close(options.find((option) => option.key === picked())?.choices ?? {})
      }
      onClose={() => close(undefined)}
    >
      <Causes causes={question.answer.causes} agent={agent} />
      <View
        role="radiogroup"
        accessibilityLabel={title}
        style={{ gap: space[4] }}
      >
        <Each of={options} key={(option) => option.key}>
          {(option) => (
            <OptionRow
              option={option()}
              picked={picked() === option().key}
              phone={props.phone}
              onPick={() => picked.set(option().key)}
            />
          )}
        </Each>
      </View>
    </ConfirmDialog>
  );
}

function Causes(props: {
  causes: readonly TaskMoveCause[];
  agent: string;
  bullet?: boolean;
}) {
  return (
    <View style={{ gap: space[2] }}>
      <Each of={[...props.causes]} key={(cause) => cause}>
        {(cause) => (
          <Label variant="small" tone={props.bullet ? undefined : "muted"}>
            {`${props.bullet ? "· " : ""}${uiText(causeKeys[cause()], {
              agent: props.agent,
            })}`}
          </Label>
        )}
      </Each>
    </View>
  );
}

function OptionRow(props: {
  option: Option;
  picked: boolean;
  phone: boolean;
  onPick: () => void;
}) {
  const c = colors();
  return (
    <CheckControl
      role="radio"
      label={props.option.label}
      checked={props.picked}
      onChange={props.onPick}
      size={icon.md}
      indicatorStyle={{ borderRadius: icon.md }}
      style={{
        ...row,
        alignItems: "flex-start",
        gap: space[12],
        paddingVertical: props.phone ? space[12] : space[8],
        paddingHorizontal: space[12],
        borderWidth: 1,
        borderColor: props.picked ? c().ink : c().border,
        cursor: "pointer",
      }}
    >
      <ChromeText>
        <View style={{ ...grow, gap: space[2] }}>
          <Label weight={weight.strong} variant="small">
            {props.option.label}
          </Label>
          <Label variant="caption" tone="muted">
            {props.option.detail}
          </Label>
        </View>
      </ChromeText>
    </CheckControl>
  );
}
