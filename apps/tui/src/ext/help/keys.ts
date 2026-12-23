import type { ActionName } from "../../config/types";
import type { ShellContext } from "../../extensions/types";
import type { helpMessages } from "./messages";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../config/keys";
import { helpMessages as catalog } from "./messages";

export type KeyPlace = "everywhere" | "conversation" | "item";

interface KeyRow {
  place: KeyPlace;
  label: keyof (typeof helpMessages)["en"];
  actions: ActionName[];
  range?: boolean;
}

const GAP = 2;
const FEWEST_BESIDE = 12;

export const KEY_ROWS: readonly KeyRow[] = [
  { place: "everywhere", label: "keysList", actions: ["help.keys"] },
  { place: "everywhere", label: "keysGoTo", actions: ["palette.open"] },
  { place: "everywhere", label: "keysReview", actions: ["review.open"] },
  { place: "everywhere", label: "keysPanel", actions: ["panel.open"] },
  {
    place: "everywhere",
    label: "keysSwitchTabs",
    actions: ["tabs.previous", "tabs.next"],
  },
  {
    place: "everywhere",
    label: "keysGoToTab",
    actions: [
      "tabs.goTo1",
      "tabs.goTo2",
      "tabs.goTo3",
      "tabs.goTo4",
      "tabs.goTo5",
      "tabs.goTo6",
      "tabs.goTo7",
      "tabs.goTo8",
      "tabs.goTo9",
    ],
    range: true,
  },
  { place: "everywhere", label: "keysCloseTab", actions: ["tabs.close"] },
  { place: "everywhere", label: "keysNewline", actions: ["message.newline"] },
  {
    place: "everywhere",
    label: "keysConnection",
    actions: ["connection.choices"],
  },
  { place: "everywhere", label: "keysQuit", actions: ["app.quit"] },
  {
    place: "conversation",
    label: "keysScroll",
    actions: [
      "transcript.pageUp",
      "transcript.pageDown",
      "transcript.lineUp",
      "transcript.lineDown",
      "transcript.top",
      "transcript.bottom",
    ],
  },
  {
    place: "conversation",
    label: "keysSearch",
    actions: ["transcript.search"],
  },
  {
    place: "conversation",
    label: "keysSelect",
    actions: ["transcript.select"],
  },
  {
    place: "conversation",
    label: "keysExpandAll",
    actions: ["transcript.expandAll"],
  },
  {
    place: "conversation",
    label: "keysToggleTurn",
    actions: ["transcript.toggleTurn"],
  },
  { place: "conversation", label: "keysSteer", actions: ["message.steer"] },
  { place: "conversation", label: "keysAttach", actions: ["attachment.add"] },
  { place: "conversation", label: "keysStop", actions: ["reply.stop"] },
  {
    place: "item",
    label: "keysOpenConversation",
    actions: ["pending.openConversation"],
  },
];

function keysOf(ctx: ShellContext, row: KeyRow): string {
  const keys = row.actions.flatMap((action) => {
    const first = ctx.config.keybindings[action][0];
    return first === undefined ? [] : [formatKeyBinding(first)];
  });
  return row.range === true && keys.length > 1
    ? `${keys[0]}–${keys.at(-1)}`
    : keys.join(" ");
}

export function keyLines(
  ctx: ShellContext,
  places: readonly KeyPlace[],
  width: number,
): string[] {
  const t = ctx.messages(catalog);
  const rows = KEY_ROWS.filter((row) => places.includes(row.place)).flatMap(
    (row) => {
      const keys = keysOf(ctx, row);
      return keys === "" ? [] : [{ label: t(row.label), keys }];
    },
  );
  const column =
    Math.max(0, ...rows.map((row) => visibleWidth(row.label))) + GAP;
  const beside = width - column >= FEWEST_BESIDE;
  const indent = " ".repeat(beside ? column : GAP);
  return rows.flatMap(({ label, keys }) => {
    const wrapped = wrapTextWithAnsi(
      ctx.styles.accent(keys),
      width - indent.length,
    );
    if (!beside)
      return [
        ...wrapTextWithAnsi(label, width),
        ...wrapped.map((line) => indent + line),
      ];
    const [first = "", ...rest] = wrapped;
    return [
      label + " ".repeat(column - visibleWidth(label)) + first,
      ...rest.map((line) => indent + line),
    ];
  });
}
