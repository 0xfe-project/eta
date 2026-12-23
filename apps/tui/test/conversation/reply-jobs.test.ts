/** `/jobs` against a scripted host. */
import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import type { Pane, PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import { KEYS, realDelay } from "../ui-support/render";
import { ID, pane, reply, row, rows } from "./pane";

const READ_MS = 1_100;

const agents = [
  { id: "a1", name: "Ada" },
  { id: "a2", name: "Ben" },
] as AgentView[];

const member = (
  agentId: string,
  patch: Partial<MemberView> = {},
): MemberView => ({
  agentId,
  sessionId: `s-${agentId}`,
  lastSeq: 0,
  status: "idle",
  ...patch,
});

async function command(p: Pane, line: string) {
  for (const char of line) await p.press(char);
  await p.press(KEYS.enter);
  await p.settle();
}

async function press(p: Pane, ...keys: string[]) {
  for (const key of keys) {
    if (key === KEYS.enter || key === "x") await realDelay(READ_MS);
    await p.press(key);
    await p.settle(20);
  }
}

const calls = (p: Pane, op: string) =>
  p.calls.filter((c) => c.op === op).map((c) => c.args);

const prompt = (seq: number, patch: Partial<MessageView> = {}) =>
  row(seq, { text: `ask ${seq}`, ...patch });

describe("/jobs", () => {
  const watch = {
    id: "w1",
    agentId: "a2",
    mode: "timer" as const,
    summary: "the deploy",
    phaseLabel: "queued",
    createdAt: Date.now() - 200_000,
    deadlineAt: Date.now() + 1_000_000,
    lastCheckedAt: null,
    nextCheckAt: Date.now() + 10_000,
    turnMessageId: null,
  };
  const pending = {
    background: 1,
    tasks: [
      {
        id: "t1",
        name: "sleep 60",
        startedAt: Date.now() - 5_000,
        status: "running" as const,
        detail: "compiling 3/10",
      },
    ],
  };
  const options = (answers: PaneOptions["answers"] = {}): PaneOptions => ({
    agents,
    messages: [prompt(1), reply(2, "a1", { status: "working" })],
    members: [member("a1", { status: "working" }), member("a2", { pending })],
    watches: [watch],
    answers,
  });
  const marked = (p: Pane) =>
    p.lines().find((l) => l.includes("❯ ")) ?? "no row";

  it("lists the replies, waits and background tasks of the conversation", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    expect(p.text()).toMatch(/Ada.*replying/);
    expect(p.text()).toMatch(/Ben.*the deploy/);
    expect(p.text()).toMatch(/Ben.*sleep 60/);
  });

  it("says when nothing is running", async () => {
    const p = await pane({ messages: rows(1, 2) });
    await command(p, "/jobs");
    expect(p.text()).toContain("Nothing is running");
  });

  it("moves the mark with j and k", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    const first = marked(p);
    await press(p, "j");
    expect(marked(p)).not.toBe(first);
    await press(p, "k");
    expect(marked(p)).toBe(first);
  });

  it("stops the reply it shows, and only on x", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    await press(p, KEYS.enter, KEYS.enter);
    expect(calls(p, "conversations.stop")).toEqual([]);
    await press(p, "x");
    expect(calls(p, "conversations.stop")).toEqual([
      { conversationId: "c0nversation-one", messageId: "m2" },
    ]);
  });

  it("shows what a wait waits for and cancels it", async () => {
    const p = await pane(
      options({ "conversations.cancelWatch": () => ({ cancelled: true }) }),
    );
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.enter);
    expect(p.text()).toContain("the deploy");
    expect(p.text()).toContain("queued");
    await press(p, "x");
    expect(calls(p, "conversations.cancelWatch")).toEqual([
      { conversationId: "c0nversation-one", watchId: "w1" },
    ]);
  });

  it("stops a background task, and says why it could not", async () => {
    const p = await pane(
      options({
        "sessions.stopTask": () => ({ stopped: false, reason: "too late" }),
      }),
    );
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.down, KEYS.enter);
    expect(p.text()).toContain("compiling 3/10");
    await press(p, "x");
    expect(calls(p, "sessions.stopTask")).toEqual([
      { session: "s-a2", taskId: "t1" },
    ]);
    expect(p.text()).toContain("too late");
  });

  it.each([
    ["the host refuses", () => ({ stopped: false, reason: "too late" })],
    [
      "the call fails",
      () => {
        throw new Error("too late");
      },
    ],
  ])("still says why after going back while %s", async (_name, end) => {
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const p = await pane(
      options({
        "sessions.stopTask": async () => {
          await asked;
          return end();
        },
      }),
    );
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.down, KEYS.enter, "x", "\u001B");
    expect(p.notices).toEqual([]);
    answer();
    await p.settle();
    expect(p.notices.join()).toContain("too late");
  });

  it("drops what finishes and keeps the cursor where it was", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.down);
    expect(marked(p)).toContain("sleep 60");
    p.change({ watches: [] });
    await p.settle();
    expect(p.text()).not.toContain("the deploy");
    expect(marked(p)).toContain("sleep 60");
  });

  it("returns to the list when the item shown finishes", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.enter);
    p.change({ watches: [] });
    await p.settle();
    expect(p.text()).not.toContain("the deploy");
    expect(p.text()).toMatch(/Ada.*replying/);
    await press(p, "x");
    expect(calls(p, "conversations.cancelWatch")).toEqual([]);
  });

  it("says that a wait had already ended", async () => {
    const p = await pane(
      options({ "conversations.cancelWatch": () => ({ cancelled: false }) }),
    );
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.enter, "x");
    expect(p.text()).toContain("already ended");
  });

  it("asks for an upgrade, and sends nothing, on a host that cannot stop it", async () => {
    const p = await pane({ ...options(), ops: ["conversations.send"] });
    await command(p, "/jobs");
    await press(p, KEYS.down, KEYS.down, KEYS.enter, "x");
    expect(p.text()).toContain("upgrade the host");
    expect(calls(p, "sessions.stopTask")).toEqual([]);
    expect(p.notices).toEqual([]);
  });

  it("lists every conversation under its name from elsewhere, and lets go of them on closing", async () => {
    const p = await pane({ ...options(), front: "home" });
    const other = "0ther-conversation";
    const section = (sections: Record<string, unknown>) => ({
      version: 1,
      sections,
      revisions: {},
    });
    p.ctx.wire.store.setState((state) => ({
      targets: {
        ...state.targets,
        conversations: section({
          list: [
            {
              id: ID,
              name: "Release notes",
              archived: false,
              participants: [],
            },
            {
              id: other,
              name: "Night shift",
              archived: false,
              participants: [],
            },
          ],
        }),
        [`conversations.${other}`]: section({
          members: [member("a1", { status: "working" })],
          watches: [],
          timeline: {
            messages: [reply(1, "a1", { status: "working" })],
            held: [],
            hasMore: false,
          },
        }),
      } as unknown as typeof state.targets,
    }));
    const before = [...p.followed].sort();
    await command(p, "/jobs");
    const lines = p.lines();
    const at = (text: string) => lines.findIndex((l) => l.includes(text));
    expect(at("Release notes")).toBeGreaterThanOrEqual(0);
    expect(at("sleep 60")).toBeGreaterThan(at("Release notes"));
    expect(at("Night shift")).toBeGreaterThan(at("sleep 60"));
    expect(p.followed).toContain(`conversations.${other}`);
    await press(p, "\u001B");
    expect([...p.followed].sort()).toEqual(before);
  });

  it("closes with Esc", async () => {
    const p = await pane(options());
    await command(p, "/jobs");
    await press(p, "\u001B");
    expect(p.text()).toContain("ask 1");
    expect(p.text()).not.toContain("sleep 60 ·");
  });
});
