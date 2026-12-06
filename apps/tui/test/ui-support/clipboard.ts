import { Buffer } from "node:buffer";
import process from "node:process";
import { afterEach, vi } from "xmas:test";

// eslint-disable-next-line no-control-regex
const OSC52 = /\u001B\]52;c;([^\u0007]*)\u0007/g;

let savedTmux: string | undefined;
let tmuxStubbed = false;

afterEach(() => {
  if (!tmuxStubbed) return;
  tmuxStubbed = false;
  if (savedTmux === undefined) delete process.env.TMUX;
  else process.env.TMUX = savedTmux;
});

/**
 * The texts put on the terminal's clipboard from now on: the OSC 52 sequences written to stdout,
 * decoded, outside tmux. Nothing reaches the real stdout meanwhile. Undo with
 * `vi.restoreAllMocks()`.
 */
export function clipboardCopies(): string[] {
  if (!tmuxStubbed) {
    savedTmux = process.env.TMUX;
    tmuxStubbed = true;
  }
  process.env.TMUX = "";
  const copies: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((data: unknown) => {
    for (const [, base64] of String(data).matchAll(OSC52))
      copies.push(Buffer.from(base64!, "base64").toString("utf8"));
    return true;
  });
  return copies;
}
