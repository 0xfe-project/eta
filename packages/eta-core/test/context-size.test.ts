import type { ContextPartStats } from "../src/types/events";
/**
 * What a turn's context estimate costs.
 *
 * The estimate walks the whole transcript to say what the context is worth,
 * and a session that carries pictures carries megabytes of base64 in them:
 * measuring the conversation used to mean building a JSON copy of all of it,
 * every turn, only to throw it away right after. These tests are about the
 * work the estimate does — and about the numbers it reports, because a
 * cheaper estimate that says something else is not a cheaper estimate.
 */
import type { AgentMessage } from "../src/types/messages";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Kernel, Runner } from "../src/index";
import { kernelOn } from "../src/types/events";

/** A text every message of this test carries, so it can be counted in the JSON. */
const marker = (name: string): string => `marker:${name}`;

const userMsg = (name: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text: `${marker(name)} hello` }],
  timestamp: 0,
});

function setup(turns: number, transcript: readonly AgentMessage[] = []) {
  const kernel = Kernel.create();
  const models = fakeModels(
    Array.from({ length: turns }, () => assistantMessage()),
  );
  const runner = new Runner(kernel, { models, initialTranscript: transcript });
  const estimates: ContextPartStats[] = [];
  const off = kernelOn(kernel.ctx)("turn:start", (payload) => {
    estimates.push(payload.contextParts);
  });
  return {
    kernel,
    runner,
    estimates,
    dispose: () => {
      off();
      void kernel.dispose();
    },
  };
}

const stringify = vi.spyOn(JSON, "stringify");

afterEach(() => {
  stringify.mockClear();
});

/** How many times the content of the message named `name` was built as JSON. */
function measured(name: string): number {
  return stringify.mock.calls.filter(
    ([value]) =>
      Array.isArray(value) &&
      value.some(
        (part) =>
          typeof part === "object" &&
          part !== null &&
          typeof (part as { text?: unknown }).text === "string" &&
          (part as { text: string }).text.startsWith(marker(name)),
      ),
  ).length;
}

describe("the context estimate", () => {
  it("measures a message once, and reuses what it measured", async () => {
    const { kernel, runner, dispose } = setup(2);
    kernel.inject(userMsg("first"));
    await runner.run();
    expect(measured("first")).toBe(1);

    kernel.inject(userMsg("second"));
    await runner.run();
    // The first message is not measured again: the second turn reads the size
    // the first turn measured, and only the message that is new is measured.
    expect(measured("first")).toBe(1);
    expect(measured("second")).toBe(1);
    dispose();
  });

  it("reports the numbers it has always reported", async () => {
    const { kernel, runner, estimates, dispose } = setup(1);
    kernel.inject(userMsg("first"));
    await runner.run();
    const estimate = estimates[0]!;
    // The user's message is the whole cost of the turn: its content is one
    // text part, and the JSON of it is what the estimate measures.
    const chars = JSON.stringify(userMsg("first").content).length;
    expect(estimate.user).toBe(Math.ceil(chars / 4));
    expect(estimate.assistant).toBe(0);
    expect(estimate.system).toBe(0);
    expect(estimate.toolDefs).toBe(Math.ceil(JSON.stringify([]).length / 4));
    expect(estimate.total).toBe(
      estimate.system + estimate.user + estimate.assistant + estimate.toolDefs,
    );
    dispose();
  });

  it("measures a message that grew since it was measured", async () => {
    const message = userMsg("first");
    const { kernel, runner, estimates, dispose } = setup(2, [message]);
    kernel.inject(userMsg("second"));
    await runner.run();
    const before = estimates[0]!.user;

    // A message in the transcript does not change, but the estimate does not
    // assume that of a content it has measured: a content that grew is
    // measured again, because the number has to be the one it is now.
    message.content.push({ type: "text" as const, text: "more" });
    await runner.run();
    expect(estimates[1]!.user).toBeGreaterThan(before);
    dispose();
  });
});
