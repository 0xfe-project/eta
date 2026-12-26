import type {
  ComposerHost,
  Written,
} from "../../ext/conversation/composer/editor";
import type { Registry } from "../../extensions/registry";
import type { ShellContext, View } from "../../extensions/types";
import {
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../config/keys";
import { ComposerEditor } from "../../ext/conversation/composer/editor";
import { runCommandLine } from "../../extensions/command-line";
import { hostHas } from "../../extensions/host-ops";
import { areaRows } from "../components/area";
import { splashLine, splashLogo } from "../splash";
import { SPLASH_LOGO_ROWS, splashLogoFits } from "../splash-size";
import { shellMessages } from "./messages";

const INPUT_ROWS = 3;
const LOGO_HEADER_ROWS = SPLASH_LOGO_ROWS + 1;
const LINE_HEADER_ROWS = 1;
const HINT_GAP = 2;
type Header = "logo" | "line" | "none";

interface HomeLayout {
  header: Header;
  below: "hints" | "menu" | "nothing";
  hintRows: number;
  menuRows: number;
}

const HEADER_ROWS: Record<Header, number> = {
  logo: LOGO_HEADER_ROWS,
  line: LINE_HEADER_ROWS,
  none: 0,
};

function homeLayout({
  columns,
  mainRows,
  hintCounts,
  inputRows,
  menuRows,
}: {
  columns: number;
  mainRows: number;
  hintCounts: readonly number[];
  inputRows: number;
  menuRows: number;
}): HomeLayout {
  const fits = (header: Header, belowRows: number) =>
    HEADER_ROWS[header] + inputRows + belowRows <= mainRows;
  const headerBeside = (belowRows: number): Header =>
    splashLogoFits(columns) && fits("logo", belowRows)
      ? "logo"
      : fits("line", belowRows)
        ? "line"
        : "none";
  if (menuRows > 0) {
    const header = headerBeside(menuRows);
    const left = mainRows - HEADER_ROWS[header] - inputRows;
    return {
      header,
      below: "menu",
      hintRows: 0,
      menuRows: Math.max(1, Math.min(menuRows, left)),
    };
  }
  const header = headerBeside(0);
  const hintRows = hintCounts.find((count) => fits(header, count)) ?? 0;
  return {
    header,
    below: hintRows > 0 ? "hints" : "nothing",
    hintRows,
    menuRows: 0,
  };
}

interface Hint {
  name: string;
  text: string;
}

export interface HomeOptions {
  ctx: ShellContext;
  registry: Registry;
  version: string;
  host: () => { url: string; temporary: boolean };
  previous?: Home | undefined;
}

class HomeInput extends ComposerEditor {
  override handleInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.clearDraft();
      return;
    }
    super.handleInput(data);
  }
}

export class Home implements View {
  private readonly editor: HomeInput;
  private readonly options: HomeOptions;

  constructor(options: HomeOptions) {
    this.options = options;
    const { ctx, registry } = options;
    const startConversation = (message: Written) => {
      this.editor.place(message);
      const command = registry.command("new");
      if (!command?.startWith)
        return ctx.notify(ctx.messages(shellMessages)("noConversation"));
      const needed = [...command.requiredOps, "conversations.send"];
      if (needed.every((op) => hostHas(ctx, op, command.name)))
        command.startWith(ctx, message);
    };
    const host: ComposerHost = {
      keybindings: () => ctx.config.keybindings,
      locale: () => ctx.locale,
      hint: () => ctx.messages(shellMessages)("homeHint"),
      completeCommand: (prefix) => registry.complete(prefix),
      members: () => [],
      loadFiles: () => Promise.resolve([]),
      replying: () => false,
      send: ({ written }) => {
        startConversation(written);
        return Promise.resolve({ delivered: true });
      },
      command: (line) => runCommandLine(line, registry, ctx),
      stop: () => {},
      hintWhile: () => {},
      ready: () => true,
      panel: () => ctx.selectPinnedTab(),
      recall: () => false,
      dropFile: () => {},
      moreFiles: () => "",
      filesLine: () => "",
    };
    this.editor =
      options.previous?.editor ?? new HomeInput(ctx.tui, ctx.styles, host);
    this.editor.host = host;
  }

  get focused(): boolean {
    return this.editor.focused;
  }

  set focused(focused: boolean) {
    this.editor.focused = focused;
  }

  get capturesViewportInput(): boolean {
    return this.editor.capturesViewportInput;
  }

  handleInput(data: string): void {
    this.editor.handleInput(data);
  }

  holdsText(): boolean {
    return this.editor.getText() !== "";
  }

  clearText(): boolean {
    return this.editor.clearDraft();
  }

  takesOnlyTyping(): boolean {
    return true;
  }

  inputEmpty(): boolean {
    return this.editor.getText() === "";
  }

  reset(): void {
    this.editor.clearDraft();
  }

  invalidate(): void {
    this.editor.invalidate();
  }

  dispose(): void {}

  render(width: number): string[] {
    const { ctx, version, host } = this.options;
    const { styles } = ctx;
    const t = ctx.messages(shellMessages);
    const rows = areaRows(ctx.tui);
    const drawn = this.editor.render(width);
    const rules = drawn.map((line) =>
      stripTerminalSequences(line).startsWith("─"),
    );
    const menuStart = this.editor.isShowingAutocomplete()
      ? rules.lastIndexOf(true) + 1
      : drawn.length;
    const input = drawn.slice(0, menuStart);
    const menu = drawn.slice(menuStart);
    const { base, more } = this.hints();
    const hints = [...base, ...more];
    const layout = homeLayout({
      columns: width,
      mainRows: rows,
      hintCounts: [hints.length, base.length],
      inputRows: Math.max(INPUT_ROWS, input.length),
      menuRows: menu.length,
    });
    const { url, temporary } = host();
    const header =
      layout.header === "logo"
        ? [
            ...splashLogo(
              styles,
              ctx.config.theme,
              {
                version,
                details: [
                  styles.muted(
                    t(temporary ? "hostLineTemporary" : "hostLine", { url }),
                  ),
                ],
                compactDetail: url,
              },
              width,
            ),
            "",
          ]
        : layout.header === "line"
          ? [splashLine(styles, version, url, width)]
          : [];
    const below =
      layout.below === "menu"
        ? windowed(menu, layout.menuRows)
        : layout.below === "hints"
          ? this.drawHints(hints.slice(0, layout.hintRows), width)
          : [];
    return [...header, ...input, ...below];
  }

  private hints(): { base: Hint[]; more: Hint[] } {
    const { ctx, registry } = this.options;
    const t = ctx.messages(shellMessages);
    const hints = [
      ["new", t("hintNew")] as const,
      ["help", t("hintHelp")] as const,
    ].flatMap(([name, text]) =>
      registry.command(name) ? [{ name: `/${name}`, text }] : [],
    );
    const panelKey = ctx.config.keybindings["panel.open"][0];
    if (panelKey !== undefined && registry.pinnedTabs.length > 0)
      hints.push({ name: formatKeyBinding(panelKey), text: t("hintPending") });
    const more: Hint[] = [];
    for (const [action, text] of [
      ["palette.open", t("hintGoTo")],
      ["help.keys", t("hintKeys")],
    ] as const) {
      const binding = ctx.config.keybindings[action][0];
      if (binding !== undefined && registry.command("help"))
        more.push({ name: formatKeyBinding(binding), text });
    }
    return { base: hints, more };
  }

  private drawHints(hints: readonly Hint[], width: number): string[] {
    const { styles } = this.options.ctx;
    const names =
      Math.max(0, ...hints.map((hint) => visibleWidth(hint.name))) + HINT_GAP;
    return hints.map(({ name, text }) =>
      truncateToWidth(
        `${styles.accent(name)}${" ".repeat(names - visibleWidth(name))}${styles.muted(text)}`,
        width,
        "…",
      ),
    );
  }
}

function windowed(menu: readonly string[], rows: number): string[] {
  if (menu.length <= rows) return [...menu];
  const selected = menu.findIndex((line) =>
    stripTerminalSequences(line).startsWith("❯"),
  );
  const start = Math.max(
    0,
    Math.min(selected - Math.floor(rows / 2), menu.length - rows),
  );
  return menu.slice(start, start + rows);
}
