import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { Block, Card, Line, Row } from "./kinds/types";
import type { ItemRef } from "./queue";
import type { ItemMode } from "./rules";
import {
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../config/keys";
import { areaRows } from "../../ui/components/area";
import { Lines } from "../../ui/components/lines";
import { quietAtFirst } from "../../ui/components/loading";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { matchesAction } from "../../ui/keys";
import { oneLine } from "../../ui/text-width";
import { ActionRows } from "./action-rows";
import { createItemFlow } from "./item-flow";
import { lineText } from "./labels";
import { oneLetter } from "./letters";
import { pendingMessages } from "./messages";

const TITLE_CHROME = 5;
const ROOMY_ROWS = 12;

export interface ItemContentOptions {
  item: ItemRef;
  mode: ItemMode;
  frameTitle?: () => string;
  onFinished: (reason?: string) => void;
  onLeave: () => void;
  onOpenConversation: (conversationId: string) => void;
  onSkip?: () => void;
}

export interface ItemContent {
  deafTo: (key: string) => boolean;
  title: () => string;
  footer: () => string;
  body: () => readonly Part[];
  pinned: () => readonly Part[];
  onKey: (data: string) => void;
  start: () => void;
  dispose: () => void;
}

export function createItemContent(
  ctx: ShellContext,
  options: ItemContentOptions,
): ItemContent {
  const t = ctx.messages(pendingMessages);
  const { styles, tui } = ctx;
  const guard = decisionGuard(tui);
  let settled: (reason?: string, receipt?: string) => void = () => {};
  const flow = createItemFlow(ctx, {
    item: options.item,
    mode: options.mode,
    onFinished: (reason, receipt) => settled(reason, receipt),
  });

  const conversationKey = () => {
    const binding = ctx.config.keybindings["pending.openConversation"][0];
    return flow.card()?.conversationId !== undefined && binding !== undefined
      ? formatKeyBinding(binding)
      : undefined;
  };

  let lightUp: ReturnType<typeof setTimeout> | undefined;
  const ready = () => {
    clearTimeout(lightUp);
    const wait = guard.readyIn();
    if (wait > 0)
      lightUp = setTimeout(() => tui.requestRender(), Math.ceil(wait) + 1);
    return wait === 0 && !flow.sending() && flow.card()?.loading !== true;
  };

  const rows = new ActionRows(ctx, {
    rows: () => flow.card()?.rows ?? [],
    ready,
    sending: flow.sending,
    onAct: flow.act,
  });

  let stranded: { title: string; reason: string; typed: string } | undefined;
  const finish = (reason?: string) => {
    guard.replaced();
    ctx.dismissKeyHint();
    options.onFinished(reason);
  };
  settled = (reason, receipt) => {
    if (reason === undefined) {
      finish(receipt);
      return;
    }
    ctx.dismissKeyHint();
    const card = flow.card();
    stranded = {
      title: card === undefined ? "" : oneLine(card.title.name),
      reason,
      typed: rows.typed.trim(),
    };
    guard.replaced();
    tui.requestRender();
  };

  const redraw = () => {
    flow.focus(rows.selected);
    tui.requestRender();
  };

  let step = "";
  let shown = "";
  const changed = () => {
    const card = flow.card();
    const next = card?.step ?? "";
    const now = JSON.stringify(
      card && [
        card.loading,
        card.title,
        card.blocks,
        card.rows.map((row) => [row.key, row.label]),
      ],
    );
    if (next !== step) {
      step = next;
      rows.reset();
      guard.stepped();
    } else if (now !== shown) guard.appeared();
    shown = now;
    redraw();
  };

  const titleText = (line: Line, width: number): string => {
    const after = lineText({ ...line, name: "" }, t, styles);
    const name = truncateToWidth(
      oneLine(line.name),
      Math.max(1, width - visibleWidth(after)),
      "…",
    );
    return `${name}${after}`;
  };

  const paint = (block: Block): string => {
    const { muted, error, bold } = styles;
    const text =
      block.tone === "muted"
        ? muted(block.text)
        : block.tone === "error"
          ? error(block.text)
          : block.tone === "bold"
            ? bold(block.text)
            : block.text;
    return [
      ...(block.heading === undefined ? [] : [bold(block.heading)]),
      ...(block.text === "" ? [] : [text]),
    ].join("\n");
  };

  const more = () => {
    const key = conversationKey();
    return key === undefined ? t("more") : t("moreWithKey", { key });
  };

  const heading = new Lines((width) => {
    const card = flow.card();
    const crowded = card?.asksInBlocks === true && areaRows(tui) < ROOMY_ROWS;
    return options.frameTitle === undefined || card === undefined || crowded
      ? []
      : styles.bold(titleText(card.title, width));
  });
  const content = new Lines(() => {
    const card = flow.card();
    if (card === undefined) return [];
    const blocks = card.blocks.map(paint).filter((text) => text !== "");
    if (card.cut) blocks.push(more());
    return blocks.length === 0 ? [] : blocks.join("\n\n");
  });
  const quiet = quietAtFirst(ctx);
  const loading = new Spinner(ctx, () =>
    quiet(flow.card()?.loading ? t("loading") : undefined),
  );
  const route = new Lines(() => {
    const text = flow.sending() ? undefined : flow.hint(rows.selected);
    return text ? styles.muted(text) : [];
  });
  const busy = new Spinner(ctx, () =>
    flow.sending() ? t("sending") : undefined,
  );
  const strandedWords = new Lines(() =>
    stranded === undefined
      ? []
      : [stranded.title, styles.bold(stranded.reason), stranded.typed]
          .filter((part) => part !== "")
          .join("\n\n"),
  );
  let unsentSaid: string | undefined;
  const unsent = new Lines(() =>
    unsentSaid === undefined ? [] : styles.error(t("unsentWords")),
  );
  const leavesWordsUnsaid = (row: Row | undefined) => {
    if (row?.leavesWords !== true || rows.typed.trim() === "") return false;
    const said = `${row.key}\n${rows.typed}`;
    if (unsentSaid === said) return false;
    unsentSaid = said;
    tui.requestRender();
    return true;
  };
  let heardKey: string | undefined;
  const heard = new Lines(() =>
    heardKey === undefined ? [] : styles.muted(t("heard", { key: heardKey })),
  );
  const complete = (row: Row | undefined) =>
    flow.card()?.loading !== true && !leavesWordsUnsaid(row);
  const pressLetter = (hot: Row) => {
    if (flow.card()?.loading === true) {
      guard.decline();
      return;
    }
    const waits = guard.takesLetter(
      () => {
        if (complete(hot)) rows.press(hot);
        tui.requestRender();
      },
      () => {
        heardKey = undefined;
        tui.requestRender();
      },
    );
    if (!waits) return;
    heardKey = hot.hotkey?.key;
    tui.requestRender();
  };
  const failure = new Lines(() => {
    const error = flow.sending() ? undefined : flow.error();
    return error === undefined ? [] : styles.error(error);
  });

  flow.own(() => {
    clearTimeout(lightUp);
    loading.dispose();
    busy.dispose();
  });

  const rowKeys = (card: Card, roomy: boolean) => {
    const hotkeys = card.rows
      .flatMap((row) => row.hotkey ?? [])
      .sort((a, b) => b.key.localeCompare(a.key));
    return [
      ...(roomy || (hotkeys.length === 0 && card.rows.length > 0)
        ? [t(card.verb)]
        : []),
      ...hotkeys.map((hotkey) => t(hotkey.hint)),
      ...(rows.selected?.check === undefined ? [] : [t("keyCheck")]),
    ];
  };

  const leaveHint = () =>
    t(options.onSkip === undefined ? "keyClose" : "keyLeaveReview");

  const footerKeys = (card: Card | undefined) => {
    if (stranded !== undefined)
      return [t("keyContinue"), leaveHint()].join(t("footerSeparator"));
    const key = conversationKey();
    const roomy = areaRows(tui) >= ROOMY_ROWS;
    const idle = !flow.sending();
    return [
      ...(roomy ? [t("keyMove")] : []),
      ...(card && idle ? rowKeys(card, roomy) : []),
      ...(roomy && key !== undefined ? [t("keyConversation", { key })] : []),
      ...(roomy && idle && options.onSkip !== undefined ? [t("keySkip")] : []),
      card?.step ? t("keyBack") : leaveHint(),
    ].join(t("footerSeparator"));
  };

  const hotkeyRow = (data: string) =>
    rows.selected?.input === undefined && !flow.sending()
      ? flow
          .card()
          ?.rows.find(
            (row) =>
              row.hotkey !== undefined && matchesKey(data, row.hotkey.key),
          )
      : undefined;

  const deafTo = (key: string) => {
    const card = flow.card();
    if (stranded !== undefined || flow.sending() || card === undefined)
      return false;
    return (
      oneLetter(key) &&
      card.rows.every(
        (row) => row.input === undefined && row.hotkey?.key !== key,
      )
    );
  };

  return {
    deafTo,
    title: () => {
      if (options.frameTitle !== undefined) return options.frameTitle();
      const card = flow.card();
      return card
        ? titleText(card.title, tui.terminal.columns - TITLE_CHROME)
        : "";
    },
    footer: () => footerKeys(flow.card()),
    body: () => (flow.card() === undefined ? [] : [heading, loading, content]),
    pinned: () => {
      if (stranded !== undefined) return [strandedWords];
      return flow.card() === undefined
        ? []
        : [rows, route, heard, busy, unsent, failure];
    },
    onKey: (data) => {
      if (stranded !== undefined) {
        if (matchesKey(data, "escape")) options.onLeave();
        else if (matchesKey(data, "enter")) {
          if (guard.takes()) finish(stranded.reason);
        } else guard.unheard(data);
        return;
      }
      const conversationId = flow.card()?.conversationId;
      const hot = hotkeyRow(data);
      const decides = hot !== undefined || matchesKey(data, "enter");
      if (matchesKey(data, "escape")) {
        if (!flow.back()) options.onLeave();
      } else if (matchesKey(data, "tab")) {
        if (!flow.sending()) options.onSkip?.();
      } else if (
        conversationId !== undefined &&
        matchesAction(data, "pending.openConversation", ctx.config.keybindings)
      )
        options.onOpenConversation(conversationId);
      else if (hot !== undefined) pressLetter(hot);
      else if (!decides || guard.takes()) {
        if (decides && flow.card()?.loading === true) guard.decline();
        else if (!decides || complete(rows.selected)) {
          if (!decides) unsentSaid = undefined;
          rows.handleInput(data);
          guard.unheard(data);
          redraw();
        }
      }
    },
    start: () => {
      ctx.dismissKeyHint();
      flow.start(changed);
      guard.appeared();
      changed();
    },
    dispose: flow.dispose,
  };
}
