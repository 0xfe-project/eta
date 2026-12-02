/** Reading what a short command prints, for the commands of `eta-host` the TUI runs and waits on. */
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/** Reads a stream to its end, decoded, handing over each piece. Never throws. */
export async function collect(
  stream: Readable | null,
  into: (text: string) => void,
): Promise<void> {
  if (stream === null) return;
  const decoder = new StringDecoder("utf8");
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const tail = decoder.end();
      if (tail !== "") into(tail);
      resolve();
    };
    stream.on("data", (chunk: Uint8Array | string) => {
      const text = decoder.write(chunk);
      if (text !== "") into(text);
    });
    stream.once("end", finish);
    stream.once("close", finish);
    stream.once("error", finish);
  });
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
