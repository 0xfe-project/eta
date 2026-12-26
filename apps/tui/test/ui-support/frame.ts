import type { RenderedApp } from "./app";
import { flush, KEYS, realDelay } from "./render";

const FRAME_SETTLES_MS = 40;
const READING_MS = 900;
const DECIDING: ReadonlySet<string> = new Set([KEYS.enter, "y", "n"]);

export function afterReading<T extends Pick<RenderedApp, "press">>(r: T) {
  return {
    ...r,
    hasty: r.press,
    press: async (data: string) => {
      if (DECIDING.has(data)) await realDelay(READING_MS);
      await r.press(data);
    },
  };
}

export function waitingForFrames<T extends RenderedApp>(r: T): T {
  const press = async (data: string) => {
    await r.press(data);
    await realDelay(FRAME_SETTLES_MS);
    await flush();
  };
  return {
    ...r,
    press,
    type: async (text: string) => {
      for (const char of text) await press(char);
    },
  };
}
