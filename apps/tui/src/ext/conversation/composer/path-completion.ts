import type { AutocompleteSuggestions } from "@earendil-works/pi-tui";
import type { PathBase } from "./local-path";
import { readdir } from "node:fs/promises";
import { shownName } from "./attachments";
import { expandPath } from "./local-path";

const COMMAND = /^\/attach[^\S\n]+/;

export function isAttachLine(before: string): boolean {
  return COMMAND.test(before) && !before.includes("\n");
}

export async function pathSuggestions(
  before: string,
  base: PathBase,
): Promise<AutocompleteSuggestions | null> {
  const typed = before.replace(COMMAND, "").replace(/^["']/, "");
  const cut = Math.max(
    typed.lastIndexOf("/"),
    base.windows ? typed.lastIndexOf("\\") : -1,
  );
  const directory = typed.slice(0, cut + 1);
  const prefix = typed.slice(cut + 1);
  const entries = await readdir(expandPath(directory || ".", base), {
    withFileTypes: true,
  }).catch(() => []);
  const fold = (name: string) => (base.windows ? name.toLowerCase() : name);
  const items = entries
    .filter(
      (entry) =>
        fold(entry.name).startsWith(fold(prefix)) &&
        (prefix.startsWith(".") || !entry.name.startsWith(".")) &&
        shownName(entry.name) === entry.name,
    )
    .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ value: name, label: name }));
  return items.length === 0 ? null : { items, prefix };
}
