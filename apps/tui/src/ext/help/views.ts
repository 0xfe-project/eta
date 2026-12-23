import type {
  LayerHandle,
  ShellContext,
  SlashCommand,
} from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { commandUsage } from "../../extensions/usage";
import { localize } from "../../i18n/messages";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { keyLines } from "./keys";
import { helpMessages } from "./messages";

function helpView(
  ctx: ShellContext,
  handle: LayerHandle,
  title: () => string,
  body: Lines[],
): LayerView {
  const t = ctx.messages(helpMessages);
  return new LayerView(ctx, {
    title,
    footer: () => t("close"),
    body: () => body,
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
    },
  });
}

export function commandListView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(helpMessages);
  const keys = new Lines((width) => {
    const { bold } = ctx.styles;
    return [
      bold(t("keys")),
      ...keyLines(ctx, ["everywhere"], width),
      "",
      bold(t("keysInConversation")),
      ...keyLines(ctx, ["conversation"], width),
      "",
      bold(t("keysOnItem")),
      ...keyLines(ctx, ["item"], width),
      "",
    ];
  });
  const commands = new Lines(() => {
    const width = Math.max(...ctx.commands.map((c) => commandUsage(c).length));
    return ctx.commands.map(
      (command) =>
        ctx.styles.accent(commandUsage(command).padEnd(width + 2)) +
        localize(command.summary, ctx.locale),
    );
  });
  const mouse = new Lines(() =>
    ctx.styles.muted(ctx.config.mouse ? t("mouseOn") : t("mouseOff")),
  );
  return helpView(ctx, handle, () => t("title"), [keys, commands, mouse]);
}

class KeyList extends LayerView {
  private readonly close: () => void;

  constructor(ctx: ShellContext, handle: LayerHandle) {
    const t = ctx.messages(helpMessages);
    const here = ctx.activeTab?.kind === CONVERSATION_VIEW;
    const keys = new Lines((width) =>
      keyLines(
        ctx,
        here ? ["everywhere", "conversation"] : ["everywhere"],
        width,
      ),
    );
    super(ctx, {
      title: () => t("keys"),
      footer: () => t("close"),
      body: () => [keys],
    });
    this.close = handle.close;
  }

  override handleInput(data: string): void {
    const scrolls =
      this.overflows &&
      (["up", "down", "pageUp", "pageDown"] as const).some((key) =>
        matchesKey(data, key),
      );
    if (scrolls) super.handleInput(data);
    else this.close();
  }
}

export function keyListView(ctx: ShellContext, handle: LayerHandle): LayerView {
  return new KeyList(ctx, handle);
}

export function commandDetailView(
  ctx: ShellContext,
  command: SlashCommand,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(helpMessages);
  const detail = new Lines(() => {
    const { accent, muted, bold } = ctx.styles;
    const lines = [localize(command.summary, ctx.locale)];
    if (command.args.length > 0)
      lines.push(
        "",
        bold(t("arguments")),
        ...command.args.map((arg) => {
          const needed = arg.required ? t("required") : t("optional");
          return `${accent(`  ${arg.name}`)}${muted(` (${needed}) `)}${localize(arg.summary, ctx.locale)}`;
        }),
      );
    if (command.examples.length > 0)
      lines.push(
        "",
        bold(t("examples")),
        ...command.examples.map(
          (example) =>
            `${accent(`  ${example.input}`)}  ${localize(example.summary, ctx.locale)}`,
        ),
      );
    return lines.join("\n");
  });
  return helpView(ctx, handle, () => commandUsage(command), [detail]);
}
