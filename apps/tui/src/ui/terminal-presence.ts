import type { NotifySetting } from "../config/types";
import process from "node:process";
import { isReport } from "./reports";
import { truncateToWidth } from "./text-width";
import { throughTmux } from "./tmux";

const FOCUS_IN = "\u001B[I";
const FOCUS_OUT = "\u001B[O";
const FOCUS_REPORTS_ON = "\u001B[?1004h";
const FOCUS_REPORTS_OFF = "\u001B[?1004l";
const SAVE_TITLE = "\u001B[22;0t";
const RESTORE_TITLE = "\u001B[23;0t";
const BELL = "\u0007";
const NOTICE_COLUMNS = 100;
const QUIET_AFTER_KEY_MS = 10_000;
const CONTROLS = /\p{Cc}+/gu;

export interface PresenceTerminal {
  write: (data: string) => void;
  setTitle: (title: string) => void;
}

type Focus = "unknown" | "focused" | "blurred";

function desktopNotice(message: string): string {
  const text = truncateToWidth(message.replace(CONTROLS, " "), NOTICE_COLUMNS);
  const sequence = `\u001B]9;${text}${BELL}`;
  return process.env.TMUX ? throughTmux(sequence) : sequence;
}

export class TerminalPresence {
  private title = "eta";
  private notify: NotifySetting = "off";
  private focus: Focus = "unknown";
  private keyAt = Number.NEGATIVE_INFINITY;
  private entered = false;
  private mouse = false;
  private asked = false;
  private readonly terminal: PresenceTerminal;

  constructor(terminal: PresenceTerminal) {
    this.terminal = terminal;
  }

  enter(mouse: boolean): void {
    this.entered = true;
    this.mouse = mouse;
    this.terminal.write(SAVE_TITLE);
    this.terminal.setTitle(this.title);
    this.followFocus();
  }

  leave(): void {
    if (!this.entered) return;
    this.entered = false;
    this.giveUpFocusReports();
    this.terminal.setTitle("");
    this.terminal.write(RESTORE_TITLE);
  }

  giveUpFocusReports(): void {
    if (!this.asked) return;
    this.asked = false;
    this.terminal.write(FOCUS_REPORTS_OFF);
  }

  setTitle(title: string): void {
    if (title === this.title) return;
    this.title = title;
    if (this.entered) this.terminal.setTitle(title);
  }

  setNotify(notify: NotifySetting): void {
    this.notify = notify;
    this.followFocus();
  }

  hear(data: string): boolean {
    if (data === FOCUS_IN || data === FOCUS_OUT) {
      this.focus = data === FOCUS_IN ? "focused" : "blurred";
      return true;
    }
    if (!isReport(data)) this.keyPressed();
    return false;
  }

  alert(message: string): void {
    if (!this.entered || this.inFront()) return;
    if (this.notify === "bell") this.terminal.write(BELL);
    else if (this.notify === "desktop" && this.focus === "blurred")
      this.terminal.write(desktopNotice(message));
  }

  private keyPressed(): void {
    this.keyAt = performance.now();
    if (this.focus === "blurred") this.focus = "focused";
  }

  private inFront(): boolean {
    if (this.focus !== "unknown") return this.focus === "focused";
    return performance.now() - this.keyAt < QUIET_AFTER_KEY_MS;
  }

  private followFocus(): void {
    if (!this.entered || this.mouse) return;
    if (this.notify === "off") {
      this.giveUpFocusReports();
      this.focus = "unknown";
    } else if (!this.asked) {
      this.asked = true;
      this.terminal.write(FOCUS_REPORTS_ON);
    }
  }
}
