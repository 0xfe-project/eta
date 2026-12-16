/**
 * The reminder cadence, all the way to a request (H11b).
 */
import type { KernelTool } from "@eta/core";
import { kernelOn } from "@eta/core";
import { MemoryStorage } from "@eta/core/storage";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { openSession } from "../src/open";
import { STEP_REVIEW_PROMPT } from "../src/prompts";

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});

const toolTurn = (name: string) =>
  assistantMessage({
    stopReason: "toolUse",
    content: [
      {
        type: "toolCall" as const,
        id: `c-${name}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        arguments: {},
      },
    ],
  });
const padTurns = (count = 4) =>
  Array.from({ length: count }, () => toolTurn("read"));
const stopTurn = () =>
  assistantMessage({ content: [{ type: "text", text: "done" }] });

const plainTool: KernelTool = { name: "read", execute: () => "read done" };

const structuredTool: KernelTool = {
  name: "snapshot",
  execute: () => ({
    content: [
      { type: "text", text: "captured" },
      { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
    ],
  }),
};

interface WireMessage {
  role?: string;
  content?: unknown;
}

const textOfMessage = (message: WireMessage): string => {
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) =>
        typeof part === "object" && part !== null && "text" in part
          ? String((part as { text?: unknown }).text ?? "")
          : "",
      )
      .join("\n");
  }
  return "";
};

const reminderToolResults = (call: {
  context: { messages: readonly unknown[] };
}): WireMessage[] =>
  (call.context.messages as readonly WireMessage[]).filter(
    (message) =>
      message.role === "toolResult" &&
      textOfMessage(message).includes("<system-reminder>"),
  );

const reminderUserMessages = (call: {
  context: { messages: readonly unknown[] };
}): WireMessage[] =>
  (call.context.messages as readonly WireMessage[]).filter(
    (message) =>
      message.role === "user" &&
      textOfMessage(message).includes("<system-reminder>"),
  );

describe("the reminder reaching a request", () => {
  it("attaches once per cycle onto tool_result in append-only history without injecting a user message", async () => {
    const storage = new MemoryStorage();
    const models = fakeModels([
      ...padTurns(),
      toolTurn("read"),
      toolTurn("read"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage,
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tasks.create("finish the harness");
    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    expect(reminderToolResults(models.calls[0]!)).toHaveLength(0);
    expect(reminderToolResults(models.calls[4]!)).toHaveLength(0);
    const turn6Reminders = reminderToolResults(models.calls[5]!);
    expect(turn6Reminders).toHaveLength(1);
    const reminderText = textOfMessage(turn6Reminders[0]!);
    expect(reminderText).toContain("read done");
    expect(reminderText).toContain("<system-reminder>");
    expect(reminderText).toContain(STEP_REVIEW_PROMPT);
    expect(reminderText).toContain("[ ] t1: finish the harness");

    expect(reminderToolResults(models.calls[6]!)).toHaveLength(1);
    expect(
      models.calls[6]!.context.messages.slice(
        0,
        models.calls[5]!.context.messages.length,
      ),
    ).toEqual(models.calls[5]!.context.messages);

    for (const call of models.calls) {
      expect(reminderUserMessages(call)).toHaveLength(0);
    }
    expect(
      session.log.transcript().filter((message) => message.role === "user"),
    ).toHaveLength(1);

    await session.kernel.dispose();
    session.stop();
  });

  it("appends a trailing text block on structured tool results without dropping images", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("snapshot"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tools.register(structuredTool);
    session.kernel.tasks.create("verify screenshot");
    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    const [tr] = reminderToolResults(models.calls[5]!);
    expect(tr).toBeDefined();
    expect(Array.isArray(tr?.content)).toBe(true);
    const blocks = tr!.content as { type: string; text?: string }[];
    expect(blocks.map((block) => block.type)).toEqual([
      "text",
      "image",
      "text",
    ]);
    expect(blocks[2]?.text).toContain("<system-reminder>");
    expect(blocks[2]?.text).toContain("[ ] t1: verify screenshot");

    await session.kernel.dispose();
    session.stop();
  });

  it("does not move the cacheable prefix", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("read"),
      toolTurn("read"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
      platform: {
        home: "/home/u",
        cwd: "/work",
        configPath: "/cfg",
        memoryTarget: "/work/.eta/MEMORY.md",
        memoryExists: false,
      },
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tasks.create("a task");
    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    const withReminder = models.calls[5]!;
    const without = models.calls[0]!;
    expect(reminderToolResults(withReminder)).toHaveLength(1);
    expect(withReminder.context.systemPrompt).toBe(
      without.context.systemPrompt,
    );
    expect(without.context.systemPrompt ?? "").toContain("<platform>");

    await session.kernel.dispose();
    session.stop();
  });

  it("stays quiet when there is nothing to review", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("read"),
      toolTurn("read"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.inject(userMsg("go"));
    await session.runner.run();
    for (const call of models.calls) {
      expect(reminderToolResults(call)).toHaveLength(0);
      expect(reminderUserMessages(call)).toHaveLength(0);
    }

    await session.kernel.dispose();
    session.stop();
  });

  it("goes quiet again when a task tool is used", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("read"),
      toolTurn("update_step"),
      ...padTurns(),
      toolTurn("read"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tools.register({ name: "update_step", execute: () => "ok" });
    session.kernel.tasks.create("a task");
    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    expect(reminderToolResults(models.calls[5]!)).toHaveLength(1);
    expect(reminderToolResults(models.calls[6]!)).toHaveLength(1);
    expect(reminderToolResults(models.calls[11]!)).toHaveLength(2);

    await session.kernel.dispose();
    session.stop();
  });

  it("outlives a run: a cycle ends at a task tool, not at a run boundary", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("read"),
      toolTurn("read"),
      stopTurn(),
      ...padTurns(),
      toolTurn("read"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tasks.create("a task");

    session.kernel.inject(userMsg("first run"));
    await session.runner.run();
    session.kernel.inject(userMsg("second run"));
    await session.runner.run();

    expect(reminderToolResults(models.calls[5]!)).toHaveLength(1);
    expect(reminderToolResults(models.calls.at(-1)!)).toHaveLength(1);

    await session.kernel.dispose();
    session.stop();
  });

  it("preserves isError and details when attaching a reminder onto a throwing or structured-error tool result", async () => {
    const models = fakeModels([...padTurns(), toolTurn("boom"), stopTurn()]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tools.register({
      name: "boom",
      execute: () => {
        throw new Error("disk failed");
      },
    });
    session.kernel.tasks.create("investigate error");

    const toolEnds: { toolName: string; isError: boolean }[] = [];
    const off = kernelOn(session.kernel.ctx)("tool:end", (event) => {
      toolEnds.push({ toolName: event.toolName, isError: event.isError });
    });

    session.kernel.inject(userMsg("go"));
    await session.runner.run();
    off();

    expect(toolEnds.at(-1)).toEqual({ toolName: "boom", isError: true });
    const [tr] = reminderToolResults(models.calls[5]!) as {
      isError?: boolean;
      content: { type: string; text?: string }[];
    }[];
    expect(tr).toBeDefined();
    expect(tr!.isError).toBe(true);
    const errText = tr!.content.map((p) => p.text ?? "").join("\n");
    expect(errText).toContain("disk failed");
    expect(errText).toContain("<system-reminder>");
    expect(errText).toContain("[ ] t1: investigate error");

    const models2 = fakeModels([
      ...padTurns(),
      toolTurn("structured_err"),
      stopTurn(),
    ]);
    const session2 = await openSession({
      storage: new MemoryStorage(),
      models: models2 as never,
    });
    session2.kernel.tools.register(plainTool);
    session2.kernel.tools.register({
      name: "structured_err",
      execute: () => ({
        isError: true,
        content: [{ type: "text", text: "bad request" }],
        details: { code: 400 },
      }),
    });
    session2.kernel.tasks.create("fix 400");
    session2.kernel.inject(userMsg("go"));
    await session2.runner.run();

    const [tr2] = reminderToolResults(models2.calls[5]!) as {
      isError?: boolean;
      details?: unknown;
      content: { type: string; text?: string }[];
    }[];
    expect(tr2?.isError).toBe(true);
    expect(tr2?.details).toEqual({ code: 400 });
    expect(tr2?.content[0]?.text).toBe("bad request");
    expect(tr2?.content[1]?.text).toContain("<system-reminder>");

    await session.kernel.dispose();
    session.stop();
    await session2.kernel.dispose();
    session2.stop();
  });

  it("suppresses reminders for mixed batches containing a step tool in both sequential and parallel modes", async () => {
    for (const toolExecution of ["sequential", "parallel"] as const) {
      const models = fakeModels([
        ...padTurns(),
        assistantMessage({
          stopReason: "toolUse",
          content: [
            { type: "toolCall", id: "c1", name: "read", arguments: {} },
            {
              type: "toolCall",
              id: "c2",
              name: "update_step",
              arguments: { id: "t1", status: "in_progress" },
            },
          ],
        }),
        stopTurn(),
      ]);
      const session = await openSession({
        storage: new MemoryStorage(),
        models: models as never,
        config: { toolExecution },
      });
      session.kernel.tools.register(plainTool);
      session.kernel.tasks.create("mixed batch task");
      session.kernel.inject(userMsg("go"));
      await session.runner.run();

      expect(
        reminderToolResults(models.calls[5]!),
        `${toolExecution}: mixed batch must not emit a reminder`,
      ).toHaveLength(0);
      expect(JSON.stringify(models.calls[5]!.context.messages)).toContain(
        "[~] t1: mixed batch task",
      );

      await session.kernel.dispose();
      session.stop();
    }
  });

  it("fires reminders and preserves isError on before-blocked and unknown tool calls", async () => {
    const models = fakeModels([
      ...padTurns(),
      toolTurn("blocked_tool"),
      stopTurn(),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    session.kernel.tools.register(plainTool);
    session.kernel.tools.register({
      name: "blocked_tool",
      execute: () => "never",
    });
    session.kernel.tools.use({
      name: "policy",
      before: (name, args) =>
        name === "blocked_tool"
          ? { ok: false, blockReason: "denied" }
          : { ok: true, args },
    });
    session.kernel.tasks.create("handle blocked tool");

    session.kernel.inject(userMsg("go"));
    await session.runner.run();

    const [blockedTr] = reminderToolResults(models.calls[5]!) as {
      isError?: boolean;
      content: { type: string; text?: string }[];
    }[];
    expect(blockedTr).toBeDefined();
    expect(blockedTr!.isError).toBe(true);
    const blockedText = blockedTr!.content.map((p) => p.text ?? "").join("\n");
    expect(blockedText).toContain("blocked by policy: denied");
    expect(blockedText).toContain("<system-reminder>");
    expect(blockedText).toContain("[ ] t1: handle blocked tool");

    const models2 = fakeModels([
      ...padTurns(),
      toolTurn("no_such_tool"),
      stopTurn(),
    ]);
    const session2 = await openSession({
      storage: new MemoryStorage(),
      models: models2 as never,
    });
    session2.kernel.tools.register(plainTool);
    session2.kernel.tasks.create("handle unknown tool");
    session2.kernel.inject(userMsg("go"));
    await session2.runner.run();

    const [unknownTr] = reminderToolResults(models2.calls[5]!) as {
      isError?: boolean;
      content: { type: string; text?: string }[];
    }[];
    expect(unknownTr).toBeDefined();
    expect(unknownTr!.isError).toBe(true);
    const unknownText = unknownTr!.content.map((p) => p.text ?? "").join("\n");
    expect(unknownText).toContain("unknown tool: no_such_tool");
    expect(unknownText).toContain("<system-reminder>");

    await session.kernel.dispose();
    session.stop();
    await session2.kernel.dispose();
    session2.stop();
  });
});
