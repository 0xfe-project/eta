/** `/retry` against a scripted host. */
import type { AgentView, MessageView } from "@eta/client-contracts";
import type { Pane, PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import { KEYS } from "../ui-support/render";
import { pane, reply, row } from "./pane";

const agents = [
  { id: "a1", name: "Ada" },
  { id: "a2", name: "Ben" },
] as AgentView[];

async function command(p: Pane, line: string) {
  for (const char of line) await p.press(char);
  await p.press(KEYS.enter);
  await p.settle();
}

const calls = (p: Pane, op: string) =>
  p.calls.filter((c) => c.op === op).map((c) => c.args);

const prompt = (seq: number, patch: Partial<MessageView> = {}) =>
  row(seq, { text: `ask ${seq}`, ...patch });

const failed = (seq: number, patch: Partial<MessageView> = {}) =>
  reply(seq, "a1", {
    status: "failed",
    text: "boom",
    data: { code: "run_failed" },
    replyToId: `m${seq - 1}`,
    ...patch,
  });

describe("/retry", () => {
  const options: PaneOptions = {
    agents,
    messages: [
      prompt(1),
      failed(2),
      prompt(3),
      failed(4, { status: "stopped", text: "", data: {} }),
      prompt(5),
      reply(6, "a2", { replyToId: "m5" }),
    ],
  };

  it("sends the prompt of the newest failed or stopped reply to its agent", async () => {
    const p = await pane(options);
    await command(p, "/retry");
    expect(calls(p, "conversations.send")).toEqual([
      {
        conversationId: "c0nversation-one",
        text: "ask 3",
        mentions: ["a1"],
        mode: "queue",
        clientId: expect.any(String),
      },
    ]);
  });

  it("is offered under that reply only", async () => {
    const p = await pane({ ...options, rows: 40 });
    const offered = p.lines().filter((l) => l.includes("/retry"));
    expect(offered).toHaveLength(1);
    expect(offered[0]).toContain("Stopped");
  });

  it("falls back to the user's message before the reply", async () => {
    const p = await pane({
      agents,
      messages: [prompt(1), failed(2, { replyToId: null })],
    });
    await command(p, "/retry");
    expect(calls(p, "conversations.send")).toMatchObject([{ text: "ask 1" }]);
  });

  it.each([
    [
      "the user's message before the reply, not a later one",
      [prompt(1), failed(2, { replyToId: null }), prompt(3)],
      "ask 1",
    ],
    [
      "the message that started the thread of a reply another agent called for",
      [
        prompt(1),
        prompt(2),
        failed(3, { replyToId: "m9", rootMessageId: "m1" }),
      ],
      "ask 1",
    ],
  ])("sends %s", async (_name, messages, text) => {
    const p = await pane({ agents, messages });
    await command(p, "/retry");
    expect(calls(p, "conversations.send")).toMatchObject([{ text }]);
  });

  it("sends nothing for a prompt that was only files", async () => {
    const p = await pane({
      agents,
      messages: [prompt(1, { text: "" }), failed(2)],
    });
    await command(p, "/retry");
    expect(calls(p, "conversations.send")).toEqual([]);
    expect(p.notices).toHaveLength(1);
  });

  it("says when there is nothing to retry", async () => {
    const p = await pane({ messages: [prompt(1), reply(2, "a1")] });
    await command(p, "/retry");
    expect(calls(p, "conversations.send")).toEqual([]);
    expect(p.notices.join()).toContain("Nothing to retry");
  });
});
