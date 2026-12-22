import type { ActionName } from "../../config/types";
import type {
  LayerHandle,
  ShellContext,
  SlashCommand,
} from "../../extensions/types";
import { matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../config/keys";
import { commandUsage } from "../../extensions/usage";
import { localize } from "../../i18n/messages";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { helpMessages } from "./messages";

type HelpKey = keyof (typeof helpMessages)["en"];

const CONVERSATION_KEYS: [HelpKey, ActionName[]][] = [
  [
    "keysScroll",
    [
      "transcript.pageUp",
      "transcript.pageDown",
      "transcript.lineUp",
      "transcript.lineDown",
      "transcript.top",
      "transcript.bottom",
    ],
  ],
  ["keysSearch", ["transcript.search"]],
  ["keysSelect", ["transcript.select"]],
  ["keysExpandAll", ["transcript.expandAll"]],
  ["keysToggleTurn", ["transcript.toggleTurn"]],
  ["keysNewline", ["message.newline"]],
  ["keysSteer", ["message.steer"]],
  ["keysStop", ["reply.stop"]],
];

function keyRows(ctx: ShellContext): string[] {
  const t = ctx.messages(helpMessages);
  const rows = CONVERSATION_KEYS.map(([label, actions]) => ({
    label: t(label),
    keys: actions.flatMap((action) => {
      const first = ctx.config.keybindings[action][0];
      return first === undefined ? [] : [formatKeyBinding(first)];
    }),
  }));
  const width = Math.max(...rows.map((row) => visibleWidth(row.label)));
  return rows.map(
    (row) =>
      row.label +
      " ".repeat(width - visibleWidth(row.label) + 2) +
      ctx.styles.accent(row.keys.join(" ")),
  );
}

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
  const commands = new Lines(() => {
    const width = Math.max(...ctx.commands.map((c) => commandUsage(c).length));
    return [
      ...ctx.commands.map(
        (command) =>
          ctx.styles.accent(commandUsage(command).padEnd(width + 2)) +
          localize(command.summary, ctx.locale),
      ),
      "",
      ctx.styles.bold(t("keys")),
      ...keyRows(ctx),
    ];
  });
  const mouse = new Lines(() =>
    ctx.styles.muted(ctx.config.mouse ? t("mouseOn") : t("mouseOff")),
  );
  return helpView(ctx, handle, () => t("title"), [commands, mouse]);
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
