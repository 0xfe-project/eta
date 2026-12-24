/**
 * The `usage` plugin: what the models were used for, and by whom.
 *
 * One target, read-only. The generations are counted where the model layer reports them (see
 * `recorder.ts` and the product's `generated`); this publishes the sums as sections. A sum is a
 * read of the table, so a section is never out of step with it; a generation that ended only has
 * to say that the target moved.
 */
import type { UsageWindow } from "@eta/client-contracts";
import type { ModelsDevCache } from "@eta/server";
import type { UsageStore } from "./store";
import type { Subscriptions } from "./subscriptions";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { Args, productPlugin, publish } from "../wire";

export interface UsageModelsDevOptions {
  cache: Pick<ModelsDevCache, "peekPayload" | "priceMap" | "read">;
  refresh?: boolean | undefined;
}

export function usagePlugin(
  usage: UsageStore,
  applied: () => void,
  subscriptions?: Subscriptions,
  modelsDev?: UsageModelsDevOptions,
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
        // The last read of the CLIs' subscriptions, never a read: a page following the target
        // shows it at once and gets the next one when a read behind it is in.
        subscriptions: () => subscriptions?.last() ?? null,
      });
      const stopReads = subscriptions?.onRead(() => wire.push("usage"));
      // Both reads are `unordered`: a page asks for them together, and a read of the CLIs waits on
      // every machine's processes; in order, it would hold up the report and every other call
      // from that window until the last CLI answered.
      const stopQuery = wire.handle(
        "usage",
        "query",
        (call) => {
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
        },
        { unordered: true },
      );
      // The subscriptions external CLIs are signed in to, on each machine (`subscriptions.ts`): the
      // last read at once (reading again behind it when it is old), a new one only when `fresh`.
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
        { unordered: true },
      );
      const stopModelPrices = wire.handle(
        "usage",
        "modelPrices",
        async () => {
          if (modelsDev === undefined) {
            return {
              result: { hasCatalog: false, byProviderModel: {}, byModel: {} },
            };
          }
          if (
            modelsDev.cache.peekPayload() === undefined &&
            modelsDev.refresh === true
          ) {
            await modelsDev.cache.read().catch(() => undefined);
          }
          return { result: modelsDev.cache.priceMap() };
        },
        { unordered: true },
      );
      return () => {
        stopReads?.();
        stopModelPrices();
        stopSubscriptions();
        stopQuery();
        stopPublish();
      };
    },
    applied,
  );
}
