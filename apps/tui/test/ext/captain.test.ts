import { describe, expect, it } from "vitest";
import { WireError } from "../../src/connection/wire";
import captain from "../../src/ext/captain";
import model from "../../src/ext/model";
import { Lines } from "../../src/ui/components/lines";
import { held, stubShell, target } from "../manage/stub-shell";

const ENTER = "\r";
const ESC = "\u001B";

const command = captain.commands![0]!;

const agent = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  runtime: "eta",
  model: null,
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
      models: [{ id: "m1" }],
    },
  ],
};

function world(
  options: { columns?: number; rows?: number; locale?: "en" | "zh" } = {},
) {
  const shell = stubShell({
    ...options,
    targets: {
      agents: target({
        list: [
          agent("ada", "Ada"),
          agent("cap", "Captain", { systemRole: "captain" }),
        ],
      }),
      providers: target({ config: providers }),
      captain: target({
        identity: { agentId: "cap", model: null, conversationId: "chat" },
      }),
    },
  });
  return shell;
}

const openModel = async (shell: ReturnType<typeof world>, query = "") => {
  await model.commands![0]!.run(shell.ctx, query);
  await shell.settle();
};

describe("/captain", () => {
  it("needs the op that makes Captain's conversation", () => {
    expect(command.name).toBe("captain");
    expect(command.requiredOps).toEqual(["captain.direct"]);
  });

  it("asks the host for the conversation, which it makes if need be, and opens it", async () => {
    const shell = world();
    shell.handlers.set("captain.direct", () => ({ conversationId: "chat" }));
    await command.run(shell.ctx, "");
    expect(shell.calls).toEqual([{ op: "captain.direct", args: {} }]);
    expect(shell.tabs()).toEqual([{ kind: "conversation", id: "chat" }]);
  });

  it.each([
    ["typed", (shell: ReturnType<typeof world>) => shell.screen.press("x")],
    [
      "switched away",
      async (shell: ReturnType<typeof world>) =>
        shell.screen.show(new Lines(() => "elsewhere")),
    ],
  ])(
    "does not change tabs under a user who has %s meanwhile",
    async (_name, act) => {
      const shell = world();
      const direct = held<{ conversationId: string }>();
      shell.handlers.set("captain.direct", () => direct.promise);
      shell.screen.show(new Lines(() => "before"));
      const run = command.run(shell.ctx, "");
      await act(shell);
      direct.answer({ conversationId: "chat" });
      await run;
      expect(shell.tabs()).toEqual([]);
      expect(shell.notices()?.text).toContain("/captain");
    },
  );

  it.each([
    ["en", "Not connected to the host"],
    ["zh", "没有连上 host"],
  ] as const)("says why it did not, in %s", async (locale, text) => {
    const shell = world({ locale });
    shell.handlers.set("captain.direct", () => {
      throw new WireError("disconnected", "gone");
    });
    await command.run(shell.ctx, "");
    expect(shell.notices()?.text).toContain(text);
    expect(shell.tabs()).toEqual([]);
  });
});

describe("/model in Captain's conversation", () => {
  it("sets Captain's model, which was never set", async () => {
    const shell = world();
    shell.handlers.set("captain.setModel", () => ({ identity: {} }));
    shell.ctx.openTab({ kind: "conversation", id: "chat" });
    await openModel(shell);
    expect(shell.text()).toContain("Model for Captain");
    await shell.screen.press(ENTER);
    await shell.screen.press(ENTER);
    await shell.settle();
    expect(shell.calls).toEqual([
      {
        op: "captain.setModel",
        args: { model: "local:m1", thinkingLevel: null },
      },
    ]);
    expect(shell.notices()?.text).toContain("Captain");
    expect(shell.layers()).toBe(0);
  });

  it("closes on Esc from the models", async () => {
    const shell = world();
    shell.ctx.openTab({ kind: "conversation", id: "chat" });
    await openModel(shell);
    await shell.screen.press(ESC);
    expect(shell.layers()).toBe(0);
  });

  it("still sets another agent's model when one is named", async () => {
    const shell = world();
    shell.ctx.openTab({ kind: "conversation", id: "chat" });
    await openModel(shell, "Ada");
    expect(shell.text()).toContain("Model for Ada");
  });

  it("leaves Captain out of the list anywhere else", async () => {
    const shell = world();
    shell.ctx.openTab({ kind: "conversation", id: "other" });
    await openModel(shell);
    expect(shell.text()).toContain("Which agent?");
    expect(shell.text()).not.toContain("Captain");
  });
});
