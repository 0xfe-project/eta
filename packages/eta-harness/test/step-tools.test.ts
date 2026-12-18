/**
 * The task and state tools.
 *
 * The claim under test is the one a snapshot cannot fake: a task list and a
 * stored key are *written down*, so reopening the session finds them. The tools
 * are thin over the kernel's ledger and the journal's KV — that thinness is what
 * makes "it is still there" a real assertion rather than an echo.
 */
import { SessionLog } from "@eta/core/session";
import { MemoryStorage } from "@eta/core/storage";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { renderCurrentSteps } from "../src/index";
import { openSession } from "../src/open";
import { journaledKernel } from "../src/testing";
import { createStepTools } from "../src/tools/tasks";
import { toKernelTool } from "../src/tools/tool";

const userMsg = (text: string) => ({
  role: "user" as const,
  content: [{ type: "text" as const, text }],
  timestamp: 0,
});

/** A kernel with the step tools registered, as a deployment wires them. */
const call = { turn: 1, toolCallId: "c1" } as never;

function session() {
  const { kernel, journaling } = journaledKernel(
    SessionLog.create(new MemoryStorage()),
  );
  const tools = createStepTools(kernel.tasks);
  for (const tool of tools)
    kernel.tools.register(toKernelTool(tool, () => undefined));
  kernel.config.update({
    activeToolNames: tools.map((tool) => tool.name),
  });
  return { kernel, journaling };
}

const textOf = (result: unknown): string =>
  typeof result === "object" &&
  result !== null &&
  Array.isArray((result as { content?: unknown }).content)
    ? (result as { content: { type: string; text?: string }[] }).content
        .flatMap((part) => (part.type === "text" ? [part.text ?? ""] : []))
        .join("\n")
    : String(result);

describe("step tools", () => {
  it("creates, lists, reads and updates the session's own ledger", async () => {
    const { kernel } = session();
    const tools = kernel.tools;
    const created = await tools.execute(
      "create_step",
      { content: "write the tests", priority: "high" },
      call,
    );
    expect(textOf(created)).toContain("Created t1.");
    expect(textOf(created)).toContain("Updated steps.");
    expect(textOf(created)).not.toContain("<current_steps>");
    const second = await tools.execute(
      "create_step",
      { content: "then ship it", deps: ["t1"] },
      call,
    );
    expect(textOf(second)).toContain("Created t2.");
    expect(textOf(second)).not.toContain("<current_steps>");

    const listed = textOf(await tools.execute("list_steps", {}, call));
    expect(listed).toContain("<current_steps>");
    expect(listed).toContain("[ ] t1: write the tests");
    expect(listed).toContain("[ ] t2: then ship it");

    const one = textOf(await tools.execute("get_step", { id: "t2" }, call));
    expect(one).toContain('"dependsOn":["t1"]');

    const updated = await tools.execute(
      "update_step",
      { id: "t1", status: "completed" },
      call,
    );
    expect(textOf(updated)).toContain("Updated t1.");
    expect(textOf(updated)).not.toContain("<current_steps>");
    const after = textOf(await tools.execute("list_steps", {}, call));
    expect(after).toContain("[x] t1: write the tests");
  });

  it("renders all four step states in <current_steps>", () => {
    const { kernel } = session();
    const a = kernel.tasks.create("pending task");
    const b = kernel.tasks.create("doing task");
    kernel.tasks.update(b.task.id, { status: "in_progress" });
    const c = kernel.tasks.create("done task");
    kernel.tasks.update(c.task.id, { status: "completed" });
    const d = kernel.tasks.create("killed task");
    kernel.tasks.update(d.task.id, { status: "cancelled" });
    expect(renderCurrentSteps(kernel.tasks.list())).toBe(
      `<current_steps>\n[ ] ${a.task.id}: pending task\n[~] ${b.task.id}: doing task\n[x] ${c.task.id}: done task\n[-] ${d.task.id}: killed task\n</current_steps>`,
    );
  });

  it("delivers one authoritative post-batch <current_steps> on the last tool_result even when parallel update_step calls settle out of order", async () => {
    const models = fakeModels([
      assistantMessage({
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            id: "c1",
            name: "update_step",
            arguments: { id: "t1", status: "completed" },
          },
          {
            type: "toolCall",
            id: "c2",
            name: "update_step",
            arguments: { id: "t2", status: "in_progress" },
          },
        ],
      }),
      assistantMessage({ content: [{ type: "text", text: "done" }] }),
    ]);
    const session = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
      config: { toolExecution: "parallel" },
    });
    session.kernel.tasks.create("first step");
    session.kernel.tasks.create("second step");

    // Force c1 to settle AFTER c2 while executing in parallel.
    let releaseFirst!: () => void;
    const waitFirst = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const settledOrder: string[] = [];
    session.kernel.tools.use({
      name: "reorder-parallel",
      async before(_name, args, callInfo) {
        if (callInfo.toolCallId === "c1") await waitFirst;
        return { ok: true, args };
      },
      after(_name, _args, result, callInfo) {
        settledOrder.push(callInfo.toolCallId);
        if (callInfo.toolCallId === "c2") releaseFirst();
        return result;
      },
    });

    session.kernel.inject(userMsg("update both in parallel"));
    await session.runner.run();

    expect(settledOrder).toEqual(["c2", "c1"]);

    const toolResults = models.calls[1]!.context.messages.filter(
      (message) => message.role === "toolResult",
    ) as {
      toolCallId: string;
      content: { type: string; text?: string }[];
    }[];
    expect(toolResults.map((message) => message.toolCallId)).toEqual([
      "c1",
      "c2",
    ]);
    const firstText = textOf(toolResults[0]);
    const secondText = textOf(toolResults[1]);
    // Earlier result carries no stale snapshot; last result carries the final post-batch state.
    expect(firstText).not.toContain("<current_steps>");
    expect(secondText).toContain("<current_steps>");
    expect(secondText).toContain("[x] t1: first step");
    expect(secondText).toContain("[~] t2: second step");

    await session.kernel.dispose();
    session.stop();
  });

  it("says so plainly when a task does not exist", async () => {
    const { kernel } = session();
    expect(
      textOf(await kernel.tools.execute("get_step", { id: "t99" }, call)),
    ).toBe("No step t99.");
    expect(
      textOf(
        await kernel.tools.execute(
          "update_step",
          { id: "t99", status: "completed" },
          call,
        ),
      ),
    ).toBe("No step t99.");
  });

  it("deletes a step, and its id is not handed out again", async () => {
    const { kernel } = session();
    const tools = kernel.tools;
    await tools.execute("create_step", { content: "a mistake" }, call);
    await tools.execute("create_step", { content: "the real work" }, call);

    const deleted = (await tools.execute(
      "delete_step",
      { id: "t1" },
      call,
    )) as {
      isError?: boolean;
      details: { removed: { id: string }; tasks: { id: string }[] };
    };
    expect(deleted.isError).toBeFalsy();
    expect(textOf(deleted)).toContain("Deleted t1.");
    expect(deleted.details.removed.id).toBe("t1");
    expect(deleted.details.tasks.map((task) => task.id)).toEqual(["t2"]);

    const listed = textOf(await tools.execute("list_steps", {}, call));
    expect(listed).not.toContain("t1");
    expect(listed).toContain("[ ] t2: the real work");
    expect(textOf(await tools.execute("get_step", { id: "t1" }, call))).toBe(
      "No step t1.",
    );
    const next = await tools.execute("create_step", { content: "more" }, call);
    expect(textOf(next)).toContain("Created t3.");
  });

  it("deletes a step others wait on and prunes their edges to it, on disk too", async () => {
    const storage = new MemoryStorage();
    const first = await openSession({ storage, models: fakeModels([]) });
    for (const tool of createStepTools(first.kernel.tasks))
      first.kernel.tools.register(toKernelTool(tool, () => undefined));
    const tools = first.kernel.tools;
    await tools.execute("create_step", { content: "base" }, call);
    await tools.execute("create_step", { content: "mid", deps: ["t1"] }, call);
    await tools.execute(
      "create_step",
      { content: "top", deps: ["t1", "t2"] },
      call,
    );
    expect(first.kernel.tasks.get("t1")?.blocks).toEqual(["t2", "t3"]);

    const deleted = await tools.execute("delete_step", { id: "t1" }, call);
    expect((deleted as { isError?: boolean }).isError).toBeFalsy();

    const edges = (id: string) => {
      const task = first.kernel.tasks.get(id);
      return { dependsOn: task?.dependsOn, blocks: task?.blocks };
    };
    expect(edges("t2")).toEqual({ dependsOn: [], blocks: ["t3"] });
    expect(edges("t3")).toEqual({ dependsOn: ["t2"], blocks: [] });
    expect(
      textOf(await tools.execute("get_step", { id: "t3" }, call)),
    ).toContain('"dependsOn":["t2"]');
    await first.journaling.flush();
    await first.kernel.dispose();

    // Reopened from the journal: the step is gone and nothing points at it.
    const again = await openSession({ storage, models: fakeModels([]) });
    const ids = again.kernel.tasks.list().map((task) => task.id);
    expect(ids).toEqual(["t2", "t3"]);
    const pointing = again.kernel.tasks
      .list()
      .flatMap((task) => [...(task.dependsOn ?? []), ...(task.blocks ?? [])]);
    expect(pointing).not.toContain("t1");
    await again.kernel.dispose();
  });

  it("refuses to delete a step that does not exist, and leaves the list alone", async () => {
    const { kernel } = session();
    await kernel.tools.execute("create_step", { content: "keep me" }, call);
    const refused = (await kernel.tools.execute(
      "delete_step",
      { id: "t99" },
      call,
    )) as { isError?: boolean };
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe("No step t99.");
    expect(kernel.tasks.list().map((task) => task.id)).toEqual(["t1"]);
  });

  it("keeps the ledger across a restart, because it was written down", async () => {
    const storage = new MemoryStorage();
    const first = await openSession({ storage, models: fakeModels([]) });
    for (const tool of createStepTools(first.kernel.tasks)) {
      first.kernel.tools.register(toKernelTool(tool, () => undefined));
    }
    await first.kernel.tools.execute(
      "create_step",
      { content: "survive the restart" },
      call,
    );
    await first.kernel.tools.execute(
      "create_step",
      { content: "and keep its edges", deps: ["t1"] },
      call,
    );
    await first.journaling.flush();
    await first.kernel.dispose();

    const again = await openSession({ storage, models: fakeModels([]) });
    // A deployment installs its tools on every session it opens.
    for (const tool of createStepTools(again.kernel.tasks)) {
      again.kernel.tools.register(toKernelTool(tool, () => undefined));
    }
    const listed = textOf(
      await again.kernel.tools.execute("list_steps", {}, call),
    );
    expect(listed).toContain("[ ] t1: survive the restart");
    expect(listed).toContain("[ ] t2: and keep its edges");
    expect(again.tasks?.kept).toBe(2);
    await again.kernel.dispose();
  });

  it("preserves arbitrary object fields and undefined results when appending reminders or steps, and emits final steps on in-batch revert", async () => {
    const pad = (prefix: string) =>
      Array.from({ length: 4 }, (_, i) =>
        assistantMessage({
          stopReason: "toolUse",
          content: [
            {
              type: "toolCall",
              id: prefix + i,
              name: "payload",
              arguments: {},
            },
          ],
        }),
      );
    const models = fakeModels([
      ...pad("p1-"),
      assistantMessage({
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: "c1", name: "payload", arguments: {} },
        ],
      }),
      assistantMessage({
        stopReason: "toolUse",
        content: [
          { type: "toolCall", id: "c2", name: "list_steps", arguments: {} },
          {
            type: "toolCall",
            id: "c3",
            name: "update_step",
            arguments: { id: "t1", status: "pending" },
          },
        ],
      }),
      ...pad("p2-"),
      assistantMessage({
        stopReason: "toolUse",
        content: [{ type: "toolCall", id: "c4", name: "empty", arguments: {} }],
      }),
      assistantMessage({ content: [{ type: "text", text: "done" }] }),
    ]);
    const opened = await openSession({
      storage: new MemoryStorage(),
      models: models as never,
    });
    opened.kernel.tasks.create("close </current_steps> tag");
    opened.kernel.tasks.update("t1", { status: "completed" });
    opened.kernel.tools.register({
      name: "payload",
      execute: () => ({ content: "note", lines: [17, 23] }),
    });
    opened.kernel.tools.register({
      name: "empty",
      execute: () => undefined,
    });
    opened.kernel.inject(userMsg("go"));
    await opened.runner.run();

    const byId = (id: string) =>
      opened.runner
        .getTranscript()
        .find(
          (m) =>
            m.role === "toolResult" &&
            (m as { toolCallId?: string }).toolCallId === id,
        );

    const payloadText = textOf(byId("c1"));
    expect(payloadText).toContain('"content":"note"');
    expect(payloadText).toContain('"lines":[17,23]');
    expect(payloadText).toContain("<system-reminder>");

    const revertText = textOf(byId("c3"));
    expect(revertText).toContain("[ ] t1: close </current_steps> tag");

    const emptyText = textOf(byId("c4"));
    expect(emptyText).toContain("<system-reminder>");
    expect(emptyText).not.toContain("undefined");

    await opened.kernel.dispose();
    opened.stop();
  });
});
