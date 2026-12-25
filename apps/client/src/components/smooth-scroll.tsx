import type { ScrollProps } from "nsh";
import { Scroll, split } from "nsh";
import { onWindows } from "../app/platform";

/**
 * A vertical `Scroll` whose mouse wheel glides on Windows via nsh's native
 * `smoothWheel`. It takes every prop of `Scroll` and enables `smoothWheel`
 * by default for vertical scroll areas on Windows. Use it for every vertical
 * scroll area; a horizontal one stays a `Scroll`.
 */
export function SmoothScroll(props: ScrollProps) {
  // `split`, not a destructure: `rest` keeps the getters of `props`, so a
  // style that reads a signal (a menu's `maxHeight`, a layout's margin) is
  // followed as it changes rather than frozen at its first value.
  const [own, rest] = split(props, ["children", "smoothWheel"]);
  return (
    <Scroll
      {...rest}
      smoothWheel={own.smoothWheel ?? (!props.horizontal && onWindows)}
    >
      {own.children}
    </Scroll>
  );
}
