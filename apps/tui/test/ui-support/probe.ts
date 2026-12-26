/** A feature of views that record what reaches them, for the tests of the views' host. */
import type { TUI } from "@earendil-works/pi-tui";
import type {
  Extension,
  LayerHandle,
  ShellContext,
  SlashCommand,
} from "../../src/extensions/types";
import { CURSOR_MARKER } from "@earendil-works/pi-tui";
import { createStore } from "zustand/vanilla";
import { select } from "../../src/extensions/source";
import { ViewBase } from "../../src/extensions/view";
import { defineMessages } from "../../src/i18n/messages";

const probeMessages = defineMessages({
  en: { word: "hello" },
  zh: { word: "你好" },
});

export class ProbeView extends ViewBase {
  readonly inputs: string[] = [];
  readonly visibility: boolean[] = [];
  disposals = 0;
  renders = 0;

  private readonly ctx: ShellContext;
  readonly name: string;
  private readonly handle: LayerHandle | undefined;

  constructor(ctx: ShellContext, name: string, handle?: LayerHandle) {
    super(ctx.tui);
    this.ctx = ctx;
    this.name = name;
    this.handle = handle;
  }

  override render(width: number): string[] {
    this.renders += 1;
    const t = this.ctx.messages(probeMessages);
    return [
      `probe ${this.name} ${width}x${this.ctx.tui.terminal.rows}`,
      `${t("word")} got=${this.inputs.length}`,
      `typed:${this.focused ? CURSOR_MARKER : ""}`,
      this.ctx.styles.accent("accented"),
    ];
  }

  handleInput(data: string): void {
    this.inputs.push(data);
    if (data === "q") this.handle?.close();
    if (data === "\u001B" && this.name.startsWith("esc")) this.handle?.close();
  }

  setVisible(visible: boolean): void {
    this.visibility.push(visible);
  }

  override dispose(): void {
    this.disposals += 1;
    super.dispose();
  }
}

export interface Probe {
  extension: Extension;
  layers: ProbeView[];
  tabs: ProbeView[];
  handles: LayerHandle[];
  titles: (id: string, title: string) => void;
  bound: string[];
  activations: string[];
  ctx: () => ShellContext;
  tui: () => TUI;
  /** Another layer over what is open, from the context of the last command. */
  stack: (name: string) => void;
}

function cmd(name: string, run: SlashCommand["run"]): SlashCommand {
  return {
    name,
    args: [],
    summary: { en: name, zh: name },
    examples: [],
    requiredOps: [],
    run,
  };
}

export function probeFeature(): Probe {
  const layers: ProbeView[] = [];
  const tabs: ProbeView[] = [];
  const handles: LayerHandle[] = [];
  const bound: string[] = [];
  const activations: string[] = [];
  const titles = createStore<Record<string, string>>(() => ({}));
  let lastCtx: ShellContext | undefined;
  const ctx = () => {
    if (!lastCtx) throw new Error("no command has run yet");
    return lastCtx;
  };

  const stack = (shell: ShellContext, name: string) => {
    handles.push(
      shell.openLayer((handle) => {
        const view = new ProbeView(shell, name, handle);
        layers.push(view);
        return view;
      }),
    );
  };

  const extension: Extension = {
    id: "zz-probe",
    activate: (shell) => {
      activations.push("on");
      const release = shell.bindAction("review.open", () =>
        bound.push("review"),
      );
      return () => {
        activations.push("off");
        release();
      };
    },
    views: [
      {
        kind: "probe",
        create: (tab, shell) => {
          const view = new ProbeView(shell, `tab-${tab.id}`);
          tabs.push(view);
          return view;
        },
        title: (tab) => select(titles, (all) => all[tab.id] ?? tab.id),
      },
    ],
    pinnedTabs: [
      {
        id: "probe-pinned",
        label: () => select(titles, (all) => all.pinned ?? "Pinned"),
        onSelect: () => {},
      },
    ],
    commands: [
      cmd("view", (shell, name) => {
        lastCtx = shell;
        stack(shell, name);
      }),
      cmd("probe-tab", (shell, id) => {
        lastCtx = shell;
        shell.openTab({ kind: "probe", id });
      }),
      cmd("broken", (shell) => {
        shell.openLayer(() => {
          const view = new ProbeView(shell, "broken");
          view.render = () => {
            throw new Error("the view broke");
          };
          return view;
        });
      }),
    ],
  };

  return {
    extension,
    layers,
    tabs,
    handles,
    titles: (id, title) => titles.setState({ [id]: title }),
    bound,
    activations,
    ctx,
    tui: () => ctx().tui,
    stack: (name) => stack(ctx(), name),
  };
}
