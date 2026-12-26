import type { ConnectionPhase } from "../../connection/types";
import type { LayerHandle, View } from "../../extensions/types";
import type { Followed, Takes } from "../components/layer-view";
import type { PhaseContext } from "./phases";
import { getKeybindings, truncateToWidth } from "@earendil-works/pi-tui";
import { LayerView } from "../components/layer-view";
import { Lines } from "../components/lines";
import { decisionGuard } from "../decision-guard";
import { letterStep } from "../keys";
import { isTyping } from "../typing";
import { AddressForm } from "./address-form";
import { Choices } from "./choices";
import { screenMessages } from "./messages";

export interface LostHostOptions {
  url: () => string;
  retryEveryMs: () => number | undefined;
  dismiss: () => void;
}

const connected = (phase: ConnectionPhase) => phase.name === "connected";

const isDigit = (data: string) => /^[1-9]$/.test(data);

export const choosesAmongThem = (data: string): boolean =>
  getKeybindings().matches(data, "tui.select.confirm") ||
  letterStep(data) !== undefined ||
  isDigit(data);

export class LostHost {
  focused = false;
  private form: AddressForm | undefined;
  private readonly choices: Choices;
  private readonly context: PhaseContext;
  private readonly options: LostHostOptions;

  constructor(context: PhaseContext, options: LostHostOptions) {
    this.context = context;
    this.options = options;
    const t = context.messages(screenMessages);
    this.choices = new Choices(
      () => [
        { label: t("choiceUseTemporary"), hint: t("choiceUseTemporaryHint") },
        { label: t("choiceChangeAddress") },
        { label: t("choiceQuit") },
      ],
      (index) => {
        if (index === 0)
          void context.controller.startTemporary({ persist: false });
        else if (index === 1) this.openForm();
        else context.quit();
      },
    );
  }

  get typing(): boolean {
    return this.form !== undefined;
  }

  get takes(): Takes {
    return this.typing ? "text" : "rows";
  }

  get count(): number {
    return this.choices.count;
  }

  choose(index: number): void {
    this.choices.choose(index);
  }

  follow(): Followed | undefined {
    if (this.typing) return undefined;
    const row = this.choices.markedRow();
    return { row, at: row };
  }

  status(): string | undefined {
    const t = this.context.messages(screenMessages);
    if (connected(this.context.controller.getState().phase))
      return t("connectedAgain");
    const every = this.options.retryEveryMs();
    return every === undefined
      ? undefined
      : t("retrying", { seconds: Math.ceil(every / 1_000) });
  }

  lines(width: number): string[] {
    if (this.form) {
      this.form.focused = this.focused;
      return this.form.lines(width);
    }
    return this.choices.lines(this.context.styles);
  }

  handleInput(data: string): void {
    if (this.form) this.form.handleInput(data);
    else this.choices.handleInput(data);
  }

  private openForm(): void {
    const { controller, styles, tui } = this.context;
    this.form = new AddressForm({
      controller,
      styles,
      t: this.context.messages(screenMessages),
      redraw: () => tui.requestRender(),
      initialUrl: this.options.url(),
      withToken: true,
      onBack: () => {
        this.form = undefined;
        if (connected(controller.getState().phase)) this.options.dismiss();
      },
    });
  }
}

export function lostHostLayer(
  context: PhaseContext,
  handle: LayerHandle,
  options: Omit<LostHostOptions, "dismiss"> & { closed: () => void },
): View & { typing: () => boolean } {
  const t = context.messages(screenMessages);
  const lost = new LostHost(context, { ...options, dismiss: handle.close });
  const guard = decisionGuard(context.tui);
  let lastDigit: string | undefined;
  let waiting = false;
  let passed: string | undefined;
  let closed = false;
  const redraw = () => context.tui.requestRender();
  const said = new Lines(() => {
    if (!lost.typing) {
      if (waiting && lastDigit !== undefined)
        return context.styles.muted(t("lostHeard", { key: lastDigit }));
      if (passed !== undefined)
        return context.styles.warning(t("lostPassed", { key: passed }));
    }
    const status = lost.status();
    return status === undefined ? [] : context.styles.warning(status);
  });
  const chooseByDigit = (digit: string) => {
    const waits = guard.takesLetter(
      () => {
        if (closed || connected(context.controller.getState().phase)) return;
        lastDigit = undefined;
        lost.choose(Number(digit) - 1);
        redraw();
      },
      () => {
        waiting = false;
        redraw();
      },
    );
    passed = waits ? undefined : lastDigit;
    lastDigit = waits ? digit : undefined;
    waiting = waits;
    redraw();
  };
  const layer = new LayerView(context, {
    title: () => `${t("unreachableTitle")}  ${options.url()}`,
    footer: () => (lost.typing ? "" : t("lostKeys")),
    body: () => [
      said,
      {
        takes: lost.takes,
        render: (width) => {
          lost.focused = layer.focused;
          return lost
            .lines(width)
            .map((line) => truncateToWidth(line, width, "…"));
        },
        follow: () => lost.follow(),
        invalidate: () => {},
      },
    ],
    onKey: (data) => {
      if (!lost.typing) {
        if (getKeybindings().matches(data, "tui.select.cancel"))
          return handle.close();
        if (isDigit(data) && Number(data) <= lost.count)
          return chooseByDigit(data);
        const navigates = letterStep(data) !== undefined;
        if (navigates) guard.claim();
        else if (choosesAmongThem(data) && !guard.takes()) return;
        passed =
          navigates || !isTyping(data) ? undefined : (lastDigit ?? passed);
        lastDigit = undefined;
      }
      lost.handleInput(data);
      redraw();
    },
  });
  layer.own(() => {
    closed = true;
    options.closed();
  });
  return Object.assign(layer, { typing: () => lost.typing });
}
