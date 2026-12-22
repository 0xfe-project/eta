import type { RenderedApp } from "./app";
import { flush, realDelay } from "./render";

const FRAME_SETTLES_MS = 40;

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
