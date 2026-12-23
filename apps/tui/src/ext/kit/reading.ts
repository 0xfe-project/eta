import type { ShellContext } from "../../extensions/types";
import { quietAtFirst } from "../../ui/components/loading";
import { kitMessages } from "./messages";

export function reading(
  ctx: ShellContext,
  targets: readonly string[],
  loading: () => string | undefined,
): () => string | undefined {
  const quiet = quietAtFirst(ctx);
  return () => {
    const waiting = loading();
    if (waiting === undefined) return quiet(undefined);
    const { missing } = ctx.wire.store.getState();
    const gone = targets.find((target) => missing[target] === true);
    return gone === undefined
      ? quiet(waiting)
      : ctx.messages(kitMessages)("noSuchData", { target: gone });
  };
}
