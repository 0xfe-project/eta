import type { WireClient, WireState } from "../../connection/types";
import type { Source } from "../../extensions/source";
import { select } from "../../extensions/source";

export function targetsSource(
  wire: WireClient,
  names: readonly string[],
): Source<readonly unknown[]> {
  return select(
    wire.store,
    (state: WireState) => names.map((name) => state.targets[name]),
    (a, b) => a.every((target, index) => target === b[index]),
  );
}
