/** A failed call is told in the reader's language, on the item and in the status area. */
import { describe, expect, it } from "vitest";
import { WireError } from "../../src/connection/wire";
import { openItemLayer } from "../../src/ext/pending/open";
import { layerHarness } from "../ext-support/layer-ctx";
import { realDelay } from "../ui-support/render";

const question = {
  id: "q1",
  sessionId: "session-1",
  questionId: "call-1",
  agentId: "a1",
  conversationId: null,
  replyId: null,
  prompt: "Still there?",
  options: ["yes"],
  multi: false,
  status: "pending",
  answer: null,
  revision: 1,
  createdAt: 1,
  updatedAt: 1,
};

async function answering() {
  const h = layerHarness({ locale: "zh", state: { ops: ["inbox.answer"] } });
  await h.push({ inbox: { list: [question] }, agents: { list: [] } });
  openItemLayer(h.ctx, { kind: "question", id: "q1" }, "pending");
  await h.settle();
  await realDelay(700);
  await h.press("\r");
  return h;
}

const unanswered = () => new WireError("timeout", "no reply in time");

describe("a failed answer in Chinese", () => {
  it("is translated on the item", async () => {
    const h = await answering();
    await h.calls[0]!.fail(unanswered());
    expect(h.text()).toContain("host 没有回应");
    expect(h.text()).not.toContain("no reply in time");
  });

  it("is translated in the status area after the item closed", async () => {
    const h = await answering();
    await h.press("\u001B");
    await h.calls[0]!.fail(unanswered());
    expect(h.errors).toEqual(["host 没有回应"]);
  });
});
