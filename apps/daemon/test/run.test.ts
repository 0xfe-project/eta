import type { AssistantMessageEventStreamLike, KernelModels } from "@eta/core";
import type { ManagedSession } from "@eta/server";
import { Kernel, Runner } from "@eta/core";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { runAndWait } from "../src/run";

/** A request that says nothing and ends only by being cancelled. */
function silent(
  signal: AbortSignal | undefined,
): AssistantMessageEventStreamLike {
  const fail = async (): Promise<never> => {
    await new Promise<void>((resolve) => {
      if (signal?.aborted === true) resolve();
      else signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    throw new Error("aborted");
  };
  return {
    [Symbol.asyncIterator]: () => ({ next: fail }),
    result: fail,
  } as unknown as AssistantMessageEventStreamLike;
}

describe("runAndWait on a run that is stopped", () => {
  it("keeps nothing of the output a generation guard threw away", async () => {
    const kernel = Kernel.create({
      config: { model: { provider: "p", modelId: "m" } },
    });
    const first = fakeModels([
      assistantMessage({
        content: [{ type: "text", text: "words to throw away" }],
      }),
    ]);
    let requests = 0;
    let interrupted = false;
    let stop = (): void => undefined;
    const models: KernelModels = {
      ...first,
      streamSimple: (model, context, options) => {
        requests += 1;
        if (requests === 1) return first.streamSimple(model, context, options);
        // The attempt after the interrupt opens no message before the stop.
        queueMicrotask(stop);
        return silent(options?.signal) as never;
      },
    };
    const runner = new Runner(kernel, {
      models,
      guardGeneration: ({ event }) => {
        if (interrupted || event.type !== "text_delta") return undefined;
        interrupted = true;
        return { reason: "not that" };
      },
    });
    stop = () => runner.abort();
    const managed = {
      meta: {},
      session: { kernel, runner },
    } as unknown as ManagedSession;

    const outcome = await runAndWait(managed, "go");

    expect(requests).toBe(2);
    expect(outcome).toMatchObject({ status: "aborted", text: "" });
  });
});
