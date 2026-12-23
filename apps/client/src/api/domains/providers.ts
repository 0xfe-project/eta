import type { createHost } from "../../services/host";
import { mutationOf } from "../eta-query";

const DISCOVER_TIMEOUT_MS = 60_000;

export const providersApi = {
  mutations: {
    save: mutationOf((trpc) => trpc.providers.save),

    remove: mutationOf((trpc) => trpc.providers.delete),

    /** Reads the models a saved provider serves now. */
    refresh: mutationOf((trpc) => trpc.providers.refresh),

    check: mutationOf((trpc) => trpc.providers.check),

    discover: mutationOf((trpc) => trpc.providers.discover, {
      timeoutMs: DISCOVER_TIMEOUT_MS,
    }),

    setWebSearch: mutationOf((trpc) => trpc.providers.setWebSearch),

    setPrivateNetwork: mutationOf((trpc) => trpc.providers.setPrivateNetwork),
  },
};

/** A save refused for a config that moved reads it again, so the next one writes on top of it. */
export function reloadIfConfigChanged(
  host: ReturnType<typeof createHost>,
  cause: unknown,
): void {
  if (cause instanceof Error && cause.message === "config_changed") {
    void host
      .call("providers", "reload", undefined, { silent: true })
      .catch(() => undefined);
  }
}
