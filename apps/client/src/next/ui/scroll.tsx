import type { ScrollProps } from "nsh";
import { Scroll, split } from "nsh";
import { onWindows } from "../../app/platform";

/** Vertical scroll container for `src/next/` views (using nsh's native `smoothWheel` on Windows). */
export function NextScroll(props: ScrollProps) {
  const [own, rest] = split(props, ["children", "smoothWheel"]);
  if (props.horizontal) {
    return (
      <Scroll {...rest} smoothWheel={own.smoothWheel}>
        {own.children}
      </Scroll>
    );
  }
  return (
    <Scroll {...rest} smoothWheel={own.smoothWheel ?? onWindows}>
      {own.children}
    </Scroll>
  );
}
