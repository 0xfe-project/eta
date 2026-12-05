/**
 * Subscription cards: what each CLI's own usage read says becomes one card per runtime and
 * machine, with an explicit state when there is nothing to show. The samples are real reads
 * (fixtures/runtime-usage-samples.json), with nothing that identifies the account.
 */
import type {
  AgentRuntimeAccount,
  AgentRuntimeInfo,
} from "@eta/client-contracts";
import type { SubscriptionMachine } from "../src/usage/subscriptions";
import { describe, expect, it } from "vitest";
import { subscriptionOf, Subscriptions } from "../src/usage/subscriptions";
import samples from "./fixtures/runtime-usage-samples.json";

type Usage = NonNullable<AgentRuntimeAccount["usage"]>;
const signedIn = samples.signedIn as unknown as Record<string, Usage>;
const other = samples.other as unknown as Record<string, Usage>;

const host = { id: "m1", name: "this host" };
const at = "2026-12-05T03:00:00.000Z";
const runtime = (id: string, label = id): AgentRuntimeInfo =>
  ({ id, label, status: "available", models: [] }) as AgentRuntimeInfo;

describe("a CLI's usage read as a card", () => {
  it("keeps Claude Code's session, week and per-model week as they were read", () => {
    const card = subscriptionOf(
      host,
      runtime("claude", "Claude Code"),
      signedIn.claude,
      at,
    );
    expect(card).toMatchObject({
      id: "m1:claude",
      state: "available",
      plan: "max",
      rateLimited: false,
    });
    expect(
      card.windows.map((w) => [w.id, Math.round(w.used), w.durationMs]),
    ).toEqual([
      ["five_hour", 71, 18_000_000],
      ["seven_day", 19, 604_800_000],
      ["model_scoped:Fable", 0, 604_800_000],
    ]);
    expect(card.windows[2]!.scope).toEqual({ kind: "model", name: "Fable" });
  });

  it("keeps Codex's one 30-day window on a free plan and Antigravity's model groups", () => {
    const codex = subscriptionOf(host, runtime("codex"), signedIn.codex, at);
    expect(codex.plan).toBe("free");
    expect(codex.windows).toHaveLength(1);
    expect(codex.windows[0]).toMatchObject({
      id: "codex:primary",
      durationMs: 2_592_000_000,
    });
    const antigravity = subscriptionOf(
      host,
      runtime("antigravity"),
      signedIn.antigravity,
      at,
    );
    expect(antigravity.plan).toBeUndefined();
    expect(antigravity.windows.map((w) => w.scope)).toContainEqual({
      kind: "models",
      name: "Gemini Models",
    });
    expect(antigravity.windows.every((w) => w.used >= 0 && w.used <= 100)).toBe(
      true,
    );
  });

  it("names every state a card without windows can be in", () => {
    const state = (usage: Usage) =>
      subscriptionOf(host, runtime("x"), usage, at).state;
    expect(state(other.claudeWithoutSubscription)).toBe("unsupported");
    expect(state(other.signedOut)).toBe("signed_out");
    expect(
      state({ kind: "reauth_required", reason: "access_token_expired" }),
    ).toBe("expired");
    expect(state(other.codexBadLogin)).toBe("error");
    expect(
      subscriptionOf(host, runtime("x"), other.codexBadLogin, at).windows,
    ).toEqual([]);
  });
});

describe("reading every machine", () => {
  const sources = (machines: SubscriptionMachine[]) => {
    const asked: string[] = [];
    let now = 0;
    const subscriptions = new Subscriptions({
      machines: () => machines,
      now: () => now,
      runtimes: async () => [
        runtime("claude", "Claude Code"),
        runtime("codex", "Codex"),
        runtime("opencode", "OpenCode"),
        { ...runtime("acp.gemini"), status: "available" },
        { ...runtime("grok"), status: "missing" },
      ],
      usage: async (machine, id) => {
        asked.push(`${machine.name}:${id}`);
        if (id === "opencode") return null;
        if (id === "claude")
          return machine.primary
            ? signedIn.claude
            : other.claudeWithoutSubscription;
        return other.signedOut;
      },
    });
    return {
      subscriptions,
      asked,
      tick: (ms: number) => {
        now += ms;
      },
    };
  };

  it("asks each machine's own CLIs, skips ACP agents, missing CLIs and ones with no query", async () => {
    const machines = [
      { id: "m1", name: "this host", primary: true, online: true },
      { id: "m2", name: "box-b", primary: false, online: true },
    ];
    const { subscriptions, asked } = sources(machines);
    const first = await subscriptions.read();
    expect(
      first.subscriptions.map(
        (card) => `${card.machineName}:${card.runtime}:${card.state}`,
      ),
    ).toEqual([
      "this host:claude:available",
      "this host:codex:signed_out",
      "box-b:claude:unsupported",
      "box-b:codex:signed_out",
    ]);
    expect(asked.sort()).toEqual([
      "box-b:claude",
      "box-b:codex",
      "box-b:opencode",
      "this host:claude",
      "this host:codex",
      "this host:opencode",
    ]);
    asked.length = 0;
    await subscriptions.read(true);
    expect(asked).not.toContain("this host:opencode");
  });

  it("keeps a read for a few minutes, shares one in flight, and reads again when asked fresh", async () => {
    const { subscriptions, asked, tick } = sources([
      { id: "m1", name: "this host", primary: true, online: true },
    ]);
    await Promise.all([subscriptions.read(), subscriptions.read()]);
    const once = asked.length;
    tick(60_000);
    await subscriptions.read();
    expect(asked.length).toBe(once);
    await subscriptions.read(true);
    expect(asked.length).toBeGreaterThan(once);
  });

  it("shows a machine that went away as offline cards, without its windows", async () => {
    const machines = [
      { id: "m2", name: "box-a", primary: false, online: true },
    ];
    const { subscriptions } = sources(machines);
    await subscriptions.read();
    machines[0]!.online = false;
    const away = await subscriptions.read(true);
    expect(
      away.subscriptions.map((card) => [
        card.runtime,
        card.state,
        card.windows.length,
      ]),
    ).toEqual([
      ["claude", "offline", 0],
      ["codex", "offline", 0],
    ]);
  });
});
