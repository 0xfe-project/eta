import { Buffer } from "node:buffer";
import process from "node:process";
import { getNativeClipboard } from "@earendil-works/pi-tui";

const ESC = "\u001B";
const BEL = "\u0007";

function sendOsc52(text: string): boolean {
  const sequence = `${ESC}]52;c;${Buffer.from(text, "utf8").toString("base64")}${BEL}`;
  const insideTmux = Boolean(process.env.TMUX);
  try {
    process.stdout.write(
      insideTmux
        ? `${ESC}Ptmux;${sequence.replaceAll(ESC, ESC + ESC)}${ESC}\\`
        : sequence,
    );
    return true;
  } catch {
    return false;
  }
}

async function setOnThisMachine(text: string): Promise<boolean> {
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) return false;
  try {
    const clipboard = getNativeClipboard();
    if (!clipboard?.setText) return false;
    await clipboard.setText(text);
    return true;
  } catch {
    return false;
  }
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const sent = sendOsc52(text);
  const set = await setOnThisMachine(text);
  return sent || set;
}
