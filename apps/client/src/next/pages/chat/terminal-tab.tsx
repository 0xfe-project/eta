import type {
  MachineView,
  ProjectResults,
  ProjectTerminalData,
  ProjectView,
} from "@eta/client-contracts";
import type { TerminalRef } from "nsh/base";
import type { TerminalEnded } from "../../../shared/terminal-session";
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Terminal } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import {
  isTerminalEventData,
  isTerminalReplayAnswer,
  selectOpenTerminalId,
  shownTerminals,
  sliceTerminalData,
  terminalSizeParams,
} from "../../../shared/terminal-session";
import {
  colors,
  focusRing,
  Fonts,
  grow,
  monoFontFamily,
  nextElevation,
  row,
} from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { NextChromeText, NextText } from "../../ui";

const terminalMinHeight = 240;

function EmbeddedShell(props: { projectId: string }) {
  const host = useHost();
  const fonts = Fonts();
  const c = colors();
  const text = useText();
  const terminalId = signal<string | undefined>(undefined);
  const problem = signal("");
  const ended = signal<TerminalEnded | undefined>(undefined);
  /** Bumped to start over: `fresh` opens a new shell instead of finding one. */
  const attempt = signal({ fresh: false });
  let term: TerminalRef | undefined;
  let pending = "";
  let cols = 0;
  let rows = 0;
  let shown = 0;
  let held: ProjectTerminalData[] | undefined;
  let attaches = 0;
  let replayedAt = Number.NEGATIVE_INFINITY;

  const draw = (data: ProjectTerminalData) => {
    const sliced = sliceTerminalData(data, shown);
    if (!sliced) return;
    term?.write(sliced.text);
    shown = sliced.nextShown;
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
        const queued = held ?? [];
        held = undefined;
        term?.reset();
        shown = 0;
        replayedAt = Date.now();
        draw({ text: replay.text, end: replay.end });
        for (const chunk of queued) draw(chunk);
        ended.set(
          replay.open ? undefined : { reason: "exit", code: replay.code },
        );
        if (pending && replay.open) {
          const input = pending;
          pending = "";
          void host.call("projects", "terminalInput", {
            terminalId: id,
            data: input,
          });
        } else if (!replay.open) {
          pending = "";
        }
      })
      .catch(() => {
        if (mine !== attaches || untracked(terminalId) !== id) return;
        held = undefined;
        if (shownTerminals.get(props.projectId) === id)
          shownTerminals.delete(props.projectId);
        ended.set({ reason: "gone" });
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
        if (!isTerminalEventData(ev.data)) return;
        if (held !== undefined) held.push(ev.data);
        else draw(ev.data);
      } else if (ev.name === "exit") {
        const code = (ev.data as { code?: number | null } | null)?.code;
        ended.set({ reason: "exit", code: code ?? null });
      } else if (ev.name === "reattach") {
        attach(id);
      }
    });
    cleanup(unsub);
  });

  // Back from a lost connection: the events of the gap are gone, what the shell kept is not.
  let wasOpen = untracked(() => host.state().status === "open");
  effect(() => {
    const open = host.state().status === "open";
    const back = open && !wasOpen;
    wasOpen = open;
    const id = untracked(terminalId);
    if (back && id !== undefined) untracked(() => attach(id));
  });

  effect(() => {
    const { fresh } = attempt();
    const pid = props.projectId;
    let active = true;
    cleanup(() => {
      active = false;
      attaches += 1;
      held = undefined;
      terminalId.set(undefined);
    });
    pending = "";
    problem.set("");
    ended.set(undefined);

    const find = async (): Promise<string> => {
      if (!fresh) {
        const list = await host.call<ProjectResults["terminalList"]>(
          "projects",
          "terminalList",
          { projectId: pid },
        );
        const existing = selectOpenTerminalId(
          list.terminals,
          shownTerminals.get(pid),
        );
        if (existing !== undefined) return existing;
      }
      const opened = await host.call<ProjectResults["terminalOpen"]>(
        "projects",
        "terminalOpen",
        {
          projectId: pid,
          ...terminalSizeParams(cols, rows),
        },
      );
      return opened.terminalId;
    };

    void find()
      .then((id) => {
        if (!active) return;
        shownTerminals.set(pid, id);
        term?.reset();
        shown = 0;
        terminalId.set(id);
        attach(id);
        term?.focus();
        if (pending) {
          const input = pending;
          pending = "";
          void host.call("projects", "terminalInput", {
            terminalId: id,
            data: input,
          });
        }
        if (cols >= 1 && rows >= 1) {
          void host.call(
            "projects",
            "terminalResize",
            {
              terminalId: id,
              cols,
              rows,
            },
            { silent: true },
          );
        }
      })
      .catch((cause: unknown) => {
        if (!active) return;
        problem.set(cause instanceof Error ? cause.message : String(cause));
      });
  });

  const endedText = (end: TerminalEnded) => {
    if (end.reason === "gone") return uiText("terminalGone");
    return end.code === null
      ? uiText("terminalExitedPlain")
      : uiText("terminalExited", { code: end.code });
  };

  return (
    <View
      testID="next-terminal-shell"
      style={{
        ...grow,
        minHeight: terminalMinHeight,
        backgroundColor: nextElevation(c()).recessed,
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
          if (untracked(ended) !== undefined) return;
          if (isTerminalReplayAnswer(data, replayedAt)) return;
          const id = untracked(terminalId);
          if (!id) {
            pending += data;
            return;
          }
          void host.call("projects", "terminalInput", {
            terminalId: id,
            data,
          });
        }}
        onResize={({ cols: nextCols, rows: nextRows }) => {
          if (nextCols < 1 || nextRows < 1) return;
          cols = nextCols;
          rows = nextRows;
          const id = untracked(terminalId);
          if (id && untracked(ended) === undefined) {
            void host.call(
              "projects",
              "terminalResize",
              {
                terminalId: id,
                cols: nextCols,
                rows: nextRows,
              },
              { silent: true },
            );
          }
        }}
        style={{ ...grow, backgroundColor: nextElevation(c()).recessed }}
      />
      <If when={ended()}>
        {(end) => (
          <View
            testID="next-terminal-ended"
            style={{
              ...row,
              alignItems: "center",
              justifyContent: "space-between",
              gap: space[8],
              paddingTop: space[8],
              borderTopWidth: border.hair,
              borderColor: c().border,
            }}
          >
            <NextText variant="small" tone="muted" style={{ flex: 1 }}>
              {endedText(end())}
            </NextText>
            <View
              testID="next-terminal-restart"
              role="button"
              accessibilityLabel={uiText("terminalRestart")}
              onPress={() => attempt.set({ fresh: true })}
              hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...nextElevation(c()).cardStyle,
                paddingHorizontal: space[12],
                paddingVertical: space[4],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="small" tone="ink" weight={weight.medium}>
                  {uiText("terminalRestart")}
                </NextText>
              </NextChromeText>
            </View>
          </View>
        )}
      </If>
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

  const projectId = computed(() => props.project?.id);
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
    <View
      testID="next-tab-terminal"
      style={{
        ...grow,
        backgroundColor: nextElevation(c()).recessed,
        gap: space[8],
      }}
    >
      <If
        when={props.project && supported() && online()}
        else={
          <View
            testID="next-terminal-placeholder"
            style={{
              minHeight: terminalMinHeight,
              backgroundColor: nextElevation(c()).recessed,
              paddingVertical: space[8],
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
        <EmbeddedShell projectId={projectId()!} />
      </If>
    </View>
  );
}
