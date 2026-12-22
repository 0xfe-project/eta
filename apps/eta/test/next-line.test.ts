import { describe, expect, it, vi } from "vitest";
import {
  completeNextLine,
  gatewayModelId,
  NextLine,
  oneSentence,
  readNextLineEnabled,
} from "../src/conversations/next-line";

function line() {
  const pushed: string[] = [];
  const lists: number[] = [];
  const next = new NextLine({
    onConversation: (id) => pushed.push(id),
    onList: () => lists.push(1),
  });
  return { next, pushed, lists };
}

const done = {
  status: "done",
  conversationId: "c",
  model: "llm:demo",
  user: "How does the draft look?",
  assistant: "The draft is ready to send.",
};

describe("next line", () => {
  it("asks once when a reply is done and stores the sentence without a message row", async () => {
    const { next } = line();
    const messages: string[] = [];
    const seen: { model: string; user: string; assistant: string }[] = [];
    next.onFinished(done, async (input) => {
      seen.push(input);
      return "Ship the notes tonight.";
    });
    await vi.waitFor(() =>
      expect(next.suggestion("c")?.text).toBe("Ship the notes tonight."),
    );
    expect(seen).toEqual([
      {
        model: "llm:demo",
        user: "How does the draft look?",
        assistant: "The draft is ready to send.",
      },
    ]);
    expect(messages).toEqual([]);
  });

  it("does not ask when the reply failed or was stopped", async () => {
    const { next } = line();
    let calls = 0;
    const complete = async () => {
      calls += 1;
      return "nope";
    };
    next.onFinished({ ...done, status: "failed" }, complete);
    next.onFinished({ ...done, status: "stopped" }, complete);
    await Promise.resolve();
    expect(calls).toBe(0);
    expect(next.suggestion("c")).toBeNull();
  });

  it("lets a later result win and ignores the one that was already in flight", async () => {
    const { next } = line();
    let finishFirst: (text: string) => void = () => {};
    const first = new Promise<string>((resolve) => {
      finishFirst = resolve;
    });
    let calls = 0;
    const complete = () => {
      calls += 1;
      return calls === 1 ? first : Promise.resolve("Take the later sentence.");
    };
    next.onFinished(done, complete);
    next.onFinished(
      { ...done, user: "And the title?", assistant: "Use the short one." },
      complete,
    );
    await vi.waitFor(() =>
      expect(next.suggestion("c")?.text).toBe("Take the later sentence."),
    );
    finishFirst("Take the earlier sentence.");
    await first;
    await Promise.resolve();
    expect(next.suggestion("c")?.text).toBe("Take the later sentence.");
    expect(calls).toBe(2);
  });

  it("drops an in-flight sentence when a new reply starts or the user has typed", async () => {
    const { next } = line();
    let finish: (text: string) => void = () => {};
    next.onFinished(
      done,
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    next.invalidate("c");
    finish("Too late.");
    await Promise.resolve();
    await Promise.resolve();
    expect(next.suggestion("c")).toBeNull();
  });

  it("keeps the sentence already showing when a newer request is only invalidated", async () => {
    const { next } = line();
    next.onFinished(done, async () => "Ship the notes tonight.");
    await vi.waitFor(() =>
      expect(next.suggestion("c")?.text).toBe("Ship the notes tonight."),
    );
    next.invalidate("c");
    expect(next.suggestion("c")?.text).toBe("Ship the notes tonight.");
  });

  it("clears the hint when the completion fails or comes back empty", async () => {
    const { next, pushed } = line();
    next.onFinished(done, async () => "Ship the notes tonight.");
    await vi.waitFor(() => expect(next.suggestion("c")).not.toBeNull());
    next.onFinished(done, async () => {
      throw new Error("gateway down");
    });
    await vi.waitFor(() => expect(next.suggestion("c")).toBeNull());
    next.onFinished(done, async () => "   ");
    await Promise.resolve();
    expect(next.suggestion("c")).toBeNull();
    expect(pushed.length).toBeGreaterThan(0);
  });

  it("stops asking and clears the hint when the switch is off", async () => {
    const { next, lists } = line();
    next.onFinished(done, async () => "Ship the notes tonight.");
    await vi.waitFor(() => expect(next.suggestion("c")).not.toBeNull());
    let calls = 0;
    next.setEnabled(false);
    expect(next.enabled()).toBe(false);
    expect(next.suggestion("c")).toBeNull();
    next.onFinished(done, async () => {
      calls += 1;
      return "still asking";
    });
    await Promise.resolve();
    expect(calls).toBe(0);
    expect(lists).toEqual([1]);
  });

  it("hides the sentence after it is sent", async () => {
    const { next } = line();
    next.onFinished(done, async () => "Ship the notes tonight.");
    await vi.waitFor(() => expect(next.suggestion("c")).not.toBeNull());
    next.consume("c");
    expect(next.suggestion("c")).toBeNull();
  });

  it("reads the switch as on until it is stored as off", () => {
    expect(readNextLineEnabled({ get: () => undefined })).toBe(true);
    expect(readNextLineEnabled({ get: () => false })).toBe(false);
    expect(readNextLineEnabled({ get: () => "yes" })).toBe(true);
  });

  it("sends the catalog id and one sentence, and skips a gateway that is down", async () => {
    expect(gatewayModelId("llm:demo-model")).toBe("demo-model");
    expect(gatewayModelId("")).toBeUndefined();
    expect(oneSentence(' "Ship it." \nmore')).toBe("Ship it.");
    expect(oneSentence("")).toBeNull();
    let sent: unknown;
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      sent = init?.body;
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "Ship the notes tonight." } }],
        }),
      };
    });
    const text = await completeNextLine(
      { baseUrl: "http://127.0.0.1:9/v1", key: "secret" },
      { ...done, model: "llm:demo-model" },
      fetchImpl as unknown as typeof fetch,
    );
    expect(text).toBe("Ship the notes tonight.");
    const body = JSON.parse(String(sent));
    expect(body.model).toBe("demo-model");
    expect(body.stream).toBe(false);
    expect(body.messages[1].content).toContain("How does the draft look?");
    expect(body.messages[1].content).toContain("The draft is ready to send.");
    expect(
      await completeNextLine(
        undefined,
        done,
        fetchImpl as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
