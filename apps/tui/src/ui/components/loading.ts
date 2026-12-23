import type { Look } from "./look";

const QUIET_MS = 150;

export function quietAtFirst(
  look: Pick<Look, "tui">,
): (message: string | undefined) => string | undefined {
  let since: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (message) => {
    if (message === undefined) {
      since = undefined;
      clearTimeout(timer);
      return undefined;
    }
    since ??= Date.now();
    const left = since + QUIET_MS - Date.now();
    if (left <= 0) return message;
    clearTimeout(timer);
    timer = setTimeout(() => look.tui.requestRender(), left + 1);
    return "";
  };
}
