import type { LayerHandle, ShellContext, View } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { PendingEntry, Target } from "./entries";
import { Input, matchesKey, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { runCommandLine } from "../../extensions/command-line";
import { select } from "../../extensions/source";
import { LayerView } from "../../ui/components/layer-view";
import { List } from "../../ui/components/list";
import { matchesAction } from "../../ui/keys";
import { jumpToMessage } from "../conversation/jump";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { callErrorText } from "../kit/errors";
import { lineText } from "../pending/labels";
import { pendingMessages } from "../pending/messages";
import { openItemLayer } from "../pending/open";
import { kindOf, pendingQueue, QUEUE_TARGETS } from "../pending/queue";
import { paletteEntries } from "./entries";
import { paletteMessages } from "./messages";
import { createSearch } from "./search";

const RECENT_KEPT = 50;
const PROMPT = "› ";
const LINE_END = "\u0005";
const LIST_KEYS = ["up", "down", "enter"] as const;

const recentByWire = new WeakMap<object, string[]>();

function remember(ctx: ShellContext, conversationId: string): void {
  const before = recentByWire.get(ctx.wire) ?? [];
  recentByWire.set(
    ctx.wire,
    [conversationId, ...before.filter((id) => id !== conversationId)].slice(
      0,
      RECENT_KEPT,
    ),
  );
}

function pendingEntries(ctx: ShellContext): PendingEntry[] {
  const state = ctx.wire.store.getState();
  const t = ctx.messages(pendingMessages);
  return pendingQueue(state).flatMap(({ kind, id, key }) => {
    const line = kindOf(kind).line(id, state, t);
    if (!line) return [];
    const whole = lineText(line, t, ctx.styles);
    return {
      key,
      ref: { kind, id },
      name: line.name,
      rest: whole.slice(line.name.length),
    };
  });
}

export function paletteView(ctx: ShellContext, handle: LayerHandle): View {
  const t = ctx.messages(paletteMessages);
  const front =
    ctx.activeTab?.kind === CONVERSATION_VIEW ? ctx.activeTab.id : undefined;
  if (front !== undefined) remember(ctx, front);
  const input = new Input({ prompt: PROMPT });
  let moved: string | undefined;
  let redraw = () => {};
  let made: ReturnType<typeof paletteEntries> | undefined;
  let madeFrom: readonly unknown[] = [];

  const search = createSearch({
    supported: () => ctx.wire.can("conversations.search"),
    search: (args) => ctx.wire.call("conversations", "search", args),
    changed: () => redraw(),
    errorText: (error) => callErrorText(error, ctx.locale),
  });

  const entries = () => {
    const query = input.getValue().trimStart();
    const state = ctx.wire.store.getState();
    const from = [query, state.targets, search.state(), ctx.locale];
    if (made && from.every((value, at) => value === madeFrom[at])) return made;
    madeFrom = from;
    made = paletteEntries({
      query,
      state,
      locale: ctx.locale,
      commands: ctx.commands,
      recent: recentByWire.get(ctx.wire) ?? [],
      front,
      search: search.state(),
      bold: ctx.styles.bold,
      pending: pendingEntries(ctx),
    });
    return made;
  };

  const runCommand = (target: Extract<Target, { kind: "command" }>) => {
    const command = ctx.commands.find((one) => one.name === target.name);
    if (!command) return;
    if (target.args === "" && command.args.some((arg) => arg.required)) {
      input.setValue(`/${command.name} `);
      input.handleInput(LINE_END);
      search.setQuery(input.getValue());
      return;
    }
    handle.close();
    const rest = target.args === "" ? "" : ` ${target.args}`;
    ctx.reportFailure(
      runCommandLine(
        `/${command.name}${rest}`,
        { command: () => command },
        ctx,
      ),
    );
  };

  const pick = (key: string) => {
    const target = entries().targets.get(key);
    if (!target) return;
    if (target.kind === "command") {
      runCommand(target);
      return;
    }
    handle.close();
    if (target.kind === "pending") {
      openItemLayer(ctx, target.ref, "pending");
      return;
    }
    const id =
      target.kind === "conversation" ? target.id : target.conversationId;
    if (target.kind === "message") jumpToMessage(ctx.wire, id, target);
    remember(ctx, id);
    ctx.openTab({ kind: CONVERSATION_VIEW, id });
  };

  const firstKey = () => {
    for (const item of entries().items) if ("key" in item) return item.key;
    return undefined;
  };

  const list = new List(ctx, {
    items: () => entries().items,
    empty: () => (entries().status === undefined ? t("nothing") : ""),
    onPick: pick,
    cursor: {
      key: () => {
        if (moved !== undefined && !entries().targets.has(moved))
          moved = undefined;
        return moved ?? firstKey();
      },
      moved: (key) => {
        moved = key;
      },
    },
  });

  const box: Part & { focused: boolean } = {
    get focused() {
      return input.focused;
    },
    set focused(focused: boolean) {
      input.focused = focused;
    },
    invalidate: () => {},
    render: (width) => input.render(width),
  };
  const status: Part = {
    invalidate: () => {},
    render: (width) => {
      const text = entries().status;
      return text === undefined
        ? []
        : wrapTextWithAnsi(ctx.styles.muted(text), width);
    },
  };

  const view: LayerView = new LayerView(ctx, {
    title: () => t("title"),
    footer: () => t("footer"),
    body: () => [box, list, status],
    onKey: (data) => {
      if (
        matchesKey(data, "escape") ||
        matchesAction(data, "palette.open", ctx.config.keybindings)
      )
        handle.close();
      else if (LIST_KEYS.some((key) => matchesKey(data, key)))
        list.handleInput(data);
      else {
        input.handleInput(data);
        search.setQuery(input.getValue());
      }
      view.redraw();
    },
  });
  redraw = () => view.redraw();
  view.own(search.dispose);
  for (const target of new Set(["agents", "conversations", ...QUEUE_TARGETS]))
    view.own(ctx.wire.subscribe(target));
  view.watch(
    select(ctx.wire.store, (state) => state.targets),
    () => view.redraw(),
  );
  return view;
}
