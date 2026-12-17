import type { AssistantMessage } from "../src/index";
import type { AgentMessage } from "../src/types/messages";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { isEmptyStop, Kernel, Runner } from "../src/index";

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});
const nudge = (kind: string) => (): AgentMessage => userMsg(`[${kind}]`);
const answer = (text: string): AssistantMessage =>
  assistantMessage({ content: [{ type: "text", text }], stopReason: "stop" });

function setup(script: AssistantMessage[]) {
  const kernel = Kernel.create({
    config: { model: { provider: "p", modelId: "m" } },
  });
  const fake = fakeModels(script);
  const runner = new Runner(kernel, {
    models: fake,
    boundary: {
      nudgeEmpty: nudge("resume-empty"),
    },
  });
  return {
    kernel,
    runner,
    fake,
    dispose: () => void kernel.dispose(),
  };
}

describe("run boundary: empty-response guard", () => {
  const empty = (): AssistantMessage =>
    assistantMessage({ content: [], stopReason: "stop" });

  it("empty stop gets nudged back within the budget, then gives up", async () => {
    const { kernel, runner, fake, dispose } = setup([
      empty(),
      empty(),
      empty(),
      answer("finally"),
    ]);
    kernel.inject(userMsg("go"));
    await runner.run();
    expect(fake.calls).toHaveLength(3);
    const users = runner.getTranscript().filter((m) => m.role === "user");
    expect(
      users.filter((m) => JSON.stringify(m.content).includes("resume-empty")),
    ).toHaveLength(2);
    dispose();
  });

  it("a non-empty stop resets the empty budget for the next run", async () => {
    const { kernel, runner, fake, dispose } = setup([
      empty(),
      answer("noise"),
      empty(),
      answer("fine"),
    ]);
    kernel.inject(userMsg("go"));
    await runner.run();
    expect(fake.calls).toHaveLength(2);
    kernel.inject(userMsg("again"));
    await runner.run();
    expect(fake.calls).toHaveLength(4);
    dispose();
  });

  it("isEmptyStop recognizes blank-text and empty-content stops only", () => {
    expect(isEmptyStop(empty())).toBe(true);
    expect(isEmptyStop(answer("   "))).toBe(true);
    expect(isEmptyStop(answer("hi"))).toBe(false);
    expect(
      isEmptyStop(assistantMessage({ stopReason: "toolUse", content: [] })),
    ).toBe(false);
  });
});
