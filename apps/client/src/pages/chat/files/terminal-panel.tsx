import type { MachineView, ProjectView } from "@eta/client-contracts";
import type { TerminalRef } from "nsh/base";
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Terminal } from "nsh/base";
import {
  Button,
  colors,
  Fonts,
  grow,
  monoFontFamily,
  row,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";

/**
 * The shell under a project's files. Keys go straight to one PTY (`terminalInput`);
 * there is no command to submit. A project that is not on this computer has no
 * shell here, and no one-shot run in its place.
 *
 * The view is NSH's `Terminal` (web and native). It draws the shell's own bytes;
 * this panel only carries them.
 */
export function ProjectTerminal(props: { project: ProjectView }) {
  const host = useHost();
  // Booleans, not the machine row. `list` and `can` read the host snapshot, a
  // new object on every push. `<If>` keeps `<Shell>` until one of these flips,
  // so a push cannot unmount the terminal and open another.
  const local = computed(() => {
    const machine = host
      .list<MachineView>("machines")
      .find((item) => item.id === props.project.machineId);
    return machine?.kind === "primary" && !host.disconnected();
  });
  const canOpen = computed(() => host.can("projects.terminalOpen"));
  return (
    <View style={grow}>
      <If when={local() && canOpen()} else={<Unavailable local={local()} />}>
        <Shell projectId={props.project.id} />
      </If>
    </View>
  );
}

function Unavailable(props: { local: boolean }) {
  const title = props.local
    ? uiText("terminalUnsupported")
    : uiText("terminalUnavailable");
  const description = props.local
    ? uiText("terminalUnsupportedDetail")
    : uiText("terminalUnavailableDetail");
  return (
    <EmptyState
      size="page"
      width="narrow"
      status="empty"
      loading={null}
      error={null}
      empty={{ title, description }}
    />
  );
}

function Shell(props: { projectId: string }) {
  const host = useHost();
  const fonts = Fonts();
  const c = colors();
  const terminalId = signal<string | undefined>(undefined);
  const problem = signal("");
  const exited = signal(false);
  const attempt = signal(0);
  let term: TerminalRef | undefined;
  let pending = "";
  let cols = 0;
  let rows = 0;

  // `props.projectId` follows the project row through the host snapshot, so an
  // effect that reads it closes this terminal and opens another on every push.
  // The id string changes only when the project does.
  const projectId = computed(() => props.projectId);

  // The listener is registered before `follow` subscribes. A subscribe replays
  // output that already happened, and that replay has to find the listener.
  effect(() => {
    const id = terminalId();
    if (id === undefined) return;
    const target = `projects.terminals.${id}`;
    return host.onEvent(target, (event) => {
      if (event.name === "data" && typeof event.data === "string")
        term?.write(event.data);
      else if (event.name === "exit") exited.set(true);
    });
  });
  follow(() => {
    const id = terminalId();
    return id === undefined ? undefined : `projects.terminals.${id}`;
  });

  effect(() => {
    const id = projectId();
    attempt();
    let alive = true;
    cleanup(() => {
      alive = false;
      term?.reset();
      const id = untracked(terminalId);
      terminalId.set(undefined);
      if (id !== undefined)
        void host.call("projects", "terminalClose", { terminalId: id });
    });
    pending = "";
    exited.set(false);
    problem.set("");
    void host
      .call<{ terminalId: string }>("projects", "terminalOpen", {
        projectId: id,
        ...(cols >= 1 && rows >= 1 ? { cols, rows } : {}),
      })
      .then((opened) => {
        if (!alive) {
          void host.call("projects", "terminalClose", {
            terminalId: opened.terminalId,
          });
          return;
        }
        terminalId.set(opened.terminalId);
        term?.focus();
        const queued = pending;
        pending = "";
        if (queued !== "")
          void host.call("projects", "terminalInput", {
            terminalId: opened.terminalId,
            data: queued,
          });
        if (cols >= 1 && rows >= 1)
          void host.call("projects", "terminalResize", {
            terminalId: opened.terminalId,
            cols,
            rows,
          });
      })
      .catch((error: unknown) => {
        if (!alive) return;
        problem.set(error instanceof Error ? error.message : String(error));
      });
  });

  function send(data: string) {
    if (untracked(exited)) return;
    const id = untracked(terminalId);
    if (id === undefined) {
      pending += data;
      return;
    }
    void host.call("projects", "terminalInput", { terminalId: id, data });
  }

  function resize(nextCols: number, nextRows: number) {
    if (nextCols < 1 || nextRows < 1) return;
    cols = nextCols;
    rows = nextRows;
    const id = untracked(terminalId);
    if (id === undefined || untracked(exited)) return;
    void host.call("projects", "terminalResize", {
      terminalId: id,
      cols: nextCols,
      rows: nextRows,
    });
  }

  return (
    <View style={grow}>
      <If
        when={problem()}
        else={
          <View style={grow}>
            <Terminal
              ref={(node) => {
                term = node ?? undefined;
              }}
              fontFamily={monoFontFamily(fonts())}
              accessibilityLabel={uiText("terminalLabel")}
              cursorStyle={{ backgroundColor: c().ink }}
              onData={({ data }) => send(data)}
              onResize={({ cols: nextCols, rows: nextRows }) =>
                resize(nextCols, nextRows)
              }
              style={grow}
            />
            <If when={exited()}>
              <View
                style={{
                  ...row,
                  alignItems: "center",
                  justifyContent: "flex-end",
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                }}
              >
                <Button
                  label={uiText("terminalRestart")}
                  tone="ghost"
                  onPress={() => attempt.set(attempt() + 1)}
                />
              </View>
            </If>
          </View>
        }
      >
        <EmptyState
          size="page"
          width="narrow"
          status="error"
          loading={null}
          error={{
            title: uiText("terminalFailed"),
            description: problem(),
            tone: "quiet",
            retry: () => attempt.set(attempt() + 1),
          }}
          empty={{ title: uiText("terminalFailed") }}
        />
      </If>
    </View>
  );
}
