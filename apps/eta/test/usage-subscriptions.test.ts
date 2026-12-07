/**
 * Subscription cards: what each CLI's own usage read says becomes one card per account (or per
 * problem), with an explicit state when there is nothing to show. The samples are real reads
 * (fixtures/runtime-usage-samples.json), with nothing that identifies the account.
 */
import type {
  AgentRuntimeAccount,
  AgentRuntimeInfo,
} from "@eta/client-contracts";
import type { SubscriptionMachine } from "../src/usage/subscriptions";
import { describe, expect, it } from "xmas:test";
import {
  byAccount,
  subscriptionOf,
  Subscriptions,
} from "../src/usage/subscriptions";
import samples from "./fixtures/runtime-usage-samples.json";
import { waitFor } from "./support/wait-for";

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

describe("one card per account, not per machine", () => {
  const box = (id: string, name: string) => ({ id, name });
  const read = (
    machine: { id: string; name: string },
    id: string,
    usage: Usage,
    observedAt = at,
  ) => subscriptionOf(machine, runtime(id), usage, observedAt);
  const claudeOf = (account: string) =>
    ({ ...signedIn.claude, account }) as Usage;

  it("shows the same Claude Code account signed in on two machines once, naming both", () => {
    const cards = byAccount([
      read(host, "claude", claudeOf("k1")),
      read(
        box("m2", "box-a"),
        "claude",
        claudeOf("k1"),
        "2026-12-05T03:00:05.000Z",
      ),
    ]);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.machines.map((m) => m.name)).toEqual([
      "this host",
      "box-a",
    ]);
    expect(cards[0]!.observedAt).toBe("2026-12-05T03:00:05.000Z");
  });

  it("keeps two accounts of one CLI apart, even on one machine's neighbours", () => {
    const cards = byAccount([
      read(host, "claude", claudeOf("k1")),
      read(box("m2", "box-a"), "claude", claudeOf("k2")),
    ]);
    expect(cards.map((card) => card.machines.map((m) => m.name))).toEqual([
      ["this host"],
      ["box-a"],
    ]);
  });

  it("takes two Antigravity reads that say the same as one account, and untouched ones as two", () => {
    expect(
      byAccount([
        read(host, "antigravity", signedIn.antigravity),
        read(box("m2", "box-a"), "antigravity", signedIn.antigravity),
      ]),
    ).toHaveLength(1);
    const untouched = {
      kind: "available",
      rateLimited: false,
      windows: [{ label: "Weekly", usedRatio: 0, id: "w" }],
    } as Usage;
    expect(
      byAccount([
        read(host, "antigravity", untouched),
        read(box("m2", "box-a"), "antigravity", untouched),
      ]),
    ).toHaveLength(2);
  });

  it("says one problem with one CLI once, naming every machine it is on", () => {
    const cards = byAccount([
      read(host, "codex", other.signedOut),
      read(box("m2", "box-a"), "codex", other.signedOut),
      read(box("m3", "box-b"), "codex", other.codexBadLogin),
    ]);
    expect(
      cards.map((card) => [card.state, card.machines.map((m) => m.name)]),
    ).toEqual([
      ["signed_out", ["this host", "box-a"]],
      ["error", ["box-b"]],
    ]);
  });
});

describe("reading every machine", () => {
  type Table = Record<string, Record<string, Usage | null>>;
  const sources = (machines: SubscriptionMachine[], table: Table) => {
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
        return id === "opencode" ? null : table[machine.name]?.[id];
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
  const claude = { ...signedIn.claude, account: "k1" } as Usage;

  it("asks each machine's own CLIs, skips ACP agents, missing CLIs and ones with no query", async () => {
    const machines = [
      { id: "m1", name: "this host", primary: true, online: true },
      { id: "m2", name: "box-a", primary: false, online: true },
      { id: "m3", name: "box-b", primary: false, online: true },
    ];
    const { subscriptions, asked } = sources(machines, {
      "this host": { claude, codex: other.signedOut },
      "box-a": { claude, codex: other.signedOut },
      "box-b": {
        claude: other.claudeWithoutSubscription,
        codex: other.codexBadLogin,
      },
    });
    const first = await subscriptions.read();
    expect(
      first.subscriptions.map(
        (card) =>
          `${card.machines.map((m) => m.name).join("+")}:${card.runtime}:${card.state}`,
      ),
    ).toEqual([
      "this host+box-a:claude:available",
      "this host+box-a:codex:signed_out",
      "box-b:claude:unsupported",
      "box-b:codex:error",
    ]);
    expect(asked).not.toContain("this host:acp.gemini");
    expect(asked).not.toContain("this host:grok");
    asked.length = 0;
    await subscriptions.read(true);
    expect(asked).not.toContain("this host:opencode");
  });

  it("keeps a read for a few minutes, shares one in flight, and reads again when asked fresh", async () => {
    const { subscriptions, asked, tick } = sources(
      [{ id: "m1", name: "this host", primary: true, online: true }],
      { "this host": { claude } },
    );
    await Promise.all([subscriptions.read(), subscriptions.read()]);
    const once = asked.length;
    tick(60_000);
    await subscriptions.read();
    expect(asked.length).toBe(once);
    await subscriptions.read(true);
    expect(asked.length).toBeGreaterThan(once);
  });

  it("answers an old read at once, reads again behind it, and says when the new one is in", async () => {
    const machines = [
      { id: "m1", name: "this host", primary: true, online: true },
    ];
    const table: Table = { "this host": { claude } };
    const { subscriptions, asked, tick } = sources(machines, table);
    expect(subscriptions.last()).toBeUndefined();
    const first = await subscriptions.read();
    expect(subscriptions.last()).toBe(first);

    let reads = 0;
    const stop = subscriptions.onRead(() => reads++);
    table["this host"] = { claude: other.signedOut! };
    tick(10 * 60_000);
    const before = asked.length;
    const stale = await subscriptions.read();
    // The old read, answered without waiting for the CLIs; a new read has started behind it.
    expect(stale).toBe(first);
    expect(asked.length).toBeGreaterThan(before);
    await waitFor(() => expect(reads).toBe(1));
    expect(subscriptions.last()!.subscriptions[0]!.state).toBe("signed_out");
    // Asking again while that read is fresh starts nothing.
    const after = asked.length;
    expect(await subscriptions.read()).toBe(subscriptions.last());
    expect(asked.length).toBe(after);
    stop();
  });

  it("says a machine that went away holds an account only when no other machine read it", async () => {
    const machines = [
      { id: "m1", name: "this host", primary: true, online: true },
      { id: "m2", name: "box-a", primary: false, online: true },
    ];
    const { subscriptions } = sources(machines, {
      "this host": { claude },
      "box-a": {
        claude,
        codex: signedIn.codex,
      },
    });
    await subscriptions.read();
    machines[1]!.online = false;
    const away = await subscriptions.read(true);
    expect(
      away.subscriptions.map((card) => [
        card.machines.map((m) => m.name).join("+"),
        card.runtime,
        card.state,
        card.windows.length,
      ]),
    ).toEqual([
      ["this host", "claude", "available", 3],
      ["box-a", "codex", "offline", 0],
    ]);
  });
});
