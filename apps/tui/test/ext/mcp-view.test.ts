import type { McpServerView } from "@eta/client-contracts";
import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it } from "vitest";
import mcp from "../../src/ext/mcp";
import { layerHarness, refused, target } from "../ext-support/layer-ctx";
import { KEYS } from "../ui-support/render";

const command = mcp.commands![0]!;

const server = (
  name: string,
  extra: Partial<McpServerView> = {},
): McpServerView => ({
  agentId: "a1",
  agentName: "Ada",
  server: name,
  source: "~/.eta/mcp.json",
  transport: "http",
  lifecycle: "lazy",
  state: "not-connected",
  toolCount: 0,
  error: null,
  auth: "needs_login",
  overriddenBy: null,
  overrides: null,
  ...extra,
});

async function opened(
  list: McpServerView[],
  options: Parameters<typeof layerHarness>[0] = {},
): Promise<LayerHarness> {
  const h = layerHarness({
    state: {
      targets: { mcp: target({ list }), agents: target({ list: [] }) },
    },
    ...options,
  });
  await h.open(command);
  return h;
}

const marked = (h: LayerHarness) =>
  h
    .text()
    .split("\n")
    .find((line) => line.includes("❯")) ?? "";

const signIn = async (h: LayerHarness) => {
  await h.press(KEYS.enter, KEYS.down, KEYS.down, KEYS.enter);
};

const PENDING = {
  pendingId: "p1",
  authorizationUrl: "https://auth.test/authorize?x=1",
};

describe("/mcp view", () => {
  it.each([
    ["en", "No MCP servers"],
    ["zh", "没有 MCP 服务器"],
  ] as const)("says there are none, in %s", async (locale, text) => {
    const h = await opened([], { locale });
    expect(h.text()).toContain(text);
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
  });

  it("waits visibly while connecting, connects once, and shows the host's refusal", async () => {
    const h = await opened([server("remote")]);
    await h.press(KEYS.enter, KEYS.enter, KEYS.enter);
    expect(h.calls.map((c) => [c.op, c.args])).toEqual([
      ["mcp.connect", { agentId: "a1", server: "remote" }],
    ]);
    expect(h.text()).toContain("Connecting…");
    await h.calls[0]!.answer({ ok: false, message: "server said no" });
    expect(h.text()).toContain("server said no");
    expect(h.text()).not.toContain("Connecting…");
    await h.press(KEYS.enter);
    await h.calls[1]!.answer({ ok: true });
    expect(h.text()).toContain("Connected");
    expect(h.text()).not.toContain("server said no");
  });

  it("goes back while a call is in flight, and the reply does not land on another server", async () => {
    const h = await opened([server("broken"), server("remote")]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.press(KEYS.escape);
    await h.press(KEYS.down, KEYS.enter);
    await h.calls[0]!.fail(refused("late failure"));
    expect(h.text()).toContain("remote");
    expect(h.text()).not.toContain("late failure");
  });

  it("opens the sign-in screen, submits the pasted address, keeps the host's words on a refusal", async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.calls[0]!.answer(PENDING);
    expect(h.text()).toContain(PENDING.authorizationUrl);
    await h.press(KEYS.paste("https://back?code=1"), KEYS.enter);
    expect(h.calls[1]!.args).toEqual({
      pendingId: "p1",
      callbackUrl: "https://back?code=1",
    });
    expect(h.text()).toContain("Sending…");
    await h.calls[1]!.fail(refused("state mismatch"));
    expect(h.text()).toContain("state mismatch");
    expect(h.text()).toContain("https://back?code=1");
    await h.press(KEYS.escape);
    expect(h.text()).toContain("Declared in: ~/.eta/mcp.json");
    expect(h.text()).not.toContain("state mismatch");
  });

  const sending = async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.calls[0]!.answer(PENDING);
    await h.press(KEYS.paste("https://back?code=1"), KEYS.enter);
    expect(h.text()).toContain("Sending…");
    expect(h.text()).toContain("Esc to give up");
    expect(h.text()).not.toContain("Enter to send");
    await h.press(KEYS.escape);
    expect(h.text()).toContain("Declared in: ~/.eta/mcp.json");
    expect(h.text()).not.toContain("Connecting…");
    return h;
  };

  it("leaves a sign-in being sent on Esc, and reports its failure without drawing it on the next screen", async () => {
    const h = await sending();
    await h.press(KEYS.escape);
    await h.calls[1]!.fail(refused("state mismatch"));
    expect(h.errors).toEqual(["Sign-in to remote failed: state mismatch"]);
    expect(h.text()).not.toContain("state mismatch");
    expect(h.text()).toContain("Enter open");
  });

  it("says a sign-in the user left has succeeded, once, and leaves them where they are", async () => {
    const h = await sending();
    await h.calls[1]!.answer({ ok: true });
    await h.push({ mcp: { list: [server("remote", { auth: "signed_in" })] } });
    expect(h.notes).toEqual(["Signed in to remote"]);
    expect(h.text()).toContain("Declared in: ~/.eta/mcp.json");
  });

  it("takes another action while a sign-in it left is still unanswered", async () => {
    const h = await sending();
    await h.press(KEYS.up, KEYS.up, KEYS.enter);
    expect(h.calls[2]!.op).toBe("mcp.connect");
    await h.calls[1]!.fail(refused("state mismatch"));
    expect(h.text()).toContain("Connecting…");
    expect(h.text()).not.toContain("state mismatch");
  });

  const connecting = async () => {
    const h = await opened([server("remote")]);
    await h.press(KEYS.enter, KEYS.enter);
    expect(h.text()).toContain("Connecting…");
    expect(h.text()).toContain("↑↓ move · Esc back");
    expect(h.text()).not.toContain("Enter run");
    await h.press(KEYS.escape);
    return h;
  };

  it.each([
    ["the call fails", (h: LayerHarness) => h.calls[0]!.fail(refused("down"))],
    [
      "the server cannot be reached",
      (h: LayerHarness) => h.calls[0]!.answer({ ok: false, message: "down" }),
    ],
  ])("tells a connect left with Esc when %s", async (_, settle) => {
    const h = await connecting();
    await settle(h);
    expect(h.errors).toEqual(["remote did not connect: down"]);
    expect(h.text()).not.toContain("down");
  });

  it("tells a sign-in that could not start after the layer closed", async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.closeFromOutside();
    await h.calls[0]!.fail(refused("no oauth"));
    expect(h.errors).toEqual(["Sign-in to remote failed: no oauth"]);
  });

  it("tells a sign-in being sent that fails after the layer closed", async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.calls[0]!.answer(PENDING);
    await h.press(KEYS.paste("https://back?code=1"), KEYS.enter);
    await h.closeFromOutside();
    await h.calls[1]!.fail(refused("state mismatch"));
    expect(h.errors).toEqual(["Sign-in to remote failed: state mismatch"]);
  });

  it("closes the sign-in when the list says signed in, and says so once", async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.calls[0]!.answer(PENDING);
    await h.push({ mcp: { list: [server("remote", { auth: "signed_in" })] } });
    expect(h.notes).toEqual(["Signed in to remote"]);
    expect(h.text()).not.toContain(PENDING.authorizationUrl);
    await h.push({
      mcp: { list: [server("remote", { auth: "signed_in", toolCount: 3 })] },
    });
    expect(h.notes).toHaveLength(1);
  });

  it("ignores a sign-in that starts after the user left the server", async () => {
    const h = await opened([server("remote")]);
    await signIn(h);
    await h.press(KEYS.escape);
    await h.calls[0]!.answer(PENDING);
    expect(h.text()).not.toContain(PENDING.authorizationUrl);
    expect(marked(h)).toContain("remote");
  });

  it("says the server is gone when it is removed while open", async () => {
    const h = await opened([server("remote")]);
    await h.press(KEYS.enter);
    await h.push({ mcp: { list: [] } });
    expect(h.text()).toContain("This server is no longer on the host.");
    await h.press(KEYS.escape);
    expect(h.text()).toContain("No MCP servers");
  });

  it("an answer after the layer closed changes nothing", async () => {
    const h = await opened([server("remote")]);
    await h.press(KEYS.enter, KEYS.enter);
    await h.closeFromOutside();
    await h.calls[0]!.answer({ ok: true });
    expect(h.notes).toEqual([]);
  });

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the actions and the address input visible at %ix%i",
    async (columns, rows) => {
      const h = await opened([server("remote", { error: "x ".repeat(200) })], {
        columns,
        rows,
      });
      await h.press(KEYS.enter);
      expect(marked(h)).toContain("Connect");
      await h.press(KEYS.down, KEYS.down, KEYS.enter);
      await h.calls[0]!.answer({
        ...PENDING,
        authorizationUrl: `https://auth.test/${"q".repeat(600)}`,
      });
      await h.press("zz");
      expect(h.text()).toContain("› zz");
    },
  );
});
