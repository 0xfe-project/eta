/**
 * The `usage` plugin: what the models were used for, and by whom.
 *
 * One target, read-only. The generations are counted where the model layer reports them (see
 * `recorder.ts` and the product's `generated`); this publishes the sums as sections. A sum is a
 * read of the table, so a section is never out of step with it; a generation that ended only has
 * to say that the target moved.
 */
import type { UsageWindow } from "@eta/client-contracts";
import type { UsageStore } from "./store";
import type { Subscriptions } from "./subscriptions";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { Args, productPlugin, publish } from "../wire";

export function usagePlugin(
  usage: UsageStore,
  applied: () => void,
  subscriptions?: Subscriptions,
) {
  return productPlugin(
    "usage",
    ({ wire }) => {
      const stopPublish = publish(wire, "usage", {
        agents: () => usage.agents(),
        routines: () => usage.routines(),
        models: () => usage.models(),
        days: () => usage.days(),
        providers: () => usage.providers(),
      });
      const stopQuery = wire.handle("usage", "query", (call) => {
        const args = new Args(call);
        const window = args.string("window");
        if (!(USAGE_WINDOWS as readonly string[]).includes(window)) {
          throw new Error(`usage.query: invalid window ${window}`);
        }
        const rawProvider = args.nullableString("provider");
        const provider = rawProvider?.trim() ? rawProvider.trim() : undefined;
        return {
          result: usage.query({
            window: window as UsageWindow,
            provider,
          }),
        };
      });
      // The subscriptions external CLIs are signed in to, on each machine (`subscriptions.ts`).
      const stopSubscriptions = wire.handle(
        "usage",
        "subscriptions",
        async (call) => {
          const fresh = new Args(call).optionalBoolean("fresh") === true;
          return {
            result:
              subscriptions === undefined
                ? { subscriptions: [], observedAt: null }
                : await subscriptions.read(fresh),
          };
        },
      );
      return () => {
        stopSubscriptions();
        stopQuery();
        stopPublish();
      };
    },
    applied,
  );
}
