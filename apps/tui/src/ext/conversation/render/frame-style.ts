import type { Styles } from "../../../ui/styles";
import type { FrameStyle, SgrPair } from "../contract";
import { expandTabs } from "./text";

const MARK = "\u0000";

export function frameStyle(
  name: string,
  colour: string,
  styles: Styles,
): FrameStyle {
  const paint = styles.fg(colour);
  return {
    name: expandTabs(name)
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line !== "")
      .join(" "),
    border: pairOf(paint(MARK)),
    nameStyle: pairOf(styles.bold(paint(MARK))),
  };
}

function pairOf(painted: string): SgrPair {
  const at = painted.indexOf(MARK);
  return { open: painted.slice(0, at), close: painted.slice(at + 1) };
}
