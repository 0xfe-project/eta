import type { ConnectionController } from "../../connection/types";
import type { Translate } from "../../i18n/messages";
import type { Styles } from "../styles";
import type { screenMessages } from "./messages";
import { getKeybindings, Input, truncateToWidth } from "@earendil-works/pi-tui";

type Field = "address" | "token";

export interface AddressFormOptions {
  controller: ConnectionController;
  styles: Styles;
  t: Translate<keyof (typeof screenMessages)["en"]>;
  initialUrl: string;
  initialToken?: string;
  withToken?: boolean;
  startAt?: Field;
  autoSubmit?: boolean;
  onBack?: () => void;
  redraw: () => void;
}

const CURSOR_MOVES = [
  "tui.editor.cursorLeft",
  "tui.editor.cursorRight",
  "tui.editor.cursorWordLeft",
  "tui.editor.cursorWordRight",
  "tui.editor.cursorLineStart",
  "tui.editor.cursorLineEnd",
] as const;
const PASTE_START = "\u001B[200~";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const stars = (value: string) =>
  "*".repeat([...graphemes.segment(value)].length);

function fieldInput(value: string): Input {
  const input = new Input({ prompt: "" });
  input.setValue(value);
  return input;
}

export class AddressForm {
  focused = false;
  private readonly fields: Record<Field, Input>;
  private focus: Field;
  private showToken: boolean;
  private error: string | undefined;
  private checking = false;
  private readonly options: AddressFormOptions;

  constructor(options: AddressFormOptions) {
    this.options = options;
    this.fields = {
      address: fieldInput(options.initialUrl),
      token: fieldInput(options.initialToken ?? ""),
    };
    this.focus = options.startAt ?? "address";
    this.showToken = options.withToken ?? false;
    if (options.autoSubmit) void this.submit();
  }

  handleInput(data: string): void {
    if (this.checking) return;
    const keys = getKeybindings();
    if (keys.matches(data, "tui.input.submit")) void this.submit();
    else if (keys.matches(data, "tui.select.cancel")) this.options.onBack?.();
    else if (keys.matches(data, "tui.input.tab")) this.switchField();
    else if (!CURSOR_MOVES.some((move) => keys.matches(data, move)))
      this.fields[this.focus].handleInput(
        data.startsWith(PASTE_START) ? data.replaceAll("\n", " ") : data,
      );
  }

  lines(width: number): string[] {
    const { styles, t } = this.options;
    const url = this.fields.address.getValue();
    return [
      this.line("address", t("addressLabel"), width),
      ...(this.showToken ? [this.line("token", t("tokenLabel"), width)] : []),
      "",
      this.checking
        ? styles.muted(t("checking", { url }))
        : this.error !== undefined
          ? styles.error(this.error)
          : styles.muted(
              t(this.options.onBack ? "addressHelp" : "addressHelpNoBack"),
            ),
    ];
  }

  private line(field: Field, label: string, width: number): string {
    const { styles } = this.options;
    const focused = this.focus === field && !this.checking;
    const prompt = (focused ? styles.accent : styles.muted)(`${label}: `);
    const value = this.fields[field].getValue();
    if (!focused)
      return truncateToWidth(
        `${prompt}${field === "token" ? stars(value) : value}`,
        width,
        "…",
      );
    const drawn =
      field === "token" ? fieldInput(stars(value)) : this.fields[field];
    drawn.focused = this.focused;
    const room = Math.max(1, width - label.length - 2);
    return `${prompt}${drawn.render(room)[0] ?? ""}`;
  }

  private switchField(): void {
    if (this.showToken)
      this.focus = this.focus === "address" ? "token" : "address";
  }

  private askToken(url: string): void {
    this.fields.address.setValue(url);
    this.showToken = true;
    this.focus = "token";
  }

  private async submit(): Promise<void> {
    const { controller, t, redraw } = this.options;
    this.checking = true;
    this.error = undefined;
    redraw();
    const token = this.fields.token.getValue();
    const given = this.showToken && token !== "" ? token : undefined;
    const check = await controller.checkAddress(
      this.fields.address.getValue(),
      given,
    );
    this.checking = false;
    switch (check.result) {
      case "ok":
        redraw();
        await controller.connectResident(
          given === undefined
            ? { url: check.url }
            : { url: check.url, token: given },
        );
        return;
      case "needs-token":
        if (this.showToken) this.error = t("needsToken");
        this.askToken(check.url);
        break;
      case "bad-token":
        this.error = t("badToken");
        this.askToken(check.url);
        break;
      case "unreachable":
        this.error = t("unreachableAddress", { url: check.url });
        this.focus = "address";
        break;
      case "invalid":
        this.error = t("invalidAddress");
        this.focus = "address";
    }
    redraw();
  }
}
