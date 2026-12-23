import type { Theme } from "../../config/types";
import type {
  ConnectionController,
  ConnectionPhase,
} from "../../connection/types";
import type { View } from "../../extensions/types";
import type { Translate } from "../../i18n/messages";
import type { Look } from "../components/look";
import type { Styles } from "../styles";
import type { AddressFormOptions } from "./address-form";
import type { Choice } from "./choices";
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { ViewBase } from "../../extensions/view";
import { areaRows } from "../components/area";
import { Spinner } from "../components/spinner";
import { isReport } from "../reports";
import { splash } from "../splash";
import { AddressForm } from "./address-form";
import { Choices } from "./choices";
import { LostHost } from "./lost-host";
import { screenMessages } from "./messages";

export type PhaseScreenView = View & { holds?: () => boolean };

type PhaseName = ConnectionPhase["name"];
type PhaseOf<N extends PhaseName> = Extract<ConnectionPhase, { name: N }>;
type StartingPhase = PhaseOf<
  "idle" | "connecting" | "starting-temporary" | "stopped"
>;

export interface PhaseContext extends Look {
  controller: ConnectionController;
  theme: () => Theme;
  platform: NodeJS.Platform;
  version: string;
  quit: () => void;
  released: () => void;
}

type FormOptions = Omit<
  AddressFormOptions,
  "controller" | "styles" | "t" | "redraw"
>;

const PADDING = 2;
const TAIL_LINES = 20;
const BOX_PADDING = 4;

type T = Translate<keyof (typeof screenMessages)["en"]>;

interface Screen {
  lines: (width: number, rows: number) => string[];
  key?: (data: string) => void;
  focus?: (focused: boolean) => void;
  lists?: () => boolean;
  dispose?: () => void;
  holds?: () => boolean;
}

class PhaseView extends ViewBase {
  private readonly context: PhaseContext;
  private readonly screen: Screen;

  constructor(context: PhaseContext, screen: Screen) {
    super(context.tui);
    this.context = context;
    this.screen = screen;
    if (screen.dispose) this.own(screen.dispose);
  }

  takesKey(data: string): boolean {
    return !isReport(data);
  }

  takesListKeys(): boolean {
    return this.screen.lists?.() === true;
  }

  choosesNothing(): boolean {
    return this.screen.key === undefined;
  }

  handleInput(data: string): void {
    this.screen.key?.(data);
  }

  holds(): boolean {
    return this.screen.holds?.() ?? false;
  }

  override render(width: number): string[] {
    this.screen.focus?.(this.focused);
    return this.screen.lines(width, areaRows(this.context.tui));
  }
}

function padded(body: readonly string[], width: number): string[] {
  const inner = Math.max(1, width - PADDING * 2);
  const indent = " ".repeat(PADDING);
  return [
    "",
    ...body.flatMap((line) =>
      line === ""
        ? [""]
        : wrapTextWithAnsi(line, inner).map((part) => `${indent}${part}`),
    ),
  ];
}

function centred(
  block: readonly string[],
  width: number,
  rows: number,
): string[] {
  const wide = Math.max(0, ...block.map((line) => visibleWidth(line)));
  const indent = " ".repeat(Math.max(0, Math.floor((width - wide) / 2)));
  const above = Math.max(0, Math.floor((rows - block.length) / 2));
  return [
    ...Array.from<string>({ length: above }).fill(""),
    ...block.map((line) => (line === "" ? "" : `${indent}${line}`)),
  ];
}

function centre(line: string, wide: number): string {
  return `${" ".repeat(Math.max(0, Math.floor((wide - visibleWidth(line)) / 2)))}${line}`;
}

function outputTail(styles: Styles, output: string, width: number): string[] {
  const inner = Math.max(1, width - PADDING * 2 - 4);
  const indent = " ".repeat(PADDING);
  const rule = "─".repeat(inner + 2);
  const rows = output
    .replace(/\s+$/, "")
    .split(/\r?\n/)
    .slice(-TAIL_LINES)
    .map((line) => {
      const cut = truncateToWidth(line, inner, "…");
      const fill = " ".repeat(Math.max(0, inner - visibleWidth(cut)));
      return `${indent}${styles.border("│")} ${styles.muted(cut)}${fill} ${styles.border("│")}`;
    });
  return [
    `${indent}${styles.border(`┌${rule}┐`)}`,
    ...rows,
    `${indent}${styles.border(`└${rule}┘`)}`,
  ];
}

function withChoices(
  choices: Choices,
  t: T,
  styles: Styles,
  count: number,
): string[] {
  return [
    ...choices.lines(styles),
    "",
    styles.muted(t("choicesHelp", { count })),
  ];
}

function startingStatus(phase: StartingPhase, t: T): string {
  switch (phase.name) {
    case "idle":
      return t("starting");
    case "connecting":
      return phase.temporary
        ? t("connectingTemporary", { url: phase.url })
        : t("connecting", { url: phase.url });
    case "starting-temporary":
      return t("startingTemporary");
    case "stopped":
      return t("stopped");
  }
}

function startingOf(phase: ConnectionPhase): StartingPhase {
  return phase.name === "connected" || phase.name === "reconnecting"
    ? { name: "connecting", url: phase.url, temporary: phase.temporary }
    : (phase as StartingPhase);
}

class Form {
  private form: AddressForm | undefined;
  private readonly make: () => AddressForm;

  constructor(make: () => AddressForm) {
    this.make = make;
  }

  get current(): AddressForm | undefined {
    return this.form;
  }

  open(): void {
    this.form = this.make();
  }

  close(): void {
    this.form = undefined;
  }

  focus(focused: boolean): void {
    if (this.form) this.form.focused = focused;
  }
}

function formScreen(
  form: Form,
  choices: Choices,
  head: (width: number) => string[],
  tail: () => string[],
): Screen {
  return {
    lines: (width) => [
      ...head(width),
      ...padded(
        form.current ? form.current.lines(width - PADDING * 2) : tail(),
        width,
      ).slice(1),
    ],
    key: (data) =>
      form.current ? form.current.handleInput(data) : choices.handleInput(data),
    focus: (focused) => form.focus(focused),
    lists: () => form.current === undefined,
  };
}

export function createPhaseView<N extends PhaseName>(
  context: PhaseContext,
  first: PhaseOf<N>,
  current: () => ConnectionPhase,
): PhaseScreenView {
  const { controller, styles } = context;
  const t = context.messages(screenMessages);
  const name: PhaseName = first.name;
  const phase = <M extends PhaseName>() => current() as PhaseOf<M>;
  const redraw = () => context.tui.requestRender();
  const title = (text: string) => [styles.bold(text), ""];
  const red = (text: string) => styles.bold(styles.error(text));
  const newForm = (options: FormOptions) =>
    new AddressForm({ ...options, controller, styles, t, redraw });
  const form = (options: () => FormOptions) =>
    new Form(() => newForm(options()));
  const view = (screen: Screen) => new PhaseView(context, screen);
  const anyKey = () => void controller.dismissFailure();

  switch (name) {
    case "idle":
    case "connecting":
    case "starting-temporary":
    case "stopped":
    case "connected":
    case "reconnecting":
      return view({
        lines: (width, rows) => {
          const status = startingStatus(startingOf(current()), t);
          return centred(
            splash(
              styles,
              context.theme(),
              {
                version: context.version,
                details: [styles.muted(status)],
                compactDetail: status,
              },
              { width, rows },
            ),
            width,
            rows,
          );
        },
      });
    case "first-run": {
      const address: Form = form(() => ({
        initialUrl: phase<"first-run">().suggestedUrl ?? "",
        onBack: () => address.close(),
      }));
      const choices = new Choices(
        () => [
          { label: t("choiceResident"), hint: t("choiceResidentHint") },
          { label: t("choiceTemporary"), hint: t("choiceTemporaryHint") },
          { label: t("choiceInstall"), hint: t("choiceInstallHint") },
        ],
        (index) => {
          if (index === 0) address.open();
          else if (index === 1)
            void controller.startTemporary({ persist: true });
          else void controller.installResident();
        },
      );
      return view(
        formScreen(
          address,
          choices,
          (width) => padded(title(t("firstRunTitle")), width),
          () => withChoices(choices, t, styles, 3),
        ),
      );
    }
    case "host-missing": {
      const installPath =
        context.platform === "win32"
          ? "%USERPROFILE%\\.eta\\bin\\eta-host.exe"
          : "~/.eta/bin/eta-host";
      return view({
        lines: (width) =>
          padded(
            [
              ...title(t("hostMissingTitle")),
              t(
                phase<"host-missing">().wanted === "temporary"
                  ? "hostMissingTemporary"
                  : "hostMissingInstall",
              ),
              "",
              `  • ${t("hostMissingEnv")}`,
              `  • ${t("hostMissingPath")}`,
              `  • ${t("hostMissingInstallPath", { path: installPath })}`,
              "",
              styles.muted(t("anyKeyBack")),
            ],
            width,
          ),
        key: anyKey,
      });
    }
    case "existing-host": {
      const address: Form = form(() => {
        const { url, token } = phase<"existing-host">();
        return {
          initialUrl: url,
          initialToken: token.kind === "read" ? token.value : "",
          withToken: token.kind !== "none",
          startAt: token.kind === "unreadable" ? "token" : "address",
          autoSubmit: token.kind !== "unreadable",
          onBack: () => address.close(),
        };
      });
      const choices = new Choices(
        () =>
          [
            { label: t("choiceConnectExisting") },
            { label: t("choiceBack") },
          ] satisfies Choice[],
        (index) => {
          if (index === 0) address.open();
          else void controller.dismissFailure();
        },
      );
      return view(
        formScreen(
          address,
          choices,
          (width) => {
            const { url, wanted, token } = phase<"existing-host">();
            return padded(
              [
                ...title(t("existingHostTitle")),
                url,
                "",
                t(
                  wanted === "temporary"
                    ? "existingHostNotTemporary"
                    : "existingHostNotInstall",
                ),
                ...(token.kind === "unreadable"
                  ? [
                      styles.muted(
                        t("existingHostTokenUnreadable", { file: token.file }),
                      ),
                    ]
                  : []),
                "",
              ],
              width,
            );
          },
          () => withChoices(choices, t, styles, 2),
        ),
      );
    }
    case "installing": {
      const spinner = new Spinner(context, () =>
        t(
          phase<"installing">().step === "running"
            ? "installRunning"
            : "installWaiting",
        ),
      );
      return view({
        lines: (width) => [
          "",
          ...spinner
            .render(width - PADDING * 2)
            .map((line) => `${" ".repeat(PADDING)}${line}`),
        ],
        dispose: () => spinner.dispose(),
      });
    }
    case "install-failed":
      return view({
        lines: (width) => {
          const { step, output } = phase<"install-failed">();
          return [
            ...padded(
              [
                red(t("installFailedTitle")),
                "",
                t(
                  step === "running"
                    ? "installFailedRunning"
                    : "installFailedWaiting",
                ),
              ],
              width,
            ),
            ...outputTail(styles, output, width),
            ...padded(
              [t("installFailedWayOut"), "", styles.muted(t("anyKeyBack"))],
              width,
            ),
          ];
        },
        key: anyKey,
      });
    case "unauthorized": {
      const address = new Form(() =>
        newForm({
          initialUrl: phase<"unauthorized">().url,
          withToken: true,
          startAt: "token",
        }),
      );
      address.open();
      return view({
        lines: (width) => [
          ...padded(
            [red(t("unauthorizedTitle", { url: phase<"unauthorized">().url }))],
            width,
          ),
          ...padded(address.current?.lines(width - PADDING * 2) ?? [], width),
        ],
        key: (data) => address.current?.handleInput(data),
        focus: (focused) => address.focus(focused),
      });
    }
    case "unreachable": {
      const first = phase<"unreachable">();
      const shown = () => {
        const now = current();
        return now.name === "unreachable" ? now : first;
      };
      const lost = new LostHost(context, {
        url: () => shown().url ?? "",
        retryEveryMs: () => shown().stillRetryingEveryMs,
        dismiss: context.released,
      });
      return view({
        lines: (width) => {
          const { url, reason, output } = shown();
          const why =
            reason === "temporary-failed"
              ? t("unreachableTemporaryFailed")
              : reason === "temporary-exited"
                ? t("unreachableTemporaryExited")
                : undefined;
          const status = lost.status();
          const inner = width - PADDING * 2;
          return [
            ...padded(
              [
                red(
                  `${t("unreachableTitle")}${url === undefined ? "" : `  ${url}`}`,
                ),
                ...(why === undefined ? [] : [why]),
                ...(status === undefined ? [] : [styles.muted(status)]),
                "",
              ],
              width,
            ),
            ...(output === undefined || output === ""
              ? []
              : [...outputTail(styles, output, width), ""]),
            ...padded(
              lost.typing
                ? lost.lines(inner)
                : [
                    ...lost.lines(inner),
                    "",
                    styles.muted(t("choicesHelp", { count: 3 })),
                  ],
              width,
            ).slice(1),
          ];
        },
        key: (data) => lost.handleInput(data),
        focus: (focused) => {
          lost.focused = focused;
        },
        holds: () => lost.typing,
      });
    }
  }
}

export function createReconnectingView(
  context: PhaseContext,
  current: () => PhaseOf<"reconnecting">,
): View {
  const { styles } = context;
  const t = context.messages(screenMessages);
  let timer: ReturnType<typeof setInterval> | undefined;
  return new PhaseView(context, {
    lines: (width, rows) => {
      timer ??= setInterval(() => context.tui.requestRender(), 1_000);
      const { since, url } = current();
      const seconds = Math.max(0, Math.floor((Date.now() - since) / 1_000));
      const word = t("reconnecting");
      const inner = visibleWidth(word) + BOX_PADDING * 2;
      const edge = styles.warning;
      const blank = `${edge("║")}${" ".repeat(inner)}${edge("║")}`;
      const box = [
        edge(`╔${"═".repeat(inner)}╗`),
        blank,
        `${edge("║")}${" ".repeat(BOX_PADDING)}${styles.bold(edge(word))}${" ".repeat(BOX_PADDING)}${edge("║")}`,
        blank,
        edge(`╚${"═".repeat(inner)}╝`),
      ];
      const detail = styles.muted(t("reconnectingDetail", { url, seconds }));
      const wide = Math.max(inner + 2, visibleWidth(detail));
      return centred(
        [...box.map((line) => centre(line, wide)), "", centre(detail, wide)],
        width,
        rows,
      );
    },
    dispose: () => clearInterval(timer),
  });
}
