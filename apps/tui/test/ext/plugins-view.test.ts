import type { AgentView, PluginView } from "@eta/client-contracts";
import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it } from "vitest";
import plugins from "../../src/ext/plugins";
import { layerHarness, refused, target } from "../ext-support/layer-ctx";
import { KEYS } from "../ui-support/render";

const command = plugins.commands![0]!;
const SPACE = " ";
const END = "\u001B[F";

const plugin = (name: string, extra: Partial<PluginView> = {}): PluginView =>
  ({
    name,
    version: "1.0.0",
    description: `The ${name} plugin.`,
    state: "ready",
    problem: null,
    skills: [],
    servers: [],
    agents: [],
    ...extra,
  }) as PluginView;

const agent = (id: string, on: string[] = []): AgentView =>
  ({ id, name: id, plugins: on }) as AgentView;

async function opened(
  list: PluginView[],
  agents: AgentView[],
  options: Parameters<typeof layerHarness>[0] = {},
): Promise<LayerHarness> {
  const h = layerHarness({
    state: {
      targets: {
        plugins: target({ list }),
        agents: target({ list: agents }),
      },
    },
    ...options,
  });
  await h.open(command);
  return h;
}

describe("/plugins view", () => {
  it.each([
    ["en", "No plugins on this host"],
    ["zh", "这台 host 上没有插件"],
  ] as const)("says there are none, in %s", async (locale, text) => {
    const h = await opened([], [], { locale });
    expect(h.text()).toContain(text);
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
  });

  it("waits visibly, sends once, lists refusals with the agent's name, and can try again", async () => {
    const h = await opened([plugin("p")], [agent("ada"), agent("bea")]);
    await h.press(KEYS.enter, SPACE, KEYS.down, SPACE, KEYS.enter, KEYS.enter);
    expect(h.calls.map((c) => c.args)).toEqual([
      { agentId: "ada", plugins: ["p"] },
      { agentId: "bea", plugins: ["p"] },
    ]);
    expect(h.text()).toContain("Applying…");
    await h.calls[0]!.answer();
    await h.calls[1]!.fail(refused("not allowed"));
    expect(h.text()).not.toContain("Applying…");
    expect(h.text()).toContain("Not changed for:");
    expect(h.text()).toContain("bea: not allowed");
    await h.press(SPACE, KEYS.enter);
    expect(h.calls).toHaveLength(3);
    expect(h.text()).not.toContain("Not changed for:");
  });

  const applying = async () => {
    const h = await opened([plugin("p")], [agent("ada"), agent("bea")]);
    await h.press(KEYS.enter, SPACE, KEYS.enter);
    expect(h.text()).toContain("Applying…");
    expect(h.text()).toContain("↑↓ move · Space tick · Esc back");
    expect(h.text()).not.toContain("Enter apply");
    return h;
  };

  it.each([
    ["Esc", (h: LayerHarness) => h.press(KEYS.escape)],
    ["the layer closing", (h: LayerHarness) => h.closeFromOutside()],
  ])("tells a change refused after %s as a notice", async (_, leave) => {
    const h = await applying();
    await leave(h);
    await h.calls[0]!.fail(refused("not allowed"));
    expect(h.errors).toEqual(["p was not changed for ada: not allowed"]);
  });

  it("keeps a tick made while the earlier ones are applied", async () => {
    const h = await applying();
    await h.press(KEYS.down, SPACE);
    await h.calls[0]!.answer();
    await h.push({ agents: { list: [agent("ada", ["p"]), agent("bea")] } });
    await h.press(KEYS.enter);
    expect(h.calls[1]!.args).toEqual({ agentId: "bea", plugins: ["p"] });
    expect(h.calls).toHaveLength(2);
  });

  it("keeps an untick made of an agent while it is being given the plugin", async () => {
    const h = await applying();
    await h.press(SPACE);
    await h.calls[0]!.answer();
    await h.push({ agents: { list: [agent("ada", ["p"]), agent("bea")] } });
    await h.press(KEYS.enter);
    expect(h.calls[1]!.args).toEqual({ agentId: "ada", plugins: [] });
  });

  it("goes back while applying, and a reply after that lands nowhere", async () => {
    const h = await opened([plugin("p")], [agent("ada")]);
    await h.press(KEYS.enter, SPACE, KEYS.enter, KEYS.escape);
    expect(h.text()).toContain("Enter open");
    await h.calls[0]!.fail(refused("late"));
    expect(h.text()).not.toContain("late");
    await h.press(KEYS.enter);
    expect(h.text()).toContain("[ ] ada");
  });

  it("does not send a tick for an agent that was removed", async () => {
    const h = await opened([plugin("p")], [agent("ada"), agent("bea")]);
    await h.press(KEYS.enter, SPACE, KEYS.down, SPACE);
    await h.push({ agents: { list: [agent("bea")] } });
    await h.press(KEYS.enter);
    expect(h.calls.map((c) => c.args)).toEqual([
      { agentId: "bea", plugins: ["p"] },
    ]);
  });

  it("says a plugin removed while open is gone and ticks nothing", async () => {
    const h = await opened([plugin("p")], [agent("ada")]);
    await h.press(KEYS.enter);
    await h.push({ plugins: { list: [] } });
    expect(h.text()).toContain("This plugin is no longer on the host.");
    await h.press(SPACE, KEYS.enter);
    expect(h.calls).toEqual([]);
  });

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the marked agent and the keys hint visible at %ix%i",
    async (columns, rows) => {
      const h = await opened(
        [plugin("p", { description: "d ".repeat(300) })],
        Array.from({ length: 20 }, (_, i) => agent(`a${i + 10}`)),
        { columns, rows },
      );
      await h.press(KEYS.enter, END);
      expect(h.text()).toContain("❯ [ ] a29");
      expect(h.text()).toContain("Space tick");
    },
  );
});
