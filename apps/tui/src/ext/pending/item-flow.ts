import type { ShellContext } from "../../extensions/types";
import type { Entered, ItemEnv, Row } from "./kinds/types";
import type { ItemRef } from "./queue";
import type { ItemMode } from "./rules";
import { select } from "../../extensions/source";
import { Lifecycle } from "../../extensions/view";
import { callErrorText } from "../kit/errors";
import { callsFor, showItem, startAsk, startCall } from "./calls";
import { pendingMessages } from "./messages";
import { keyOf, kindOf } from "./queue";
import { targetsSource } from "./sources";

const REASON_WAIT_MS = 1_000;

export interface ItemFlowOptions {
  item: ItemRef;
  mode: ItemMode;
  onFinished: (reason?: string) => void;
}

function webAddress(ctx: ShellContext): string {
  const { phase } = ctx.connection.getState();
  const url = "url" in phase ? (phase.url ?? "") : "";
  return url.replace(/\/+$/, "");
}

export function createItemFlow(ctx: ShellContext, options: ItemFlowOptions) {
  const wire = ctx.wire;
  const t = ctx.messages(pendingMessages);
  const key = keyOf(options.item);
  const calls = callsFor(wire);
  const lifecycle = new Lifecycle(ctx.tui);
  const landedBefore = calls.getState().landed[key] ?? 0;
  const failuresBefore = calls.getState().failures;
  let changed = () => {};
  let finished = false;
  let reasonAwaited = false;

  const sending = () => calls.getState().sending[key] === true;
  const since = () =>
    kindOf(options.item.kind)
      .waiting(wire.store.getState())
      .find((one) => one.id === options.item.id)?.since;
  const sinceAtOpen = since();

  let send: ItemEnv["send"] = () => {};
  const env: ItemEnv = {
    t,
    state: () => wire.store.getState(),
    can: (op) => wire.can(op),
    send: (op, args, sendOptions) => send(op, args, sendOptions),
    call: <T>(op: string, args: unknown) => {
      const [target = "", action = ""] = op.split(".");
      return wire.call<T>(target, action, args);
    },
    ask: (op, args, answered) => {
      const [target = "", action = ""] = op.split(".");
      startAsk({ wire, key, target, action, args }, answered);
    },
    notify: (text, tone) => ctx.notify(text, tone),
    changed: () => changed(),
    alive: () => !lifecycle.disposed,
    webAddress: () => webAddress(ctx),
  };
  const item = kindOf(options.item.kind).open(
    options.item.id,
    env,
    options.mode,
  );

  send = (op, args, sendOptions) => {
    if (sending() || !item.waiting()) return;
    if (!wire.can(op)) {
      ctx.notify(t("tooOld", { ops: op }), "error");
      return;
    }
    const [target = "", action = ""] = op.split(".");
    startCall({
      wire,
      key,
      target,
      action,
      args,
      since: since(),
      leaves: sendOptions.leaves,
      refusal: sendOptions.refusal ?? (() => undefined),
      onLanded: sendOptions.onLanded ?? (() => {}),
      onFailed: (error, shown) => {
        if (shown) return;
        const gone = !item.waiting();
        ctx.notify(
          gone ? t("handledElsewhere") : callErrorText(error, ctx.locale),
          gone ? "info" : "error",
        );
      },
    });
  };

  const finish = (reason?: string) => {
    if (finished || lifecycle.disposed) return;
    finished = true;
    options.onFinished(reason);
  };

  const settle = () => {
    if (finished) return;
    const { landed, ours } = calls.getState();
    if ((landed[key] ?? 0) > landedBefore) {
      finish(calls.getState().refusals[key]);
      return;
    }
    if (item.waiting() || sending()) return;
    if (ours[key] !== undefined && ours[key] === sinceAtOpen) {
      finish();
      return;
    }
    const reason = item.gone();
    if (reason !== undefined) {
      finish(reason);
      return;
    }
    if (reasonAwaited) return;
    reasonAwaited = true;
    const timer = setTimeout(
      () => finish(item.gone() ?? t("handledElsewhere")),
      REASON_WAIT_MS,
    );
    lifecycle.own(() => clearTimeout(timer));
  };

  return {
    card: item.card,
    sending,
    error: () => {
      const failure = calls.getState().errors[key];
      return failure !== undefined && failure.number > failuresBefore
        ? callErrorText(failure.error, ctx.locale)
        : undefined;
    },
    back: item.back,
    focus: (row: Row | undefined) => item.focus?.(row),
    hint: (row: Row | undefined) => item.hint?.(row),
    act: (row: Row, entered: Entered) => row.run(entered),
    own: (release: () => void) => lifecycle.own(release),
    start: (onChange: () => void) => {
      changed = onChange;
      lifecycle.own(showItem(calls, key));
      for (const target of item.targets.filter((name) => name.includes(".")))
        lifecycle.own(wire.subscribe(target));
      const refresh = () => {
        item.card();
        settle();
        changed();
      };
      lifecycle.watch(targetsSource(wire, item.targets), refresh);
      lifecycle.watch(
        select(calls, (s) => s),
        refresh,
      );
    },
    dispose: () => lifecycle.dispose(),
  };
}
