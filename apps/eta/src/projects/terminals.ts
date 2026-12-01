/**
 * A person's shell in a project directory, on the project's machine.
 *
 * A person opens it. It is not a session tool and not a one-shot command: keys go in with
 * `terminalInput`, and what the shell prints is an event on `projects.terminals.<id>` (`data` is
 * `{ text, end }`, `exit` is `{ code }` once the process has gone). The section `status` says
 * whether it is still open.
 *
 * The shell runs on the project's machine: this host's own (`TerminalSet` here) or a daemon's
 * (the same `TerminalSet` there, asked over the link, which tells its output back as
 * notifications). Either way it belongs to that machine, not to a client: a client that goes away
 * leaves it running, and one that comes back lists the project's terminals and attaches, which
 * hands over what the shell kept of its output. `end` (characters since the shell started) is how
 * a client joins that to the events that follow without drawing anything twice.
 *
 * When this host stops, its own shells end with it. A daemon's go on, and are found again when
 * the host is back. When a daemon's link comes back, its terminals' targets are told `reattach`:
 * what they printed while it was down never came, and attaching again draws it.
 *
 * An SSH machine is refused: that link runs a whole script at a time and has no PTY.
 */
import type {
  DaemonTerminalNotices,
  MachineTerminal,
} from "@eta/client-contracts";
import type { WindowsPtyLoader } from "@eta/daemon";
import type { WireService } from "@eta/server";
import type { MachineHub, MachineLink } from "../machines/hub";
import type { MachineRecord } from "../machines/store";
import type { ProjectRecord } from "./store";
import { TerminalSet } from "@eta/daemon";

export interface TerminalReplayView {
  text: string;
  end: number;
  open: boolean;
  code: number | null;
}

interface Known {
  machineId: string;
  projectId: string;
  open: boolean;
  code: number | null;
  off: () => void;
}

const targetOf = (terminalId: string): string =>
  `projects.terminals.${terminalId}`;

export class ProjectTerminals {
  readonly #wire: WireService;
  readonly #hub: MachineHub;
  readonly #machine: (id: string) => MachineRecord | undefined;
  readonly #local: TerminalSet;
  readonly #known = new Map<string, Known>();
  readonly #offs: (() => void)[] = [];
  #disposed = false;

  constructor(options: {
    wire: WireService;
    hub: MachineHub;
    machine: (id: string) => MachineRecord | undefined;
    windowsPty?: WindowsPtyLoader | undefined;
  }) {
    this.#wire = options.wire;
    this.#hub = options.hub;
    this.#machine = options.machine;
    this.#local = new TerminalSet({
      onData: (id, text, end) => this.#data(id, text, end),
      onExit: (id, code) => this.#exited(id, code),
      windowsPty: options.windowsPty,
    });
    this.#offs.push(this.#hub.onReady((link) => this.#listen(link)));
  }

  async open(
    project: ProjectRecord,
    size: { cols: number; rows: number },
  ): Promise<{ terminalId: string }> {
    const machine = this.#machineOf(project);
    const args = { tag: project.id, cwd: project.path, ...size };
    const info =
      machine.kind === "primary"
        ? await this.#local.open(args)
        : await this.#link(machine).daemon("terminalOpen", args);
    this.#learn(info, machine.id);
    return { terminalId: info.terminalId };
  }

  /** The project's terminals on its machine, newest first. */
  async list(
    project: ProjectRecord,
  ): Promise<{ terminals: MachineTerminal[] }> {
    const machine = this.#machineOf(project);
    const terminals =
      machine.kind === "primary"
        ? this.#local.list(project.id)
        : (
            await this.#link(machine).daemon("terminalList", {
              tag: project.id,
            })
          ).terminals;
    for (const info of terminals) this.#learn(info, machine.id);
    // What this host knew of the project there and the machine does not have any more.
    const there = new Set(terminals.map((info) => info.terminalId));
    for (const [id, known] of this.#known) {
      if (
        known.projectId === project.id &&
        known.machineId === machine.id &&
        !there.has(id)
      )
        this.#forget(id);
    }
    return { terminals };
  }

  /** What the terminal kept of its output; an error when it is not there any more. */
  async attach(terminalId: string): Promise<TerminalReplayView> {
    const known = this.#knownOf(terminalId);
    const machine = this.#machine(known.machineId);
    const replay =
      machine === undefined
        ? undefined
        : machine.kind === "primary"
          ? this.#local.attach(terminalId)
          : ((await this.#link(machine).daemon("terminalAttach", {
              terminalId,
            })) ?? undefined);
    if (replay === undefined) {
      this.#forget(terminalId);
      throw new Error("that terminal has ended");
    }
    if (known.open !== replay.open) {
      known.open = replay.open;
      known.code = replay.code;
      this.#wire.pushNow(targetOf(terminalId));
    }
    return replay;
  }

  async input(terminalId: string, data: string): Promise<{ ok: boolean }> {
    const known = this.#known.get(terminalId);
    if (known === undefined) return { ok: false };
    const machine = this.#machine(known.machineId);
    if (machine === undefined) return { ok: false };
    if (machine.kind === "primary") return this.#local.input(terminalId, data);
    return await this.#link(machine).daemon("terminalInput", {
      terminalId,
      data,
    });
  }

  async resize(
    terminalId: string,
    cols: number,
    rows: number,
  ): Promise<{ ok: boolean }> {
    const known = this.#known.get(terminalId);
    if (known === undefined) return { ok: false };
    const machine = this.#machine(known.machineId);
    if (machine === undefined) return { ok: false };
    if (machine.kind === "primary")
      return this.#local.resize(terminalId, cols, rows);
    return await this.#link(machine).daemon("terminalResize", {
      terminalId,
      cols,
      rows,
    });
  }

  /** End the shell. False when it was not open. */
  async close(terminalId: string): Promise<{ closed: boolean }> {
    const known = this.#known.get(terminalId);
    if (known === undefined) return { closed: false };
    const machine = this.#machine(known.machineId);
    let closed = false;
    if (machine?.kind === "primary")
      closed = this.#local.close(terminalId).closed;
    else if (machine !== undefined) {
      closed = (
        await this.#link(machine).daemon("terminalClose", { terminalId })
      ).closed;
    }
    this.#forget(terminalId);
    return { closed };
  }

  /** This host is going: its own shells end with it. A daemon's are the daemon's. */
  dispose(): void {
    this.#disposed = true;
    this.#local.dispose();
    for (const off of this.#offs.splice(0)) off();
    for (const id of [...this.#known.keys()]) this.#forget(id);
  }

  #machineOf(project: ProjectRecord): MachineRecord {
    if (this.#disposed) throw new Error("terminals are closed");
    const machine = this.#machine(project.machineId);
    if (machine === undefined) throw new Error("no such machine");
    if (machine.kind !== "primary" && machine.kind !== "daemon")
      throw new Error(`${machine.name} has no terminal`);
    return machine;
  }

  #link(machine: MachineRecord): MachineLink {
    const link = this.#hub.link(machine.id);
    if (link === undefined)
      throw new Error(`${machine.name} is ${machine.status}`);
    return link;
  }

  #knownOf(terminalId: string): Known {
    const known = this.#known.get(terminalId);
    if (known === undefined) throw new Error("that terminal has ended");
    return known;
  }

  /** A terminal this host has heard of: give it a target, or bring the one it has up to date. */
  #learn(info: MachineTerminal, machineId: string): void {
    const existing = this.#known.get(info.terminalId);
    if (existing !== undefined) {
      if (existing.open !== info.open) {
        existing.open = info.open;
        existing.code = info.code;
        this.#wire.pushNow(targetOf(info.terminalId));
      }
      return;
    }
    const known: Known = {
      machineId,
      projectId: info.tag,
      open: info.open,
      code: info.code,
      off: () => undefined,
    };
    known.off = this.#wire.stateOf(targetOf(info.terminalId), {
      project: () => ({
        sections: { status: { open: known.open, code: known.code } },
        revisions: { status: known.open ? "open" : `exit:${known.code}` },
      }),
    });
    this.#known.set(info.terminalId, known);
  }

  #forget(terminalId: string): void {
    const known = this.#known.get(terminalId);
    if (known === undefined) return;
    this.#known.delete(terminalId);
    known.off();
    this.#wire.forget(targetOf(terminalId));
  }

  #data(terminalId: string, text: string, end: number): void {
    if (this.#disposed || !this.#known.has(terminalId)) return;
    this.#wire.event(targetOf(terminalId), "data", { text, end });
  }

  #exited(terminalId: string, code: number | null): void {
    const known = this.#known.get(terminalId);
    if (known === undefined || this.#disposed) return;
    known.open = false;
    known.code = code;
    this.#wire.event(targetOf(terminalId), "exit", { code });
    this.#wire.pushNow(targetOf(terminalId));
  }

  /** A daemon's link came up: hear its terminals, and have whoever watches one catch up. */
  #listen(link: MachineLink): void {
    const notices = <M extends keyof DaemonTerminalNotices>(
      method: M,
      handle: (params: DaemonTerminalNotices[M]) => void,
    ) =>
      link.peer.onNotify(method, (raw) =>
        handle(raw as DaemonTerminalNotices[M]),
      );
    const mine = (terminalId: string) =>
      this.#known.get(terminalId)?.machineId === link.machineId;
    notices("terminal.data", ({ terminalId, text, end }) => {
      if (mine(terminalId)) this.#data(terminalId, text, end);
    });
    notices("terminal.exit", ({ terminalId, code }) => {
      if (mine(terminalId)) this.#exited(terminalId, code);
    });
    for (const [id, known] of this.#known) {
      if (known.machineId === link.machineId)
        this.#wire.event(targetOf(id), "reattach", null);
    }
  }
}
