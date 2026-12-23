/**
 * Stopping a reply keeps what it had written.
 *
 * The provider here streams part of a message and then ends the way a cancelled request does, so
 * the run goes through the same steps as one stopped in mid-sentence.
 */
import type { MessageView } from "@eta/client-contracts";
import type { AssistantMessage } from "@eta/core";
import type { Answer, Halfway } from "./support/models";
import type { World } from "./support/world";
import { savedSteps } from "@eta/client-contracts";
import { assistantMessage } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { RESTART_TEXT } from "../src/conversations/engine";
import { connect, until } from "./support/client";
import { tempDir } from "./support/host";
import { gate, halfway, HANG, scriptedModels } from "./support/models";
import { remoteWorld } from "./support/remote";
import { world } from "./support/world";

async function ada(w: World) {
  const agent = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [agent.id]);
  await w.watch(group.id);
  return { agent, project, group };
}

const thought = (thinking: string) => ({
  type: "thinking" as const,
  thinking,
});
const words = (text: string) => ({ type: "text" as const, text });
const toolUse = {
  type: "toolCall" as const,
  id: "half-call",
  name: "create_step",
  arguments: { content: "a step" },
};
const writing = (...content: AssistantMessage["content"]) =>
  assistantMessage({ content });
/** A whole turn that says something and then calls a tool. */
const thenCalls = (...content: AssistantMessage["content"]) =>
  assistantMessage({
    stopReason: "toolUse",
    content: [...content, { ...toolUse, id: "whole-call" }],
  });

/** What a client draws above the answer of a finished reply. */
const drawn = (reply: MessageView): string[] =>
  savedSteps(reply).map((block) =>
    block.type === "thinking" || block.type === "text"
      ? block.text
      : block.type === "tool"
        ? block.name
        : block.type,
  );

/** Send, wait until the run has taken in the last turn's words, stop, and read the reply. */
async function stopped(...turns: AssistantMessage[]): Promise<MessageView> {
  const reached = gate();
  const last = turns.at(-1)!;
  const { models } = scriptedModels((request): Answer | Halfway =>
    request.index < turns.length - 1
      ? turns[request.index]!
      : halfway(last, reached.open),
  );
  const w = await world({ models });
  const { group } = await ada(w);
  const sent = await w.send(group.id, "tell me");
  await reached.opened;
  await w.client.call("conversations", "stop", { conversationId: group.id });
  return w.settled(group.id, sent.replies[0]!.id);
}

describe("a reply stopped while it is being written", () => {
  it("keeps the words and the thinking, and still has them when read again", async () => {
    const reached = gate();
    const { models } = scriptedModels(() =>
      halfway(
        writing(thought("weighing it"), words("The first half of")),
        reached.open,
      ),
    );
    const w = await world({ models });
    const { group } = await ada(w);
    const sent = await w.send(group.id, "tell me");
    await reached.opened;
    await w.client.call("conversations", "stop", { conversationId: group.id });
    const reply = await w.settled(group.id, sent.replies[0]!.id);
    const kept = {
      status: "stopped",
      text: "The first half of",
      thinking: "weighing it",
    };
    expect(reply).toMatchObject(kept);

    const again = await connect(`ws://127.0.0.1:${w.host.port}/ws`);
    await again.hello();
    again.subscribe(`conversations.${group.id}`);
    const rows = () =>
      again.section<{ messages: MessageView[] }>(
        `conversations.${group.id}`,
        "timeline",
      )?.messages;
    await until(() => rows() !== undefined);
    expect(rows()!.find((row) => row.id === reply.id)).toMatchObject(kept);
    again.close();
  });

  it("keeps the message it was writing, not the one before the tool call", async () => {
    const reply = await stopped(
      thenCalls(thought("first thought"), words("Let me look.")),
      writing(thought("second thought"), words("What I found is")),
    );
    expect(reply).toMatchObject({
      status: "stopped",
      text: "What I found is",
      thinking: "second thought",
    });
    expect(drawn(reply)).toEqual([
      "first thought",
      "Let me look.",
      "create_step",
      "second thought",
    ]);
  });

  it("keeps the earlier words when the message being written has none yet", async () => {
    const reply = await stopped(
      thenCalls(thought("first thought"), words("Let me look.")),
      writing(thought("second thought")),
    );
    expect(reply).toMatchObject({
      status: "stopped",
      text: "Let me look.",
      thinking: "second thought",
    });
    expect(drawn(reply)).toContain("second thought");
  });

  it("is empty when nothing had been written", async () => {
    const reply = await stopped(writing());
    expect(reply).toMatchObject({ status: "stopped", text: "", thinking: "" });
  });

  it("does not count a half-written tool call as something it did", async () => {
    const reply = await stopped(writing(words("I will note it"), toolUse));
    expect(reply).toMatchObject({ status: "stopped", text: "I will note it" });
    expect(reply.data).not.toHaveProperty("activity");
    // The words are the answer, so nothing is left to draw above it.
    expect(drawn(reply)).toEqual([]);
  });

  it("keeps the words of a session that runs on another machine", async () => {
    const { models } = scriptedModels(() =>
      halfway(writing(thought("over there"), words("words from afar"))),
    );
    const r = await remoteWorld({ models });
    const { group } = await r.agents("Ada");
    const sent = await r.send(group.id, "tell me");
    // The daemon has the words once their frame has reached it.
    await until(() =>
      r.traffic.in.some((frame) => frame.includes("words from afar")),
    );
    await r.client.call("conversations", "stop", { conversationId: group.id });
    const reply = await r.settled(group.id, sent.replies[0]!.id);
    expect(reply).toMatchObject({
      status: "stopped",
      text: "words from afar",
      thinking: "over there",
    });
  });

  it("says the restart cut it off when the host closes mid-sentence", async () => {
    const reached = gate();
    const { models } = scriptedModels(() =>
      halfway(writing(words("Half a sent")), reached.open),
    );
    const dataDir = await tempDir();
    const first = await world({ dataDir, models });
    const { group } = await ada(first);
    const sent = await first.send(group.id, "tell me");
    await reached.opened;
    await first.host.close();

    const second = await world({ dataDir });
    await second.watch(group.id);
    expect(second.row(group.id, sent.replies[0]!.id)).toMatchObject({
      status: "failed",
      text: `Half a sent\n\n${RESTART_TEXT}`,
      data: { code: "restart" },
    });
  });
});

describe("a reply stopped while a failed attempt waits to be tried again", () => {
  it("keeps the words still on the screen from that attempt", async () => {
    const { models, requests } = scriptedModels((request) =>
      request.index === 0
        ? assistantMessage({
            stopReason: "error",
            errorMessage: "529 overloaded_error",
            content: [words("a broken attempt")],
          })
        : HANG,
    );
    const w = await world({ models });
    const { group } = await ada(w);
    const sent = await w.send(group.id, "tell me");
    await until(() => requests.length === 1);
    // Long enough for the failed stream to be read, well inside the wait before the next try.
    await new Promise((resolve) => setTimeout(resolve, 200));
    await w.client.call("conversations", "stop", { conversationId: group.id });
    const reply = await w.settled(group.id, sent.replies[0]!.id);
    expect(reply).toMatchObject({
      status: "stopped",
      text: "a broken attempt",
    });
  });
});

describe("a reply that fails while it is being written", () => {
  it("takes nothing from the message that failed", async () => {
    const { models } = scriptedModels((request) =>
      request.index === 0
        ? thenCalls(thought("first thought"), words("Let me look."))
        : assistantMessage({
            stopReason: "error",
            errorMessage: "401 invalid api key",
            content: [thought("cut thought"), words("cut words")],
          }),
    );
    const w = await world({ models });
    const { group } = await ada(w);
    const sent = await w.send(group.id, "tell me");
    const reply = await w.settled(group.id, sent.replies[0]!.id);
    expect(reply.status).toBe("failed");
    expect(reply.thinking).toBe("first thought");
    expect(reply.text).not.toContain("cut words");
  });
});
