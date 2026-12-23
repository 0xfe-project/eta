import type {
  AutocompleteItem,
  AutocompleteProvider,
  AutocompleteSuggestions,
} from "@earendil-works/pi-tui";
import type { Locale } from "../../../config/types";
import type { SlashCommand } from "../../../extensions/types";
import type { CompletionItem } from "./completion";
import type { SkillList } from "./skills";
import { homedir } from "node:os";
import process from "node:process";
import {
  completionQuery,
  completionText,
  mentionItems,
  slashItems,
} from "./completion";
import { isAttachLine, pathSuggestions } from "./path-completion";

export interface CompletionContext {
  locale: () => Locale;
  completeCommand: (prefix: string) => SlashCommand[];
  skills: () => SkillList;
  skillSummary: (description: string, shadowed: string | undefined) => string;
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
    options?: { force?: boolean },
  ): Promise<AutocompleteSuggestions | null> {
    const before = [
      ...lines.slice(0, cursorLine),
      (lines[cursorLine] ?? "").slice(0, cursorCol),
    ].join("\n");
    if (isAttachLine(before))
      return options?.force
        ? pathSuggestions(before, {
            cwd: process.cwd(),
            home: homedir(),
            windows: process.platform === "win32",
          })
        : Promise.resolve(null);
    const query = completionQuery(before);
    if (query === undefined) return Promise.resolve(null);
    if (query.kind === "mention") {
      this.load();
    }
    const found: CompletionItem[] =
      query.kind === "slash"
        ? this.slash(query.query)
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

  private slash(query: string): CompletionItem[] {
    const skills = this.context.skills();
    skills.ensure();
    const escaped = query.startsWith("/");
    const wanted = escaped ? query.slice(1) : query;
    const items = slashItems(
      wanted,
      escaped ? [] : this.context.completeCommand(wanted),
      skills.all,
      (name) =>
        this.context.completeCommand(name).some((each) => each.name === name),
    );
    return escaped
      ? items.map((item) =>
          item.kind === "skill" ? { ...item, shadowed: true } : item,
        )
      : items;
  }

  private describe(item: CompletionItem): string | undefined {
    if (item.kind === "command")
      return item.command.summary[this.context.locale()];
    if (item.kind !== "skill") return undefined;
    return this.context.skillSummary(
      item.description,
      item.shadowed ? item.name : undefined,
    );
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
    const end =
      chosen?.kind === "command" || chosen?.kind === "skill"
        ? rest.replace(/^\S*\s?/, "")
        : rest;
    const next = [...lines];
    next[cursorLine] = line.slice(0, start) + text + end;
    return { lines: next, cursorLine, cursorCol: start + text.length };
  }

  private suggestion(item: CompletionItem, query: string): AutocompleteItem {
    const value = completionText(item).trimEnd();
    const description = this.describe(item);
    const suggestion: AutocompleteItem = {
      value,
      label: marked(value, query),
      ...(description === undefined ? {} : { description }),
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
