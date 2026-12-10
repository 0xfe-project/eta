import type { ScrollProps } from "nsh";
import { Scroll, split } from "nsh";

/** Vertical scroll container for `src/next/` views. */
export function NextScroll(props: ScrollProps) {
  const [own, rest] = split(props, ["children"]);
  return <Scroll {...rest}>{own.children}</Scroll>;
}
