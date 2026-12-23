import type { LlmAccounts, LlmConnection } from "@eta/client-contracts";
import type { WireState } from "../../src/connection/types";
import type { LayerHarness } from "../ext-support/layer-ctx";
import { describe, expect, it, vi } from "vitest";
import providers from "../../src/ext/providers";
import { layerHarness, refused, target } from "../ext-support/layer-ctx";
import { KEYS, realDelay } from "../ui-support/render";

const read = () => realDelay(700);

const command = providers.commands![0]!;
const END = "\u001B[F";

const account = (id: string, label: string): LlmConnection => ({
  id,
  connector: "gemini",
  label,
  state: "active",
  createdAt: "2026-01-01T00:00:00Z",
});

const accounts = (...connections: LlmConnection[]): LlmAccounts => ({
  ready: true,
  connectors: [
    { id: "gemini", name: "Google AI Studio", flow: "api_key" },
    { id: "codex", name: "Codex", flow: "oauth_device" },
  ],
  connections,
});

const PROVIDERS = { config: { providers: [], revision: "r" } };

function gateway(list: LlmAccounts): Partial<WireState> {
  return {
    mounted: [
      { name: "providers", source: "bundled" },
      { name: "llm", source: "bundled" },
    ] as WireState["mounted"],
    targets: {
      providers: target(PROVIDERS),
      llm: target({ accounts: list, models: [] }),
    },
  };
}

async function opened(
  list: LlmAccounts = accounts(account("a1", "one"), account("a2", "two")),
  options: Parameters<typeof layerHarness>[0] = {},
): Promise<LayerHarness> {
  const h = layerHarness({ state: gateway(list), ...options });
  await h.open(command);
  return h;
}

const marked = (h: LayerHarness) =>
  h
    .text()
    .split("\n")
    .find((line) => line.includes("❯")) ?? "";

async function mark(h: LayerHarness, text: string): Promise<void> {
  for (let i = 0; i < 12 && !marked(h).includes(text); i += 1)
    await h.press(KEYS.down);
  expect(marked(h)).toContain(text);
}

const pending = (id: string) => ({
  login: {
    id,
    status: "pending",
    url: "https://example.test/device",
    userCode: "ABCD-1234",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  },
});

async function onDeviceLogin(): Promise<LayerHarness> {
  const h = await opened(accounts());
  await mark(h, "Connect Codex");
  await h.press(KEYS.enter);
  return h;
}

describe("/providers view", () => {
  it.each([
    ["en", "This host is not running the model gateway", "Esc to close"],
    ["zh", "这台 host 没有在跑模型网关", "Esc 关闭"],
  ] as const)("says there is no gateway, in %s", async (locale, text, foot) => {
    const h = layerHarness({
      locale,
      state: { targets: { providers: target(PROVIDERS) } },
    });
    await h.open(command);
    expect(h.text()).toContain(text);
    expect(h.text()).toContain(foot);
    await h.press(KEYS.escape);
    expect(h.closed()).toBe(1);
  });

  it("waits visibly on an account action, keeps the reason when it fails, and retries", async () => {
    const h = await opened();
    await mark(h, "one");
    await h.press(KEYS.enter);
    await mark(h, "Disable");
    await h.press(KEYS.enter, KEYS.enter);
    expect(h.calls.map((c) => [c.op, c.args])).toEqual([
      ["llm.setEnabled", { id: "a1", enabled: false }],
    ]);
    expect(h.text()).toContain("Working…");
    expect(h.text()).toContain("↑↓ to move · Esc to go back");
    expect(h.text()).not.toContain("Enter to choose");
    await h.calls[0]!.fail(refused("the gateway said no"));
    expect(h.text()).toContain("the gateway said no");
    expect(h.text()).not.toContain("Working…");
    await h.press(KEYS.enter);
    expect(h.calls).toHaveLength(2);
    expect(h.text()).not.toContain("the gateway said no");
    await h.calls[1]!.answer();
    expect(h.text()).toContain("Connect Codex");
  });

  it.each([
    ["Disable", ["llm.setEnabled"], "one was not changed: the gateway said no"],
    ["Remove", ["llm.remove"], "one was not removed: the gateway said no"],
  ])(
    "leaves a running %s on Esc and tells its failure as a notice",
    async (action, ops, notice) => {
      const h = await opened();
      await mark(h, "one");
      await h.press(KEYS.enter);
      await mark(h, action);
      await h.press(KEYS.enter);
      if (action === "Remove") {
        await read();
        await h.press(KEYS.enter);
      }
      await h.press(KEYS.escape);
      expect(h.text()).toContain("Connect Codex");
      expect(h.calls.map((c) => c.op)).toEqual(ops);
      await h.calls[0]!.fail(refused("the gateway said no"));
      expect(h.errors).toEqual([notice]);
      expect(h.text()).not.toContain("the gateway said no");
    },
  );

  it("removes only after the second Enter, then says so and goes back", async () => {
    const h = await opened();
    await mark(h, "two");
    await h.press(KEYS.enter);
    await mark(h, "Remove");
    await h.press(KEYS.enter);
    expect(h.calls).toEqual([]);
    expect(h.text()).toContain("Remove two?");
    await read();
    await h.press(KEYS.enter);
    expect(h.calls.map((c) => [c.op, c.args])).toEqual([
      ["llm.remove", { id: "a2" }],
    ]);
    expect(h.text()).not.toContain("Enter to remove");
    expect(h.text()).toContain("Esc to go back");
    await h.calls[0]!.answer();
    expect(h.notes).toEqual(["Removed two"]);
    expect(h.text()).toContain("Connect Codex");
  });

  it("keeps the marker on an account while others come and go, and moves it when that one goes", async () => {
    const h = await opened();
    await mark(h, "two");
    await h.push({
      llm: {
        accounts: accounts(account("a0", "zero"), account("a2", "two")),
        models: [],
      },
    });
    expect(marked(h)).toContain("two");
    await h.push({
      llm: { accounts: accounts(account("a0", "zero")), models: [] },
    });
    const now = marked(h);
    expect(now).not.toBe("");
    await h.press(KEYS.enter);
    expect(h.text()).toContain(now.includes("zero") ? "Disable" : "API key");
  });

  it("masks a key on screen and keeps it out of the error even when the host echoes it", async () => {
    const key = "sk-very-secret-123";
    const h = await opened(accounts());
    await mark(h, "Connect Google AI Studio");
    await h.press(KEYS.enter);
    await h.press(KEYS.paste(key));
    expect(h.screen.raw().join("\n")).not.toContain("secret");
    expect(h.text()).toContain("*".repeat(key.length));
    await h.press(KEYS.enter);
    expect(h.text()).toContain("Checking the key…");
    await h.calls[0]!.answer({ login: { id: "l1" } });
    expect(h.calls[1]!.args).toEqual({ id: "l1", apiKey: key });
    await h.calls[1]!.fail(refused(`bad key ${key} refused`));
    expect(h.screen.raw().join("\n")).not.toContain("secret");
    expect(h.text()).toContain("bad key *** refused");
    expect(h.text()).toContain("*".repeat(key.length));
    await h.press(KEYS.escape);
    expect(h.text()).toContain("Connect Codex");
    expect(h.screen.raw().join("\n")).not.toContain("*".repeat(key.length));
  });

  it.each([
    ["Disable", "one was not changed: locked", []],
    ["Remove", "one was not removed: locked", [KEYS.enter]],
  ])(
    "tells a failed %s whose layer was closed",
    async (action, notice, confirm) => {
      const h = await opened(accounts(account("a1", "one")));
      await h.press(KEYS.enter);
      await mark(h, action);
      await h.press(KEYS.enter);
      if (confirm.length > 0) await read();
      await h.press(...confirm);
      await h.closeFromOutside();
      await h.calls[0]!.fail(refused("locked"));
      expect(h.errors).toEqual([notice]);
    },
  );

  it("tells a device login that could not start after the user left", async () => {
    const h = await opened(accounts());
    await mark(h, "Connect Codex");
    await h.press(KEYS.enter);
    await h.press(KEYS.escape);
    await h.calls[0]!.fail(refused("no device flow"));
    expect(h.errors).toEqual([
      "Codex did not start signing in: no device flow",
    ]);
    expect(h.text()).not.toContain("no device flow");
  });

  const checkingKey = async () => {
    const h = await opened(accounts());
    await mark(h, "Connect Google AI Studio");
    await h.press(KEYS.enter);
    await h.press(KEYS.paste("sk-very-secret-123"), KEYS.enter);
    await h.calls[0]!.answer({ login: { id: "l1" } });
    expect(h.text()).toContain("Checking the key…");
    expect(h.text()).toContain("Esc to go back");
    expect(h.text()).not.toContain("Enter to check");
    await h.press(KEYS.escape);
    expect(h.text()).toContain("Connect Codex");
    return h;
  };

  it("leaves a key check on Esc, and reports its failure, redacted, without drawing it on the next screen", async () => {
    const h = await checkingKey();
    await mark(h, "Connect Google AI Studio");
    await h.press(KEYS.enter);
    await h.calls[1]!.fail(refused("bad key sk-very-secret-123 refused"));
    expect(h.errors).toEqual([
      "Google AI Studio was not connected: bad key *** refused",
    ]);
    expect(h.text()).not.toContain("refused");
    expect(h.screen.raw().join("\n")).not.toContain("secret");
    expect(h.text()).toContain("Google AI Studio API key");
  });

  it("says a key check the user left has succeeded, without pulling them back to the list", async () => {
    const h = await checkingKey();
    await mark(h, "Connect Google AI Studio");
    await h.press(KEYS.enter);
    await h.calls[1]!.answer({ login: { id: "l1", status: "succeeded" } });
    expect(h.notes).toEqual(["Connected Google AI Studio"]);
    expect(h.text()).toContain("Google AI Studio API key");
  });

  it("says a key was accepted and returns to the list", async () => {
    const h = await opened(accounts());
    await mark(h, "Connect Google AI Studio");
    await h.press(KEYS.enter);
    await h.press("abc", KEYS.enter);
    await h.calls[0]!.answer({ login: { id: "l1" } });
    await h.calls[1]!.answer({ login: { id: "l1", status: "succeeded" } });
    expect(h.notes).toEqual(["Connected Google AI Studio"]);
    expect(h.text()).toContain("Connect Codex");
  });

  it("cancels a login whose code only comes after the user left", async () => {
    const h = await onDeviceLogin();
    expect(h.text()).toContain("Getting a code…");
    await h.press(KEYS.escape);
    expect(h.text()).toContain("Connect Codex");
    await h.calls[0]!.answer(pending("l1"));
    expect(h.calls[1]).toMatchObject({
      op: "llm.loginCancel",
      args: { id: "l1" },
    });
    expect(h.text()).not.toContain("ABCD-1234");
  });

  it("shows why a login failed and starts another on Enter", async () => {
    const h = await onDeviceLogin();
    await h.calls[0]!.fail(refused("no codes today"));
    expect(h.text()).toContain("no codes today");
    expect(h.text()).toContain("Enter to try again");
    await h.press(KEYS.enter);
    expect(h.calls.map((c) => c.op)).toEqual([
      "llm.loginStart",
      "llm.loginStart",
    ]);
    expect(h.text()).not.toContain("no codes today");
  });

  it("cancels a waiting login when the layer is closed from outside, and stops asking", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    try {
      const h = await onDeviceLogin();
      await h.calls[0]!.answer(pending("l1"));
      expect(h.text()).toContain("ABCD-1234");
      await h.closeFromOutside();
      vi.advanceTimersByTime(10_000);
      await h.settle();
      expect(h.calls.map((c) => c.op)).toEqual([
        "llm.loginStart",
        "llm.loginCancel",
      ]);
      expect(h.notes).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops redrawing every second once the login is left", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    try {
      const h = await onDeviceLogin();
      await h.calls[0]!.answer(pending("l1"));
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      await h.press("\u001B");
      vi.advanceTimersByTime(10_000);
      await h.settle();
      expect(h.text()).not.toContain("ABCD-1234");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [80, 24],
    [40, 10],
  ])(
    "keeps the marked row and the key input visible at %ix%i",
    async (columns, rows) => {
      const h = await opened(
        accounts(
          ...Array.from({ length: 12 }, (_, i) => account(`a${i}`, `acc${i}`)),
        ),
        { columns, rows },
      );
      await h.press(KEYS.down, KEYS.down, KEYS.down);
      expect(marked(h)).not.toBe("");
      await h.press(END);
      expect(marked(h)).toContain("Connect Codex");
      await h.press(KEYS.up, KEYS.enter);
      await h.press("zz");
      expect(h.text()).toContain("› **");
    },
  );
});
