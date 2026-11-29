import type {
  MachineView,
  ProjectRunOutput,
  ProjectRunStatus,
  ProjectView,
} from "@eta/client-contracts";
import type { ScrollRef } from "nsh";
import { effect, keymap, signal, View } from "nsh";
import {
  Button,
  colors,
  Field,
  grow,
  Label,
  row,
  SmoothScroll,
} from "../../../components";
import { sendShortcut } from "../../../components/eta-editor";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { rememberRun, runHistory } from "./history";

/** How many recent commands the panel offers to run again. */
const shownHistory = 8;

function short(command: string): string {
  return command.length > 48 ? `${command.slice(0, 47)}…` : command;
}

/**
 * A command in the project directory, and what it printed.
 *
 * The output stays glued to its newest line, and yields when the reader
 * scrolls up, the way `ProcessWindow` does for a reply's steps. The command
 * is a wire action (`projects.run`), not a session tool.
 */
export function ProjectRunPanel(props: {
  project: ProjectView;
  phone: boolean;
}) {
  const host = useHost();
  const c = colors();
  const draft = signal("");
  const focused = signal(false);
  const runId = signal<string | undefined>(undefined);
  const starting = signal(false);
  const problem = signal("");
  const seen = signal<
    { output: ProjectRunOutput; status: ProjectRunStatus } | undefined
  >(undefined);
  follow(() => {
    const id = runId();
    return id === undefined ? undefined : `projects.runs.${id}`;
  });
  effect(() => {
    const id = runId();
    if (id === undefined) return;
    const name = `projects.runs.${id}`;
    const output = host.section<ProjectRunOutput>(name, "output");
    const status = host.section<ProjectRunStatus>(name, "status");
    if (output === undefined || status === undefined) return;
    seen.set({ output, status });
  });
  const running = () => seen()?.status.running === true;
  const recent = () => runHistory(props.project.id).slice(0, shownHistory);
  const machineName = () =>
    host
      .list<MachineView>("machines")
      .find((item) => item.id === props.project.machineId)?.name ?? "";

  let scroll: ScrollRef | undefined;
  let pinned = true;
  // ⌘Enter runs the command only while its field is focused, so the composer's
  // own ⌘Enter still sends. `when: "always"` because the binding exists only
  // then, and a text field would otherwise be left to the key.
  effect(() => {
    if (!focused()) return;
    return keymap.bind("mod+enter", () => void run(), { when: "always" });
  });

  async function run(): Promise<void> {
    const command = draft().trim();
    if (command === "" || running() || starting()) return;
    starting.set(true);
    problem.set("");
    const result = await host.action(() =>
      host.call<{ runId: string }>("projects", "run", {
        projectId: props.project.id,
        command,
      }),
    );
    starting.set(false);
    if (result === undefined) {
      problem.set(host.error());
      return;
    }
    rememberRun(props.project.id, command);
    draft.set("");
    // Drop the previous run only once this one exists, so a refused call
    // leaves what was already on screen.
    seen.set(undefined);
    runId.set(result.runId);
  }

  async function stop(): Promise<void> {
    const id = runId();
    if (id === undefined) return;
    await host.action(() => host.call("projects", "runStop", { runId: id }));
  }

  const finished = () => {
    const status = seen()?.status;
    if (status === undefined || status.running) return "";
    if (status.timedOut) return uiText("runTimedOut");
    if (status.aborted) return uiText("runStopped");
    return uiText("runExited", { code: status.code ?? 0 });
  };

  const chunks = () => seen()?.output.chunks ?? [];
  return (
    <View style={grow}>
      <SmoothScroll
        testID="run-output"
        ref={(node) => {
          scroll = node;
        }}
        style={grow}
        scrollEventThrottle={16}
        onScroll={(event) => {
          pinned =
            event.contentSize.height - event.offset.y - event.size.height < 16;
        }}
      >
        <View
          onLayout={(event) => {
            if (pinned)
              scroll?.scrollTo({
                y: event.bounds.size.height,
                animated: false,
              });
          }}
          style={{ padding: space[12], gap: space[4] }}
        >
          <If
            when={chunks().length === 0 && !running()}
            else={
              <Each of={chunks()}>
                {(chunk) => (
                  <Label
                    variant="small"
                    mono
                    tone={chunk().stream === "stderr" ? "red" : "ink"}
                  >
                    {chunk().text}
                  </Label>
                )}
              </Each>
            }
          >
            <Label variant="small" tone="muted">
              {uiText("runEmpty")}
            </Label>
          </If>
          <If when={seen()?.output.truncated === true}>
            <Label variant="caption" tone="muted">
              {uiText("runOutputTruncated")}
            </Label>
          </If>
        </View>
      </SmoothScroll>
      <If when={recent().length}>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[4],
            paddingHorizontal: space[12],
            paddingTop: space[8],
          }}
        >
          <Each of={recent()}>
            {(command) => (
              <Button
                label={short(command())}
                accessibilityLabel={uiText("rerunCommand", {
                  command: command(),
                })}
                tone="ghost"
                disabled={running() || starting()}
                onPress={() => draft.set(command())}
              />
            )}
          </Each>
        </View>
      </If>
      <View
        style={{
          ...row,
          alignItems: "center",
          gap: space[8],
          paddingHorizontal: space[12],
          paddingTop: space[8],
        }}
      >
        <If when={machineName()}>
          {(name) => (
            <View
              style={{
                borderWidth: 1,
                borderColor: c().border,
                paddingHorizontal: space[8],
                height: space[24],
                justifyContent: "center",
              }}
            >
              <Label variant="caption">{name()}</Label>
            </View>
          )}
        </If>
        <Label variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
          {props.project.display}
        </Label>
        <If when={finished()}>
          <Label
            variant="caption"
            tone={seen()?.status.code === 0 ? "muted" : "red"}
          >
            {finished()}
          </Label>
        </If>
      </View>
      <If when={problem()}>
        <Label
          variant="caption"
          tone="red"
          style={{ paddingHorizontal: space[12], paddingTop: space[4] }}
        >
          {problem()}
        </Label>
      </If>
      <View
        style={{
          ...row,
          alignItems: "center",
          gap: space[8],
          padding: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Field
            compact
            label={uiText("runCommand")}
            placeholder={uiText("runCommandPlaceholder")}
            value={draft()}
            onChange={(value) => {
              draft.set(value);
              focused.set(true);
            }}
            onFocus={() => focused.set(true)}
            onBlur={() => focused.set(false)}
            onSubmit={() => void run()}
          />
        </View>
        <If
          when={running()}
          else={
            <Button
              label={uiText("run")}
              tone="primary"
              busy={starting()}
              disabled={draft().trim() === ""}
              shortcut={props.phone ? undefined : sendShortcut}
              onPress={() => void run()}
            />
          }
        >
          <Button
            label={uiText("stop")}
            accessibilityLabel={uiText("stopRun")}
            tone="danger"
            onPress={() => void stop()}
          />
        </If>
      </View>
    </View>
  );
}
