import type { TUI } from "@earendil-works/pi-tui";

export function areaRows(tui: TUI): number {
  return "areaRows" in tui && typeof tui.areaRows === "number"
    ? tui.areaRows
    : tui.terminal.rows;
}
