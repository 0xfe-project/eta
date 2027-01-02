/**
 * A runtime's models, as a session's model layer.
 *
 * A session resolves its model choice against its model layer (`modelSet` refuses a name nobody
 * serves, the thinking levels on offer come from the model). For a session a runtime answers in,
 * that layer is the runtime's own catalog, under the runtime's name as the provider:
 * `claude:sonnet`, `codex:gpt-6-luna`. Nothing here generates: the runtime does.
 *
 * A name the catalog does not list still resolves while the catalog is unknown, and always for a
 * runtime that takes names beyond its list (claude takes full model ids as well as its aliases).
 */
import type { KernelModels } from "@eta/core";
import type { RuntimeCatalog, RuntimeId, RuntimeModel } from "./catalog";
import {
  buildExternalModel,
  createExternalKernelModels,
  effortFor,
  listedEfforts,
} from "@eta/runtime-kit";

export { effortFor, listedEfforts };

/**
 * The runtimes whose `--model` takes names their list does not show (Grok's own form offers a
 * typed model id beside its list).
 */
const OPEN_NAMES: ReadonlySet<RuntimeId> = new Set(["claude", "codex", "grok"]);

/**
 * Runtimes that refuse `SessionOptions.effort` unconditionally (`oi` adapts effort internally and
 * does not report applied effort back over ACP, so OAR rejects any explicit `effort`).
 */
const NO_EFFORT: ReadonlySet<RuntimeId> = new Set(["oi"]);

/** The effort levels accepted by `runtime` for `listed`, returning `[]` when effort is suppressed. */
export function effortsFor(
  runtime: RuntimeId,
  model: RuntimeModel | undefined,
): readonly string[] | undefined {
  return NO_EFFORT.has(runtime) ? [] : listedEfforts(model);
}

export function runtimeModels(
  runtime: RuntimeId,
  catalog: RuntimeCatalog,
): KernelModels {
  return createExternalKernelModels(runtime, (provider, id) => {
    if (provider !== runtime) return undefined;
    const info = catalog.peek(runtime);
    // The runtime's own default model (when the session did not pick one explicitly).
    if (id === "default") {
      const match = info?.models.find((model) => model.default);
      return buildExternalModel({
        id,
        name: match?.name,
        api: `oar-${runtime}`,
        provider: runtime,
        efforts: effortsFor(runtime, match),
      });
    }
    const listed = info?.models.find((model) => model.id === id);
    if (
      listed === undefined &&
      info?.status === "available" &&
      info.models.length > 0 &&
      !OPEN_NAMES.has(runtime)
    )
      return undefined;
    return buildExternalModel({
      id,
      name: listed?.name,
      api: `oar-${runtime}`,
      provider: runtime,
      efforts: effortsFor(runtime, listed),
    });
  });
}
