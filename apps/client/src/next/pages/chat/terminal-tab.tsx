import type {
  MachineView,
  ProjectResults,
  ProjectTerminalData,
  ProjectView,
} from "@eta/client-contracts";
import type { TerminalRef } from "nsh/base";
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Terminal } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import {
  colors,
  Fonts,
  grow,
  monoFontFamily,
  row,
} from "../../../shared/theme";
import { radius, space } from "../../../shared/tokens";
import { NextText } from "../../ui";

const shownTerminals = new Map<string, string>();
const terminalMinHeight = 240;

const REPLY =
  // eslint-disable-next-line no-control-regex -- escape sequences
  /^(?:\x1B\[[?>=]?[\d;]*\$?[cnRty]|\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)|\x1BP[^\x1B]*\x1B\\)+$/;
const REPLAY_ANSWERS_MS = 500;

function EmbeddedShell(props: { projectId: string }) {
  const host = useHost();
  const fonts = Fonts();
  const c = colors();
  const text = useText();
  const terminalId = signal<string | undefined>(undefined);
  const problem = signal("");
  let term: TerminalRef | undefined;
  let pending = "";
  let cols = 0;
  let rows = 0;
  let shown = 0;
  let held: ProjectTerminalData[] | undefined;
  let attaches = 0;
  let replayedAt = Number.NEGATIVE_INFINITY;

  const draw = (data: ProjectTerminalData) => {
    if (data.end <= shown) return;
    const start = data.end - data.text.length;
    term?.write(data.text.slice(Math.max(0, shown - start)));
    shown = data.end;
  };

  const attach = (id: string) => {
    const mine = ++attaches;
    held ??= [];
    void host
      .call<ProjectResults["terminalAttach"]>("projects", "terminalAttach", {
        terminalId: id,
      })
      .then((replay) => {
        if (mine !== attaches || untracked(terminalId) !== id) return;
        term?.reset();
        shown = 0;
        if (replay.text) {
          replayedAt = Date.now();
          term?.write(replay.text);
          shown = replay.end;
        }
        const queued = held ?? [];
        held = undefined;
        for (const chunk of queued) draw(chunk);
        if (pending) {
          const input = pending;
          pending = "";
          void host.call("projects", "terminalInput", {
            terminalId: id,
            text: input,
          });
        }
      })
      .catch((cause: unknown) => {
        if (mine !== attaches) return;
        problem.set(cause instanceof Error ? cause.message : String(cause));
      });
  };

  const target = computed(() =>
    terminalId() ? `projects.terminals.${terminalId()}` : undefined,
  );
  follow(target);

  effect(() => {
    const id = terminalId();
    if (!id) return;
    const unsub = host.onEvent(`projects.terminals.${id}`, (ev) => {
      if (ev.name === "data") {
        const data = ev.data as ProjectTerminalData;
        if (held) held.push(data);
        else draw(data);
      }
    });
    cleanup(unsub);
  });

  effect(() => {
    const pid = props.projectId;
    let active = true;
    cleanup(() => {
      active = false;
    });
    problem.set("");
    void host
      .call<ProjectResults["terminalList"]>("projects", "terminalList", {
        projectId: pid,
      })
      .then(async (list) => {
        if (!active) return;
        const preferred = shownTerminals.get(pid);
        const existing =
          list.terminals.find((t) => t.terminalId === preferred) ??
          list.terminals[0];
        if (existing) {
          shownTerminals.set(pid, existing.terminalId);
          terminalId.set(existing.terminalId);
          attach(existing.terminalId);
          return;
        }
        const opened = await host.call<ProjectResults["terminalOpen"]>(
          "projects",
          "terminalOpen",
          {
            projectId: pid,
            ...(cols > 0 && rows > 0 ? { cols, rows } : {}),
          },
        );
        if (!active) return;
        shownTerminals.set(pid, opened.terminalId);
        terminalId.set(opened.terminalId);
        attach(opened.terminalId);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        problem.set(cause instanceof Error ? cause.message : String(cause));
      });
  });

  return (
    <View
      style={{
        ...grow,
        minHeight: terminalMinHeight,
        borderRadius: radius.lg,
        backgroundColor: c().canvas,
        padding: space[8],
        overflow: "hidden",
      }}
    >
      <If when={problem()}>
        {(err) => (
          <View style={{ ...row, paddingBottom: space[8] }}>
            <NextText variant="caption" tone="red">
              {err()}
            </NextText>
          </View>
        )}
      </If>
      <Terminal
        ref={(node) => {
          term = node ?? undefined;
        }}
        fontFamily={monoFontFamily(fonts())}
        accessibilityLabel={text("nextTerminal")}
        scrollback={5000}
        cursorStyle={{ backgroundColor: c().ink }}
        onData={({ data }) => {
          if (Date.now() - replayedAt < REPLAY_ANSWERS_MS && REPLY.test(data))
            return;
          const id = untracked(terminalId);
          if (!id) {
            pending += data;
            return;
          }
          void host.call("projects", "terminalInput", {
            terminalId: id,
            text: data,
          });
        }}
        onResize={({ cols: nextCols, rows: nextRows }) => {
          cols = nextCols;
          rows = nextRows;
          const id = untracked(terminalId);
          if (id) {
            void host.call("projects", "terminalResize", {
              terminalId: id,
              cols: nextCols,
              rows: nextRows,
            });
          }
        }}
        style={{ ...grow, backgroundColor: c().canvas }}
      />
    </View>
  );
}

/**
 * Right-sidebar Terminal tab: clean embedded terminal pane for the project's machine.
 */
export function NextTerminalTab(props: { project?: ProjectView }) {
  const host = useHost();
  const c = colors();
  const text = useText();

  const machine = computed(() =>
    props.project
      ? host
          .list<MachineView>("machines")
          .find((item) => item.id === props.project!.machineId)
      : undefined,
  );
  const canOpen = computed(() => host.can("projects.terminalOpen"));
  const supported = computed(
    () =>
      canOpen() &&
      (machine()?.kind === "primary" || machine()?.kind === "daemon"),
  );
  const online = computed(
    () => machine()?.kind === "primary" || machine()?.status === "online",
  );

  return (
    <View testID="next-tab-terminal" style={{ ...grow, gap: space[8] }}>
      <If
        when={props.project && supported() && online()}
        else={
          <View
            style={{
              minHeight: terminalMinHeight,
              borderRadius: radius.lg,
              backgroundColor: c().canvas,
              padding: space[12],
              gap: space[8],
            }}
          >
            <NextText variant="caption" tone="mutedInk" mono>
              {props.project?.path ? `$ cd ${props.project.path}` : "$ _"}
            </NextText>
            <NextText variant="caption" tone="muted">
              {!props.project
                ? text("nextNoProject")
                : !supported()
                  ? text("nextTerminalUnavailable")
                  : text("nextTerminalOffline")}
            </NextText>
          </View>
        }
      >
        <EmbeddedShell projectId={props.project!.id} />
      </If>
    </View>
  );
}
