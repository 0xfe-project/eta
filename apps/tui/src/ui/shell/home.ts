import type { KeyBinding } from "../../config/types";
import type { ComposerHost } from "../../ext/conversation/composer/editor";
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
import { areaRows } from "../components/area";
import { splashLine, splashLogo } from "../splash";
import { SPLASH_LOGO_ROWS, splashLogoFits } from "../splash-size";
import { shellMessages } from "./messages";

const INPUT_ROWS = 3;
const LOGO_HEADER_ROWS = SPLASH_LOGO_ROWS + 1;
const LINE_HEADER_ROWS = 1;
const HINT_GAP = 2;
const PASTE_START = "\u001B[200~";
const ARROW_KEYS: Record<string, string> = {
  left: "←",
  right: "→",
  up: "↑",
  down: "↓",
};

function hintKey(binding: KeyBinding): string {
  return formatKeyBinding({
    ...binding,
    key: ARROW_KEYS[binding.key] ?? binding.key,
  });
}

type Header = "logo" | "line" | "none";

interface HomeLayout {
  header: Header;
  below: "hints" | "menu" | "nothing";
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
  hintRows,
  inputRows,
  menuRows,
}: {
  columns: number;
  mainRows: number;
  hintRows: number;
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
      menuRows: Math.max(1, Math.min(menuRows, left)),
    };
  }
  const header = headerBeside(0);
  return {
    header,
    below: fits(header, hintRows) ? "hints" : "nothing",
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
}

class CommandInput extends ComposerEditor {
  override handleInput(data: string): void {
    if (matchesKey(data, "escape")) {
      this.setText("");
      return;
    }
    super.handleInput(
      data.startsWith(PASTE_START) ? data.replaceAll("\n", " ") : data,
    );
  }
}

export class Home implements View {
  private readonly editor: CommandInput;
  private readonly options: HomeOptions;

  constructor(options: HomeOptions) {
    this.options = options;
    const { ctx, registry } = options;
    const notCommand = () =>
      ctx.notify(ctx.messages(shellMessages)("noConversation"));
    const host: ComposerHost = {
      keybindings: () => ctx.config.keybindings,
      locale: () => ctx.locale,
      hint: () => " ",
      completeCommand: (prefix) => registry.complete(prefix),
      members: () => [],
      loadFiles: () => Promise.resolve([]),
      replying: () => false,
      send: notCommand,
      command: (line) => void runCommandLine(line, registry, ctx),
      stop: () => {},
      panel: () => ctx.selectPinnedTab(),
      recall: () => false,
      dropFile: () => {},
      filesLine: () => "",
    };
    this.editor = new CommandInput(ctx.tui, ctx.styles, host);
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

  reset(): void {
    this.editor.setText("");
  }

  invalidate(): void {
    this.editor.invalidate();
  }

  dispose(): void {
    this.editor.setText("");
  }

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
    const hints = this.hints();
    const layout = homeLayout({
      columns: width,
      mainRows: rows,
      hintRows: hints.length,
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
          ? this.drawHints(hints, width)
          : [];
    return [...header, ...input, ...below];
  }

  private hints(): Hint[] {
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
      hints.push({ name: hintKey(panelKey), text: t("hintPending") });
    return hints;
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
