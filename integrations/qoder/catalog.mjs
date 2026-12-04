import { qodercliAuth, startDaemon } from "@qoder-ai/qoder-agent-sdk";
import { qoderProxy } from "./network.mjs";

// SDK value is the selector accepted by query({options:{model}}). Display names are not IDs.
export function catalogFrom(records) {
  const models = new Map();
  for (const entry of records) {
    if (entry.isEnabled === false) continue;
    const id = entry.value;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      id !== id.trim() ||
      /\p{Cc}/u.test(id)
    )
      throw new Error("Invalid Qoder model ID");
    if (models.has(id)) throw new Error("Duplicate Qoder model ID");
    const contextWindow = entry.defaultContextWindow ?? entry.maxInputTokens;
    models.set(id, {
      id,
      name: entry.displayName || id,
      isDefault: entry.isDefault === true,
      ...(typeof entry.isVl === "boolean" && {
        input: entry.isVl ? ["text", "image"] : ["text"],
      }),
      ...(Number.isSafeInteger(contextWindow) &&
        contextWindow > 0 && { contextWindow }),
      ...(Number.isSafeInteger(entry.maxOutputTokens) &&
        entry.maxOutputTokens > 0 && { maxTokens: entry.maxOutputTokens }),
    });
  }
  if (!models.size)
    throw new Error("Qoder returned no enabled models for this account");
  return [...models.values()];
}

export async function accountModels(command, env, signal) {
  try {
    signal?.throwIfAborted();
    const daemon = await startDaemon({
      auth: qodercliAuth(),
      pathToQoderCLIExecutable: command,
      env,
      proxy: qoderProxy(env),
      noProxy: env.NO_PROXY,
      debugFile: "", // Opt out of the SDK's default per-daemon diagnostic file.
      stderr: () => {}, // Never forward private CLI diagnostics, even in SDK debug mode.
    });
    try {
      const live = () => {
        signal?.throwIfAborted();
        return daemon.getModels({ fetchStrategy: "live" });
      };
      let records;
      try {
        records = await live();
      } catch (error) {
        // A cold daemon may still be resolving endpoints at its first read-only RPC deadline.
        if (
          daemon.state !== "ready" ||
          !/^Request timed out after \d+ms\.?$/i.test(error?.message ?? "")
        )
          throw error;
        records = await live();
      }
      return catalogFrom(records);
    } finally {
      await daemon.stop();
    }
  } catch {
    // SDK errors can include CLI stderr, account details and proxy credentials.
    throw new Error(
      "Could not read the signed-in Qoder account's live model catalog.",
    );
  }
}

// Publish a complete snapshot only after Eta accepted it. A failing refresh cannot erase a working catalog.
export function modelCatalog(load, publish) {
  let current = [];
  let inFlight;
  return {
    current: () => current,
    async refresh(signal) {
      signal?.throwIfAborted();
      // The initiating caller owns publication. Joining a poll does not cancel the poll.
      inFlight ??= (async () => {
        const next = await load(signal);
        signal?.throwIfAborted();
        if (JSON.stringify(next) !== JSON.stringify(current)) {
          await publish(next, current.length === 0, signal);
          current = next;
        }
        return current;
      })().finally(() => {
        inFlight = undefined;
      });
      if (!signal) return inFlight;
      const cancelled = Promise.withResolvers();
      const abort = () => cancelled.reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      try {
        return await Promise.race([inFlight, cancelled.promise]);
      } finally {
        signal.removeEventListener("abort", abort);
      }
    },
  };
}
