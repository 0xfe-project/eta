import type {
  MachineView,
  ProjectResults,
  ProjectTerminalData,
  ProjectView,
} from "@eta/client-contracts";
import type { TerminalRef } from "nsh/base";
import { cleanup, computed, effect, signal, untracked, View } from "nsh";
import { Terminal } from "nsh/base";
import {
  Button,
  colors,
  Fonts,
  grow,
  Label,
  monoFontFamily,
  row,
} from "../../../components";
import { EmptyState } from "../../../components/empty-state";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";

/**
 * The shell in a project's directory, on the project's machine: this computer's host, or a
 * daemon's. Keys go straight to one PTY (`terminalInput`); there is no command to submit.
 *
 * Nothing starts until this tab is open. The shell is the machine's, not this view's: leaving the
 * tab, closing the app or losing the connection leaves it running, and coming back attaches to it
 * again (`terminalList`, `terminalAttach`) and draws what it kept. The view is NSH's `Terminal`
 * (web and native); it draws the shell's own bytes.
 */
export function ProjectTerminal(props: { project: ProjectView }) {
  const host = useHost();
  // Strings and booleans, not the machine row: `list` reads the host snapshot, a new object on
  // every push, and `<If>` keeps `<Shell>` only until one of these flips.
  const machine = computed(() =>
    host
      .list<MachineView>("machines")
      .find((item) => item.id === props.project.machineId),
  );
  const kind = computed(() => machine()?.kind);
  const name = computed(() => machine()?.name ?? "");
  const online = computed(
    () => kind() === "primary" || machine()?.status === "online",
  );
  const canOpen = computed(() => host.can("projects.terminalOpen"));
  const projectId = computed(() => props.project.id);
  return (
    <View style={grow}>
      <If
        when={canOpen() && (kind() === "primary" || kind() === "daemon")}
        else={<Unavailable supported={canOpen()} />}
      >
        <If when={online()} else={<Offline name={name()} />}>
          <Shell projectId={projectId()} />
        </If>
      </If>
    </View>
  );
}

function Unavailable(props: { supported: boolean }) {
  return (
    <EmptyState
      size="page"
      width="narrow"
      status="empty"
      loading={null}
      error={null}
      empty={{
        title: props.supported
          ? uiText("terminalUnavailable")
          : uiText("terminalUnsupported"),
        description: props.supported
          ? uiText("terminalUnavailableDetail")
          : uiText("terminalUnsupportedDetail"),
      }}
    />
  );
}

function Offline(props: { name: string }) {
  return (
    <EmptyState
      size="page"
      width="narrow"
      status="empty"
      loading={null}
      error={null}
      empty={{
        title: uiText("terminalOffline", { name: props.name }),
        description: uiText("terminalOfflineDetail"),
      }}
    />
  );
}

/**
 * The terminal this app last showed for each project, so leaving the tab and coming back attaches
 * to the same one. A new run of the app has none and takes the project's newest open terminal.
 */
const shownTerminals = new Map<string, string>();

type Ended = { reason: "exit"; code: number | null } | { reason: "gone" };

/**
 * What an emulator sends back on its own when the output asks it something: device attributes
 * (`ESC [ ? 62 ; 22 c`), a cursor or status report (`ESC [ 24 ; 80 R`, `ESC [ 0 n`), a mode or
 * window report, an OSC or DCS answer. Drawing kept output again asks the same questions again
 * (tmux, htop and vim ask at start), and the shell must not get the answers a second time as keys.
 */
const REPLY =
  // eslint-disable-next-line no-control-regex -- escape sequences are what it matches
  /^(?:\x1B\[[?>=]?[\d;]*\$?[cnRty]|\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)|\x1BP[^\x1B]*\x1B\\)+$/;
/** How long after drawing kept output a reply is taken for one to that output. */
const REPLAY_ANSWERS_MS = 500;

function Shell(props: { projectId: string }) {
  const host = useHost();
  const fonts = Fonts();
  const c = colors();
  const terminalId = signal<string | undefined>(undefined);
  const problem = signal("");
  const ended = signal<Ended | undefined>(undefined);
  /** Bumped to start over: `fresh` opens a new shell instead of finding one. */
  const attempt = signal({ fresh: false });
  let term: TerminalRef | undefined;
  /** Keys typed before there was a shell to send them to. */
  let pending = "";
  let cols = 0;
  let rows = 0;
  /** How far into the shell's output the screen has drawn (`ProjectTerminalData.end`). */
  let shown = 0;
  /** Events that came while an attach was on its way, drawn after what it brings. */
  let held: ProjectTerminalData[] | undefined;
  /** Each attach has a number; an answer to an older one is dropped. */
  let attaches = 0;
  /** Until when the emulator's replies are to kept output drawn again, not to the shell. */
  let replayedAt = Number.NEGATIVE_INFINITY;
  /** What the shell called its window (`ESC ] 0 ;`), shown above the screen. */
  const title = signal("");

  const draw = (data: ProjectTerminalData) => {
    if (data.end <= shown) return;
    const start = data.end - data.text.length;
    term?.write(data.text.slice(Math.max(0, shown - start)));
    shown = data.end;
  };

  /** Draw the terminal again from what it kept, then whatever came meanwhile. */
  const attach = (id: string) => {
    const mine = ++attaches;
    held ??= [];
    void host
      .call<ProjectResults["terminalAttach"]>("projects", "terminalAttach", {
        terminalId: id,
      })
      .then((replay) => {
        if (mine !== attaches || untracked(terminalId) !== id) return;
        const waiting = held ?? [];
        held = undefined;
        term?.reset();
        title.set("");
        shown = 0;
        replayedAt = Date.now();
        draw({ text: replay.text, end: replay.end });
        for (const data of waiting) draw(data);
        ended.set(
          replay.open ? undefined : { reason: "exit", code: replay.code },
        );
      })
      .catch(() => {
        if (mine !== attaches || untracked(terminalId) !== id) return;
        held = undefined;
        // Its machine started again since: the shell is gone, and the screen shows what it was.
        if (shownTerminals.get(props.projectId) === id)
          shownTerminals.delete(props.projectId);
        ended.set({ reason: "gone" });
      });
  };

  // The listener is registered before `follow` subscribes: a subscribe replays the target's
  // recent events, and they are dropped by `end` like any other already drawn.
  effect(() => {
    const id = terminalId();
    if (id === undefined) return;
    return host.onEvent(`projects.terminals.${id}`, (event) => {
      if (event.name === "data") {
        const data = event.data as ProjectTerminalData;
        if (typeof data?.text !== "string" || typeof data.end !== "number")
          return;
        if (held !== undefined) held.push(data);
        else draw(data);
      } else if (event.name === "exit") {
        const code = (event.data as { code?: number | null } | null)?.code;
        ended.set({ reason: "exit", code: code ?? null });
      } else if (event.name === "reattach") {
        // A daemon's link was down: what it printed meanwhile never came as events.
        attach(id);
      }
    });
  });
  follow(() => {
    const id = terminalId();
    return id === undefined ? undefined : `projects.terminals.${id}`;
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
    const projectId = props.projectId;
    let alive = true;
    cleanup(() => {
      // Leaving the tab leaves the shell running; only this view of it goes.
      alive = false;
      attaches += 1;
      held = undefined;
      terminalId.set(undefined);
    });
    pending = "";
    problem.set("");
    ended.set(undefined);
    const size = cols >= 1 && rows >= 1 ? { cols, rows } : {};
    const find = async (): Promise<string> => {
      const known = fresh ? undefined : shownTerminals.get(projectId);
      if (known !== undefined) return known;
      if (!fresh) {
        const { terminals } = await host.call<ProjectResults["terminalList"]>(
          "projects",
          "terminalList",
          { projectId },
        );
        const running = terminals.find((each) => each.open);
        if (running !== undefined) return running.terminalId;
      }
      const opened = await host.call<ProjectResults["terminalOpen"]>(
        "projects",
        "terminalOpen",
        { projectId, ...size },
      );
      return opened.terminalId;
    };
    void find()
      .then((id) => {
        if (!alive) return;
        shownTerminals.set(projectId, id);
        term?.reset();
        shown = 0;
        terminalId.set(id);
        attach(id);
        term?.focus();
        const queued = pending;
        pending = "";
        if (queued !== "")
          void host.call("projects", "terminalInput", {
            terminalId: id,
            data: queued,
          });
        if (cols >= 1 && rows >= 1)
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
      })
      .catch((error: unknown) => {
        if (!alive) return;
        problem.set(error instanceof Error ? error.message : String(error));
      });
  });

  function send(data: string) {
    if (untracked(ended) !== undefined) return;
    if (Date.now() - replayedAt < REPLAY_ANSWERS_MS && REPLY.test(data)) return;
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
    if (id === undefined || untracked(ended) !== undefined) return;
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

  const endedText = () => {
    const end = ended();
    if (end === undefined) return "";
    if (end.reason === "gone") return uiText("terminalGone");
    return end.code === null
      ? uiText("terminalExitedPlain")
      : uiText("terminalExited", { code: end.code });
  };

  return (
    <View style={grow}>
      <If
        when={problem()}
        else={
          <View style={grow}>
            <If when={title()}>
              <View
                style={{
                  ...row,
                  paddingHorizontal: space[12],
                  paddingTop: space[8],
                }}
              >
                <Label variant="small" tone="muted" lines={1}>
                  {title()}
                </Label>
              </View>
            </If>
            {/* Room around the text, as the file list has: the cells do not touch the panel's edge. */}
            <View
              style={{
                ...grow,
                minHeight: 0,
                paddingHorizontal: space[12],
                paddingTop: space[8],
              }}
            >
              <Terminal
                ref={(node) => {
                  term = node ?? undefined;
                }}
                fontFamily={monoFontFamily(fonts())}
                accessibilityLabel={uiText("terminalLabel")}
                scrollback={5000}
                cursorStyle={{ backgroundColor: c().ink }}
                onData={({ data }) => send(data)}
                onTitleChange={({ title: next }) => title.set(next)}
                onResize={({ cols: nextCols, rows: nextRows }) =>
                  resize(nextCols, nextRows)
                }
                style={grow}
              />
            </View>
            <If when={ended()}>
              <View
                style={{
                  ...row,
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: space[8],
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                  borderTopWidth: 1,
                  borderColor: c().border,
                }}
              >
                <Label variant="small" tone="muted">
                  {endedText()}
                </Label>
                <Button
                  label={uiText("terminalRestart")}
                  tone="ghost"
                  onPress={() => attempt.set({ fresh: true })}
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
            retry: () => attempt.set({ fresh: false }),
          }}
          empty={{ title: uiText("terminalFailed") }}
        />
      </If>
    </View>
  );
}
