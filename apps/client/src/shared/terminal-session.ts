import type { ProjectTerminalData } from "@eta/client-contracts";

/**
 * The terminal this app last showed for each project, so leaving the tab and coming back attaches
 * to the same one. A new run of the app has none and takes the project's newest open terminal.
 */
export const shownTerminals = new Map<string, string>();

export type TerminalEnded =
  | { reason: "exit"; code: number | null }
  | { reason: "gone" };

/**
 * What an emulator sends back on its own when the output asks it something: device attributes
 * (`ESC [ ? 62 ; 22 c`), a cursor or status report (`ESC [ 24 ; 80 R`, `ESC [ 0 n`), a mode or
 * window report, an OSC or DCS answer. Drawing kept output again asks the same questions again
 * (tmux, htop and vim ask at start), and the shell must not get the answers a second time as keys.
 */
const TERMINAL_REPLY =
  // eslint-disable-next-line no-control-regex -- escape sequences are what it matches
  /^(?:\x1B\[[?>=]?[\d;]*\$?[cnRty]|\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)|\x1BP[^\x1B]*\x1B\\)+$/;

/** How long after drawing kept output a reply is taken for one to that output. */
export const REPLAY_ANSWERS_MS = 500;

/** Return true if `data` is an emulator auto-reply triggered by replaying kept output. */
export function isTerminalReplayAnswer(
  data: string,
  replayedAt: number,
  now = Date.now(),
): boolean {
  return now - replayedAt < REPLAY_ANSWERS_MS && TERMINAL_REPLY.test(data);
}

/**
 * Pick an open terminal from `terminalList`, preferring `preferredId` when it is still open.
 * Exited terminals (`open: false`) are ignored so a fresh shell can be opened instead.
 */
export function selectOpenTerminalId(
  terminals: readonly { terminalId: string; open: boolean }[],
  preferredId?: string,
): string | undefined {
  const open = terminals.filter((each) => each.open);
  if (preferredId !== undefined) {
    const preferred = open.find((each) => each.terminalId === preferredId);
    if (preferred !== undefined) return preferred.terminalId;
  }
  return open[0]?.terminalId;
}

/** Slice a terminal output chunk to only the unseen portion after `shown`. */
export function sliceTerminalData(
  data: ProjectTerminalData,
  shown: number,
): { text: string; nextShown: number } | undefined {
  if (data.end <= shown) return undefined;
  const start = data.end - data.text.length;
  return {
    text: data.text.slice(Math.max(0, shown - start)),
    nextShown: data.end,
  };
}

/** Build optional terminal size params when both dimensions are positive. */
export function terminalSizeParams(
  cols: number,
  rows: number,
): { cols: number; rows: number } | Record<string, never> {
  return cols >= 1 && rows >= 1 ? { cols, rows } : {};
}

/** Type guard for `projects.terminals.<id>` `data` event payloads. */
export function isTerminalEventData(
  data: unknown,
): data is ProjectTerminalData {
  if (typeof data !== "object" || data === null) return false;
  const candidate = data as Partial<ProjectTerminalData>;
  return (
    typeof candidate.text === "string" && typeof candidate.end === "number"
  );
}
