import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions,
} from "@earendil-works/pi-tui";
import type { Locale } from "../../../config/types";
import type { SlashCommand } from "../../../extensions/types";
import type { CompletionItem } from "./completion";
import { completionQuery, completionText, mentionItems } from "./completion";

export interface CompletionContext {
  locale: () => Locale;
  completeCommand: (prefix: string) => SlashCommand[];
  members: () => readonly { id: string; name: string }[];
  loadFiles: () => Promise<readonly string[]>;
  refresh: () => void;
}

const BOLD = "\u001B[1m";
const NOT_BOLD = "\u001B[22m";

function marked(label: string, query: string): string {
  const at = label.toLowerCase().indexOf(query.toLowerCase());
  if (query === "" || at < 0) return label;
  const end = at + query.length;
  return `${label.slice(0, at)}${BOLD}${label.slice(at, end)}${NOT_BOLD}${label.slice(end)}`;
}

export class CompletionProvider implements AutocompleteProvider {
  readonly triggerCharacters = ["@"];
  private readonly context: CompletionContext;
  private readonly picked = new WeakMap<AutocompleteItem, CompletionItem>();
  private files: readonly string[] | undefined;
  private loading = false;
  private failed = false;

  constructor(context: CompletionContext) {
    this.context = context;
  }

  getSuggestions(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
  ): Promise<AutocompleteSuggestions | null> {
    const before = [
      ...lines.slice(0, cursorLine),
      (lines[cursorLine] ?? "").slice(0, cursorCol),
    ].join("\n");
    const query = completionQuery(before);
    if (query === undefined) return Promise.resolve(null);
    if (query.kind === "mention") {
      this.load();
    }
    const found: CompletionItem[] =
      query.kind === "slash"
        ? this.context
            .completeCommand(query.query)
            .map((command) => ({ kind: "command", command }))
        : mentionItems(query.query, {
            members: this.context.members(),
            locale: this.context.locale(),
            files: this.files,
          });
    if (found.length === 0) return Promise.resolve(null);
    return Promise.resolve({
      items: found.map((item) => this.suggestion(item, query.query)),
      prefix: before.slice(query.start),
    });
  }

  forgetFailure(before: string): void {
    if (completionQuery(before)?.kind !== "mention") this.failed = false;
  }

  applyCompletion(
    lines: string[],
    cursorLine: number,
    cursorCol: number,
    item: AutocompleteItem,
    prefix: string,
  ): { lines: string[]; cursorLine: number; cursorCol: number } {
    const line = lines[cursorLine] ?? "";
    const chosen = this.picked.get(item);
    const text = chosen === undefined ? item.value : completionText(chosen);
    const start = cursorCol - prefix.length;
    const rest = line.slice(cursorCol);
    const end = chosen?.kind === "command" ? rest.replace(/^\S*\s?/, "") : rest;
    const next = [...lines];
    next[cursorLine] = line.slice(0, start) + text + end;
    return { lines: next, cursorLine, cursorCol: start + text.length };
  }

  private suggestion(item: CompletionItem, query: string): AutocompleteItem {
    const value = completionText(item).trimEnd();
    const suggestion: AutocompleteItem = {
      value,
      label: marked(value, query),
      ...(item.kind === "command"
        ? { description: item.command.summary[this.context.locale()] }
        : {}),
    };
    this.picked.set(suggestion, item);
    return suggestion;
  }

  private load(): void {
    if (this.files !== undefined || this.loading || this.failed) return;
    this.loading = true;
    this.context.loadFiles().then(
      (files) => {
        this.loading = false;
        this.files = files;
        this.context.refresh();
      },
      () => {
        this.loading = false;
        this.failed = true;
      },
    );
  }
}
