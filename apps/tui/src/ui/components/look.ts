import type { ShellContext } from "../../extensions/types";

export type Look = Pick<ShellContext, "tui" | "styles" | "messages">;
