/**
 * Parts of the first-time setup on a wire whose state the test writes, for states a real test
 * host cannot be put in: a model gateway whose accounts are not ready yet when the interface
 * connects (the test host's gateway is ready before any client arrives), a host without the
 * providers plugin (`startHost` always mounts it), and an `agents.create` held unanswered for as
 * long as a test needs (the real host answers before a key can land in between).
 */
import type { AgentView, LlmAccounts, LlmModel } from "@eta/client-contracts";
import type { TargetState, WireState } from "../../src/connection/types";
import { describe, expect, it, vi } from "vitest";
import { createSetupExtension } from "../../src/ext/setup";
import { readSetupFacts } from "../../src/ext/setup/first-run";
import { layerHarness } from "../ext-support/layer-ctx";
import { fakeWire } from "../ui-support/fake-wire";
import { flush, KEYS, realDelay } from "../ui-support/render";

function target(sections: Record<string, unknown>): TargetState {
  return { sections, revisions: {}, version: 1 };
}

const AGENT = { id: "a1", name: "Ada", persona: "" } as AgentView;

const NOT_READY: LlmAccounts = {
  ready: false,
  connectors: [],
  connections: [],
};
const READY: LlmAccounts = {
  ready: true,
  connectors: [{ id: "gemini", name: "Google AI Studio", flow: "api_key" }],
  connections: [],
};
const GEMINI: LlmModel = {
  id: "g1",
  connector: "gemini",
  name: "G1",
  status: "available",
  available: true,
};

/** Everything the check reads has come, except what `llm` says. */
function hostState(llm: Record<string, unknown>): Partial<WireState> {
  return {
    mounted: [
      { name: "providers", source: "bundled" },
      { name: "llm", source: "bundled" },
    ] as WireState["mounted"],
    targets: {
      providers: target({ config: { providers: [], revision: "r" } }),
      personas: target({ cards: [] }),
      agents: target({ list: [AGENT] }),
      llm: target(llm),
    },
  };
}

/** A fake wire that keeps which targets are held now and which were ever asked for. */
function trackedWire(state: Partial<WireState>) {
  const wire = fakeWire(state);
  const asked: string[] = [];
  const held = new Map<string, number>();
  wire.subscribe = (name) => {
    asked.push(name);
    held.set(name, (held.get(name) ?? 0) + 1);
    return () => held.set(name, (held.get(name) ?? 1) - 1);
  };
  const holds = (name: string) => (held.get(name) ?? 0) > 0;
  return { wire, asked, holds };
}

describe("readSetupFacts with the model gateway", () => {
  it("waits for the gateway's accounts to be ready, holding the gateway's target meanwhile", async () => {
    const { wire, asked, holds } = trackedWire(
      hostState({ accounts: NOT_READY, models: [] }),
    );
    let facts: Awaited<ReturnType<typeof readSetupFacts>> | "pending" =
      "pending";
    const reading = readSetupFacts(wire, "en", 5_000).then((found) => {
      facts = found;
    });
    await flush();
    expect(facts).toBe("pending");
    expect(asked).toContain("llm");
    expect(holds("llm")).toBe(true);

    wire.store.setState((state) => ({
      targets: {
        ...state.targets,
        llm: target({ accounts: READY, models: [GEMINI] }),
      },
    }));
    await reading;
    expect(facts).not.toBe("pending");
    const found = facts as unknown as Awaited<
      ReturnType<typeof readSetupFacts>
    >;
    expect(found?.models.map((model) => [model.id, model.available])).toEqual([
      ["llm:g1", true],
    ]);
    expect(holds("llm")).toBe(false);
  });

  it("gives up after its deadline and lets every target go", async () => {
    const { wire, holds } = trackedWire(
      hostState({ accounts: NOT_READY, models: [] }),
    );
    expect(await readSetupFacts(wire, "en", 50)).toBeUndefined();
    for (const name of ["providers", "personas", "agents", "llm"])
      expect(holds(name)).toBe(false);
  });
});

describe("readSetupFacts with copies the host is not keeping up to date", () => {
  /** A copy that came with `hello`, or whose last reader left: version 0. */
  function unfollowed(sections: Record<string, unknown>): TargetState {
    return { sections, revisions: {}, version: 0 };
  }

  it.each(["providers", "personas", "agents", "llm"])(
    "does not decide while the %s copy is one the host is not keeping up to date",
    async (name) => {
      const state = hostState({ accounts: READY, models: [GEMINI] });
      const held = state.targets![name]!;
      state.targets![name] = unfollowed(held.sections);
      const { wire, holds } = trackedWire(state);
      expect(await readSetupFacts(wire, "en", 50)).toBeUndefined();
      expect(holds(name)).toBe(false);
    },
  );
});

async function setupOn(state: Partial<WireState>) {
  const h = layerHarness({ state, columns: 100 });
  await h.open(createSetupExtension().commands![0]!);
  return h;
}

describe("the setup layer without the providers' config", () => {
  it("says the host has no providers plugin, and leaves on Esc", async () => {
    const h = await setupOn({ mounted: [] });
    expect(h.text()).toContain("This host has no providers plugin");
    expect(h.text()).not.toContain("Reading the host");
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
    expect(h.notes.join("\n")).toContain("/setup");
  });

  it("passes on the providers plugin's load error", async () => {
    const h = await setupOn({
      mounted: [
        {
          name: "providers",
          source: "bundled",
          error: "config.json is broken",
        },
      ] as WireState["mounted"],
    });
    expect(h.text()).toContain("config.json is broken");
  });

  it("leaves on Esc while it is still reading the host", async () => {
    const h = await setupOn({
      mounted: [
        { name: "providers", source: "bundled" },
      ] as WireState["mounted"],
    });
    await realDelay(200);
    expect(h.text()).toContain("Reading the host");
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
  });
});

describe("the agents step while it creates", () => {
  // Ids differ from names: a step that matched agents to cards by name would show.
  const card = (name: string) => ({
    id: `p-${name}`,
    name,
    description: "",
    custom: false,
  });

  /**
   * A host with a usable model, three cards, no agents, and creates the test answers. `agents`
   * is the copy of the agents the wire holds at first.
   */
  async function renderCreating(
    agents: TargetState = target({ list: [] as AgentView[] }),
  ) {
    const h = await setupOn({
      mounted: [
        { name: "providers", source: "bundled" },
      ] as WireState["mounted"],
      targets: {
        providers: target({
          config: {
            providers: [
              {
                id: "local",
                kind: "openai-compatible",
                hasApiKey: false,
                models: [{ id: "m1" }],
              },
            ],
            revision: "r",
          },
        }),
        personas: target({ cards: [card("Ann"), card("Bea"), card("Cat")] }),
        agents,
      },
    });
    const names = () =>
      h.calls.map((call) => (call.args as { name: string }).name);
    const answer = (index: number, failure?: Error) =>
      failure === undefined
        ? h.calls[index]!.answer({ agent: {} })
        : h.calls[index]!.fail(failure);
    const line = (name: string) =>
      h
        .text()
        .split("\n")
        .find((row) => row.includes(` ${name}`)) ?? "";
    return { h, names, answer, line };
  }

  /** An agent wearing the card named `name`, under another name. */
  const wearing = (name: string) =>
    ({
      id: `agent-${name}`,
      name: `${name} agent`,
      persona: `p-${name}`,
    }) as AgentView;

  it("takes no ticks while a create is unanswered, and keeps the ticks made before it", async () => {
    const { h, names, answer, line } = await renderCreating();
    expect(line("Bea")).toContain("[x]");
    // Untick Bea before creating, then leave the marker on Cat.
    await h.press(KEYS.down, " ");
    expect(line("Bea")).toContain("[ ]");
    await h.press(KEYS.down, KEYS.enter);
    expect(names()).toEqual(["Ann"]);
    expect(h.text()).toContain("↑↓ move · Esc leave");
    expect(h.text()).not.toContain("Enter create");
    expect(h.text()).not.toContain("Space tick");
    expect(h.text()).toContain("Creating Ann…");

    // Ann's create hangs: Space on Cat changes nothing, and ← does not leave.
    await h.press(" ", KEYS.left);
    expect(h.closed()).toBe(0);
    expect(line("Cat")).toContain("[x]");
    expect(line("Bea")).toContain("[ ]");

    // The host refuses Ann: the step stays, with the ticks as they were before Enter.
    await answer(0, new Error("refused"));
    expect(h.text()).toContain("refused");
    expect(line("Ann")).toContain("[x]");
    expect(line("Bea")).toContain("[ ]");
    expect(line("Cat")).toContain("[x]");

    // Again, answered this time: Ann and Cat, never Bea.
    await h.press(KEYS.enter);
    await answer(1);
    await answer(2);
    expect(names()).toEqual(["Ann", "Ann", "Cat"]);
    expect(h.notes).toEqual([
      "Agents created: 2. Type /new to start your first conversation.",
    ]);
  });

  it("leaves on Esc while creating, and still says what was created", async () => {
    const { h, names, answer } = await renderCreating();
    await h.press(KEYS.enter);
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
    await answer(0);
    await answer(1);
    await answer(2);
    expect(names()).toEqual(["Ann", "Bea", "Cat"]);
    expect(h.notes).toEqual([
      "Setup left. Type /setup to come back.",
      "Agents created: 3. Type /new to start your first conversation.",
    ]);
  });

  it("tells a create that failed after the layer closed", async () => {
    const { h, answer } = await renderCreating();
    await h.press(KEYS.enter);
    await h.closeFromOutside();
    await answer(0, new Error("refused"));
    expect(h.errors).toEqual(["Ann was not created: Error: refused"]);
  });

  it("skips a card that got an agent on the host while an earlier card was being created", async () => {
    const { h, names, answer } = await renderCreating();
    await h.press(KEYS.enter);
    expect(names()).toEqual(["Ann"]);

    // Another client gives Bea an agent while Ann's create is unanswered.
    await h.push({ agents: { list: [wearing("Bea")] } });
    await answer(0);
    await answer(1);
    expect(names()).toEqual(["Ann", "Cat"]);
  });

  it("on Enter over a hello copy of the agents, creates nothing until the host's list comes, then skips the cards it shows worn", async () => {
    const { h, names, answer } = await renderCreating({
      sections: { list: [] },
      revisions: {},
      version: 0,
    });
    await h.press(KEYS.enter);
    expect(h.calls).toEqual([]);
    expect(h.text()).toContain("Reading the host");

    await h.push({ agents: { list: [wearing("Ann")] } });
    await answer(0);
    await answer(1);
    expect(names()).toEqual(["Bea", "Cat"]);
  });

  it("when the host's list does not come in time, creates nothing, says so, and creates on Enter once it has come", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { h, names, answer, line } = await renderCreating({
        sections: { list: [] },
        revisions: {},
        version: 0,
      });
      await h.press(KEYS.enter);
      vi.advanceTimersByTime(10_000);
      await h.settle();
      expect(h.text()).toContain("Cannot read the host's agents right now");
      expect(h.calls).toEqual([]);
      // Not busy any more: a tick changes again.
      await h.press(" ");
      expect(line("Ann")).toContain("[ ]");
      await h.press(" ");
      expect(line("Ann")).toContain("[x]");

      await h.push({ agents: { list: [wearing("Ann")] } });
      await h.press(KEYS.enter);
      await answer(0);
      await answer(1);
      expect(names()).toEqual(["Bea", "Cat"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
