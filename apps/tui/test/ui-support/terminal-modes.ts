export interface TerminalModes {
  alternateScreen: boolean;
  mouse: boolean;
  bracketedPaste: boolean;
  cursorVisible: boolean;
  autowrap: boolean;
  extendedKeys: boolean;
  left: string;
}

const CONTROL = new RegExp(
  `${String.fromCharCode(27)}\\[([<>?])?([\\d;]*)([a-z])`,
  "gi",
);
const MOUSE_MODES = new Set(["1000", "1002", "1003"]);

export function terminalModes(written: string): TerminalModes {
  const set = new Set<string>(["25", "7"]);
  let kitty = 0;
  let modifyOtherKeys = false;
  let left = "";
  let lastLeave = -1;
  for (const match of written.matchAll(CONTROL)) {
    const [, prefix, params = "", final] = match;
    if (prefix === "?" && (final === "h" || final === "l"))
      for (const mode of params.split(";")) {
        if (final === "h") set.add(mode);
        else set.delete(mode);
        if (mode === "1049" && final === "l") lastLeave = match.index;
      }
    else if (final === "u" && prefix === ">") {
      if (params !== "4;0" && params !== "") kitty += 1;
    } else if (final === "u" && prefix === "<") kitty = Math.max(0, kitty - 1);
    else if (final === "m" && prefix === ">")
      modifyOtherKeys = params === "4;2";
  }
  if (lastLeave >= 0) left = written.slice(lastLeave);
  return {
    alternateScreen: set.has("1049"),
    mouse: [...MOUSE_MODES].some((mode) => set.has(mode)),
    bracketedPaste: set.has("2004"),
    cursorVisible: set.has("25"),
    autowrap: set.has("7"),
    extendedKeys: kitty > 0 || modifyOtherKeys,
    left,
  };
}

export const RESTORED: Omit<TerminalModes, "left"> = {
  alternateScreen: false,
  mouse: false,
  bracketedPaste: false,
  cursorVisible: true,
  autowrap: true,
  extendedKeys: false,
};
