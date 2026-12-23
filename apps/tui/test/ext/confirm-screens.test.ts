import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it } from "vitest";
import approvals from "../../src/ext/approvals";
import machines from "../../src/ext/machines";
import providers from "../../src/ext/providers";
import { layerHarness, target } from "../ext-support/layer-ctx";
import { KEYS, realDelay } from "../ui-support/render";

const DOWN = KEYS.down;
const read = () => realDelay(700);

async function removingMachine() {
  const h = layerHarness({
    state: {
      targets: {
        machines: target({
          list: [{ id: "box", kind: "daemon", name: "box", status: "offline" }],
        }),
      },
    },
  });
  await h.open(machines.commands![0]!);
  await h.press(KEYS.enter, KEYS.enter);
  await h.calls[0]!.answer({
    machine: { id: "box", name: "box" },
    agents: [],
    projects: [],
    conversations: [],
    activeRuns: 0,
    activeReplies: 0,
  });
  return { h, op: "machines.remove" };
}

async function removingAccount() {
  const h = layerHarness({
    state: {
      mounted: [
        { name: "providers", source: "bundled" },
        { name: "llm", source: "bundled" },
      ] as never,
      targets: {
        providers: target({ config: { providers: [], revision: "r" } }),
        llm: target({
          accounts: {
            ready: true,
            connectors: [],
            connections: [
              {
                id: "a1",
                connector: "gemini",
                label: "one",
                state: "active",
                createdAt: "2026-01-01T00:00:00Z",
              },
            ],
          },
          models: [],
        }),
      },
    },
  });
  await h.open(providers.commands![0]!);
  await h.press(KEYS.enter, DOWN, KEYS.enter);
  return { h, op: "llm.remove" };
}

const called = (h: LayerHarness, op: string) =>
  h.calls.filter((call) => call.op === op).length;

describe("a screen that removes something on Enter", () => {
  it.each([
    ["/machines", removingMachine],
    ["/providers", removingAccount],
  ])("%s takes Enter only once it could be read", async (_name, open) => {
    const { h, op } = await open();
    await h.press(KEYS.enter);
    expect(called(h, op)).toBe(0);
    await read();
    await h.press(KEYS.enter);
    expect(called(h, op)).toBe(1);
  });
});

describe("/approvals with d held down", () => {
  it("deletes one tool, not one per repeat", async () => {
    let tools = ["alpha", "beta", "gamma", "delta"];
    const push = (h: LayerHarness) =>
      h.push({ inbox: { approvals: { tools } } });
    const h = layerHarness({
      state: { targets: { inbox: target({ approvals: { tools } }) } },
    });
    await h.open(approvals.commands![0]!);
    await read();
    for (const after of [0, 500, 30, 30, 30]) {
      await realDelay(after);
      const before = h.calls.length;
      await h.press("d");
      if (h.calls.length === before) continue;
      tools = (h.calls.at(-1)!.args as { tools: string[] }).tools;
      await h.calls.at(-1)!.answer();
      await push(h);
    }
    expect(tools).toEqual(["beta", "gamma", "delta"]);
  });
});
