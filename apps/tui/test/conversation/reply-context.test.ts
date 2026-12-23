/** `/compact` and `/clear` against a scripted host. */
import type { AgentView, MemberView } from "@eta/client-contracts";
import type { Pane, PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import { KEYS, realDelay } from "../ui-support/render";
import { pane, rows } from "./pane";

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

describe("/compact", () => {
  const compacted = { "sessions.compact": () => ({ compacted: true }) };

  it("compacts the only member that has a session", async () => {
    const p = await pane({
      agents,
      messages: rows(1, 2),
      members: [member("a1"), member("a2", { sessionId: null })],
      answers: compacted,
    });
    await command(p, "/compact");
    expect(calls(p, "sessions.compact")).toEqual([{ session: "s-a1" }]);
    expect(p.notices.join()).toContain("Compacted Ada");
  });

  it("asks which agent when several have a session", async () => {
    const p = await pane({
      agents,
      messages: rows(1, 2),
      members: [member("a1"), member("a2")],
      answers: compacted,
    });
    await command(p, "/compact");
    expect(calls(p, "sessions.compact")).toEqual([]);
    expect(p.text()).toContain("Ada");
    await press(p, KEYS.down, KEYS.enter);
    expect(calls(p, "sessions.compact")).toEqual([{ session: "s-a2" }]);
  });

  it("compacts nobody with an Enter that comes before the list is read", async () => {
    const p = await pane({
      agents,
      messages: rows(1, 2),
      members: [member("a1"), member("a2")],
      answers: compacted,
    });
    await command(p, "/compact");
    await p.press(KEYS.enter);
    await p.settle(20);
    expect(calls(p, "sessions.compact")).toEqual([]);
    expect(p.text()).toContain("Ada");
  });

  it("takes the agent's name, and refuses one that is replying", async () => {
    const p = await pane({
      agents,
      messages: rows(1, 2),
      members: [member("a1", { status: "working" }), member("a2")],
      answers: compacted,
    });
    await command(p, "/compact ada");
    expect(calls(p, "sessions.compact")).toEqual([]);
    expect(p.notices.join()).toContain("Ada is replying");
    await command(p, "/compact Ben");
    expect(calls(p, "sessions.compact")).toEqual([{ session: "s-a2" }]);
  });

  it("says when nothing was compacted, with the runtime's word", async () => {
    const p = await pane({
      agents,
      messages: rows(1, 2),
      members: [member("a1")],
      answers: {
        "sessions.compact": () => ({
          compacted: false,
          runtime: { runtime: "Claude", outcome: "failed", reason: "no room" },
        }),
      },
    });
    await command(p, "/compact");
    expect(p.notices.join()).toContain("no room");
    expect(p.notices.join()).not.toContain("Compacted Ada");
  });
});

describe("/clear", () => {
  const options = (patch: Partial<MemberView> = {}): PaneOptions => ({
    agents,
    messages: rows(1, 2),
    members: [member("a1", patch)],
    answers: { "conversations.resetContext": () => ({ cleared: 1 }) },
  });

  it("asks first, saying the messages stay, with keeping selected", async () => {
    const p = await pane(options());
    await command(p, "/clear");
    expect(p.text()).toContain("Ada");
    expect(p.text()).toContain("messages stay");
    await press(p, KEYS.enter);
    expect(calls(p, "conversations.resetContext")).toEqual([]);
    expect(p.text()).toContain("line 2");
  });

  it("clears once the user says so", async () => {
    const p = await pane(options());
    await command(p, "/clear");
    await press(p, KEYS.down, KEYS.enter);
    expect(calls(p, "conversations.resetContext")).toEqual([
      { conversationId: "c0nversation-one" },
    ]);
    expect(p.notices.join()).toContain("Context cleared");
  });

  it("says why, not that it cleared, when the host refuses", async () => {
    const p = await pane({
      ...options(),
      answers: {
        "conversations.resetContext": () =>
          Promise.reject(new Error("a reply is running")),
      },
    });
    await command(p, "/clear");
    await press(p, KEYS.down, KEYS.enter);
    expect(p.notices.join()).toContain("a reply is running");
    expect(p.notices.join()).not.toContain("Context cleared");
  });

  it("does not ask while a reply is running", async () => {
    const p = await pane(options({ status: "working" }));
    await command(p, "/clear");
    expect(p.text()).not.toContain("messages stay");
    expect(p.notices.join()).toContain("/stop");
  });

  it("is refused as too new on an old host", async () => {
    const p = await pane({ ...options(), ops: ["conversations.send"] });
    await command(p, "/clear");
    expect(p.notices.join()).toContain("conversations.resetContext");
  });
});
