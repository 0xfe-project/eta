import type { StubShell } from "../manage/stub-shell";
import { describe, expect, it } from "vitest";
import model from "../../src/ext/model";
import { held, marked, stubShell, target } from "../manage/stub-shell";
import { realDelay } from "../ui-support/render";

const ENTER = "\r";
const ESC = "\u001B";
const DOWN = "\u001B[B";

const agent = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  runtime: "eta",
  model: "local:m1",
  thinkingLevel: null,
  machineId: null,
  systemRole: null,
  ...over,
});

const providers = {
  providers: [
    {
      id: "local",
      kind: "openai-compatible",
      baseUrl: "https://a.example/v1",
      apiKey: "k",
      models: [{ id: "m1" }, { id: "m2" }],
    },
  ],
};

const agents = [agent("a", "Ada"), agent("b", "Ben")];

function world(
  list: object[] = agents,
  options: { columns?: number; rows?: number; locale?: "en" | "zh" } = {},
) {
  return stubShell({
    ...options,
    targets: {
      agents: target({ list }),
      providers: target({ config: providers }),
    },
  });
}

async function open(shell: StubShell, query = "") {
  await model.commands![0]!.run(shell.ctx, query);
  await shell.settle();
}

async function toThinking(shell: StubShell) {
  await open(shell, "Ada");
  await shell.screen.press(ENTER);
  expect(shell.text()).toContain("Thinking for Ada");
}

const updates = (shell: StubShell) =>
  shell.calls.filter((call) => call.op === "agents.update");

describe("/model while the host is waited for", () => {
  it("shows it is waiting for the agents, then lists them", async () => {
    const shell = stubShell();
    await open(shell);
    await realDelay(200);
    expect(shell.text()).toContain("Loading agents");
    shell.update({ agents: target({ list: agents }) });
    expect(marked(shell)).toContain("Ada");
  });

  it("follows agents that go while open, and says when none are left", async () => {
    const shell = world();
    await open(shell);
    await shell.screen.press(DOWN);
    shell.update({ agents: target({ list: agents.slice(0, 1) }) });
    expect(marked(shell)).toContain("Ada");
    shell.update({ agents: target({ list: [] }) });
    expect(shell.text()).toContain("No agents yet");
    await shell.screen.press(ENTER);
    expect(shell.text()).toContain("Which agent?");
  });

  it("closes on Esc while saving, and reports the reply in the status area", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("agents.update", () => reply.promise);
    await toThinking(shell);
    await shell.screen.press(ENTER);
    await shell.screen.press(ENTER);
    expect(shell.text()).toContain("Saving…");
    expect(shell.text()).toContain("Esc close");
    expect(shell.text()).not.toContain("Enter save");
    expect(updates(shell)).toHaveLength(1);
    await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
    reply.answer({});
    await shell.settle();
    expect(shell.notices()?.text).toContain("Ada now uses local / m1");
    expect(shell.layers()).toBe(0);
  });

  it("reports a refusal that comes after the layer closed in the status area", async () => {
    const shell = world();
    const reply = held<unknown>();
    shell.handlers.set("agents.update", () => reply.promise);
    await toThinking(shell);
    await shell.screen.press(ENTER);
    await shell.screen.press(ESC);
    reply.refuse(new Error("no such agent"));
    await shell.settle();
    expect(shell.notices()?.text).toContain("no such agent");
    expect(shell.notices()?.tone).toBe("error");
  });

  it("keeps a refusal on the layer and saves on the next Enter", async () => {
    const shell = world();
    let refuse = true;
    shell.handlers.set("agents.update", () => {
      if (refuse) throw new Error("no such agent");
      return {};
    });
    await toThinking(shell);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.text()).toContain("no such agent");
    refuse = false;
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.layers()).toBe(0);
  });

  it("shows why the runtimes could not be asked, and Esc goes back", async () => {
    const shell = world([
      agent("c", "Cody", { runtime: "claude", model: null }),
      agent("b", "Ben"),
    ]);
    shell.handlers.set("agents.runtimes", () => {
      throw new Error("machine offline");
    });
    await open(shell, "Cody");
    await shell.settle();
    expect(shell.text()).toContain("machine offline");
    await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
  });

  it("drops a runtimes answer that comes after the layer closed", async () => {
    const shell = world([agent("c", "Cody", { runtime: "claude" })]);
    const reply = held<unknown>();
    shell.handlers.set("agents.runtimes", () => reply.promise);
    await open(shell, "Cody");
    await realDelay(200);
    expect(shell.text()).toContain("Asking the machine");
    await shell.screen.press(ESC);
    reply.answer({ runtimes: [] });
    await shell.settle();
    expect(shell.layers()).toBe(0);
    expect(shell.subscribed).toEqual([]);
  });

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the marked model and the footer at %i×%i",
    async (columns, rows) => {
      const shell = world(agents, { columns, rows });
      await open(shell, "Ada");
      await shell.screen.press(DOWN);
      expect(marked(shell)).toContain("m2");
      expect(shell.text()).toContain("Esc");
      expect(shell.text().split("\n").length).toBeLessThanOrEqual(rows);
    },
  );

  it("speaks Chinese", async () => {
    const shell = world(agents, { locale: "zh" });
    await open(shell, "Ada");
    expect(shell.text()).toContain("Ada 的模型");
  });
});
