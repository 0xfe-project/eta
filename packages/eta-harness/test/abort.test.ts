/**
 * Abort (REFACTOR.md §2.4, ported from eta-agent's execution/effect-gate.ts).
 *
 * Cancellation cannot un-run an effect, so it does the two things it can: stop
 * admitting new ones, and abort the signal the running ones observe — then it
 * stops waiting for them. The run reports `aborted`, which is not a failure:
 * the work stopped where it was, and what it had already committed stands.
 */

import { Kernel, Runner } from "@eta/core";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "xmas:test";

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(() => resolve(), ms));

function gate(): { promise: Promise<void>; fire: () => void } {
  let fire!: () => void;
  const promise = new Promise<void>((resolve) => {
    fire = resolve;
  });
  return { promise, fire };
}

describe("aborting a run", () => {
  it("stops waiting for a tool that already started", async () => {
    const kernel = Kernel.create({
      config: { model: { provider: "p", modelId: "m" } },
    });
    const fake = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c1", name: "slow", arguments: {} }],
      }),
    ]);
    let finished = false;
    const started = gate();
    const runner = new Runner(kernel, { models: fake });
    kernel.tools.register({
      name: "slow",
      execute: async () => {
        started.fire();
        await sleep(30);
        finished = true;
        return "done";
      },
    });
    kernel.inject(userMsg("go"));
    const run = runner.run();
    await started.promise;
    runner.abort();
    const result = await run;
    // The effect cannot be un-run, but the run does not hang on it either: it
    // ends where the signal ends, and the tool's own promise carries on unread.
    expect(finished).toBe(false);
    expect(result.status).toBe("aborted");
    void kernel.dispose();
  });

  it("refuses to start a tool call that had not been admitted yet", async () => {
    const kernel = Kernel.create({
      config: {
        model: { provider: "p", modelId: "m" },
        toolExecution: "sequential",
      },
    });
    const fake = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: "c1", name: "slow", arguments: {} },
          { type: "toolCall", id: "c2", name: "second", arguments: {} },
        ],
      }),
    ]);
    const ran: string[] = [];
    const started = gate();
    const runner = new Runner(kernel, { models: fake });
    kernel.tools.register({
      name: "slow",
      execute: async () => {
        ran.push("slow");
        started.fire();
        await sleep(30);
        return "slow done";
      },
    });
    kernel.tools.register({
      name: "second",
      execute: () => {
        ran.push("second");
        return "second done";
      },
    });
    kernel.inject(userMsg("go"));
    const run = runner.run();
    await started.promise;
    runner.abort();
    await run;

    // In sequential mode the second call never started; the first one finished.
    expect(ran).toEqual(["slow"]);
    void kernel.dispose();
  });
});
