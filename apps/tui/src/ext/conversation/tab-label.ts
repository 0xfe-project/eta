import type { TabRef } from "../../config/types";
import type { WireClient } from "../../connection/types";
import type { Source } from "../../extensions/source";
import type { ShellContext, TabStatus } from "../../extensions/types";
import { select } from "../../extensions/source";
import {
  conversationQualifiers,
  conversationStewardName,
  conversationTabStatus,
  conversationTarget,
  conversationTitle,
} from "./facts";

function following<T>(
  source: Source<T>,
  wire: WireClient,
  target: string,
): Source<T> {
  return {
    get: source.get,
    subscribe: (listener) => {
      const release = wire.subscribe(target);
      const stop = source.subscribe(listener);
      return () => {
        stop();
        release();
      };
    },
  };
}

export function titleSource(tab: TabRef, ctx: ShellContext): Source<string> {
  return select(ctx.wire.store, (state) => conversationTitle(state, tab.id));
}

export function qualifiersSource(
  tab: TabRef,
  ctx: ShellContext,
): Source<readonly string[]> {
  const steward = select(ctx.wire.store, (state) =>
    conversationStewardName(state, tab.id),
  );
  let built: { name: string | undefined; qualifiers: readonly string[] };
  const get = () => {
    const name = steward.get();
    if (built === undefined || built.name !== name)
      built = { name, qualifiers: conversationQualifiers(name, tab.id) };
    return built.qualifiers;
  };
  return following({ get, subscribe: steward.subscribe }, ctx.wire, "agents");
}

export function statusSource(
  tab: TabRef,
  ctx: ShellContext,
): Source<TabStatus | undefined> {
  return following(
    select(ctx.wire.store, (state) => conversationTabStatus(state, tab.id)),
    ctx.wire,
    conversationTarget(tab.id),
  );
}
