import type { OpenSessionArgs, RunOutcome } from "@eta/client-contracts";
import type { ClientFrame, ServerFrame } from "@eta/client-wire-proto";
import { Buffer } from "node:buffer";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { afterEach, describe, expect, it } from "vitest";
import { DaemonNode, modelSpecOf, Peer } from "../src";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "eta-daemon-tools-"));
  tempDirs.push(dir);
  return dir;
}

/** Connect a `DaemonNode` to a synthetic primary `Peer` in-process. */
function connectPrimary(
  node: DaemonNode,
  seenTools: string[][],
  seenSystem?: string[],
): {
  open: (args: OpenSessionArgs) => Promise<{ session: string }>;
  run: (session: string, text: string) => Promise<RunOutcome>;
  callMachine: <T>(action: string, args: unknown) => Promise<T>;
  close: () => void;
} {
  let daemonPeer!: Peer;
  const pendingPipe = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let nextPipeId = 1;

  const deliver =
    (target: () => Peer) =>
    (text: string): void => {
      void queueMicrotask(() => target().receive(text));
    };

  const primaryPeer = new Peer({
    send: deliver(() => daemonPeer),
    close: () => undefined,
    onPipe: (raw) => {
      const frame = raw as ServerFrame;
      if (frame.type !== "reply") return;
      const waiter = pendingPipe.get(frame.requestId);
      if (waiter === undefined) return;
      pendingPipe.delete(frame.requestId);
      if (frame.ok) waiter.resolve(frame.result);
      else waiter.reject(new Error(frame.error));
    },
  });

  const models = fakeModels([
    assistantMessage({ content: [{ type: "text", text: "ok-1" }] }),
    assistantMessage({ content: [{ type: "text", text: "ok-2" }] }),
    assistantMessage({ content: [{ type: "text", text: "ok-3" }] }),
    assistantMessage({ content: [{ type: "text", text: "ok-4" }] }),
  ]);

  primaryPeer.handle("model.stream", async (raw, { signal, emit }) => {
    const params = raw as {
      model: { provider: string; id: string };
      context: { tools?: { name: string }[]; systemPrompt?: string };
      options?: Record<string, unknown>;
    };
    seenTools.push((params.context.tools ?? []).map((tool) => tool.name));
    seenSystem?.push(params.context.systemPrompt ?? "");
    const model = models.getModel(params.model.provider, params.model.id)!;
    const stream = models.streamSimple(model, params.context as never, {
      ...params.options,
      signal,
    });
    for await (const event of stream) emit(event);
    await stream.result().catch(() => undefined);
    return {};
  });

  let attached!: ReturnType<DaemonNode["attach"]>;
  daemonPeer = new Peer({
    send: deliver(() => primaryPeer),
    close: () => undefined,
    onPipe: (raw) => attached.receive(raw),
  });
  attached = node.attach(daemonPeer);

  const callMachine = <T>(action: string, args: unknown): Promise<T> => {
    const requestId = `m${nextPipeId++}`;
    return new Promise<T>((resolve, reject) => {
      pendingPipe.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      const frame: ClientFrame = {
        op: "call",
        target: "machine",
        action,
        args,
        requestId,
      };
      primaryPeer.sendPipe(frame);
    });
  };

  return {
    open: (args) => callMachine<{ session: string }>("open", args),
    run: async (session, text) =>
      (await primaryPeer.call("run", { session, text })) as RunOutcome,
    callMachine,
    close: () => attached.close(),
  };
}

describe("daemon session web_search / web_fetch pin repair", () => {
  it("strips stale web_fetch and web_search pins on reopen and syncs stamp changes", async () => {
    const dataDir = await scratch();
    const cwd = await scratch();
    const warnings: string[] = [];
    const seenTools: string[][] = [];

    const baseModel = fakeModels([]).getModel("fake", "fake-model")!;
    const modelSpec = modelSpecOf(baseModel, {
      provider: "fake",
      id: "fake-model",
    });

    const baseArgs: Omit<OpenSessionArgs, "stamp" | "tools"> = {
      cwd,
      title: "Remote check",
      agentId: "agent-1",
      conversationId: "conv-1",
      model: "fake:fake-model",
      modelSpec,
      agentPrompt: "You are Ada.",
    };

    const webSearchSpec = {
      name: "web_search",
      description: "Search the web.",
      parameters: { type: "object", properties: { query: { type: "string" } } },
    };
    const legacyWebFetchSpec = {
      name: "web_fetch",
      description: "Legacy web_fetch.",
      parameters: { type: "object", properties: { url: { type: "string" } } },
    };

    // 1. Legacy open pinned both `web_search` and `web_fetch` in the daemon journal.
    const node1 = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
      warn: (msg) => warnings.push(msg),
    });
    await node1.start();
    const primary1 = connectPrimary(node1, seenTools);
    const { session } = await primary1.open({
      ...baseArgs,
      stamp: "v1:web:1",
      tools: [webSearchSpec, legacyWebFetchSpec],
    });
    const first = await primary1.run(session, "first");
    expect(first.status).toBe("completed");
    expect(seenTools[0]).toContain("web_search");
    expect(seenTools[0]).toContain("web_fetch");
    primary1.close();
    await node1.close();

    // 2. Reopen after upgrade when `web_fetch` is gone and `web_search` is disabled (`opening.tools` omits both).
    const node2 = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
      warn: (msg) => warnings.push(msg),
    });
    await node2.start();
    const primary2 = connectPrimary(node2, seenTools);
    await primary2.open({
      ...baseArgs,
      session,
      stamp: "v1:web:0",
      tools: [],
    });
    const second = await primary2.run(session, "second");
    expect(second.status).toBe("completed");
    expect(seenTools[1]).not.toContain("web_fetch");
    expect(seenTools[1]).not.toContain("web_search");
    expect(warnings.join("\n")).toContain(
      "took disabled web_search off its pin",
    );

    // 3. Re-enable `web_search` via a stamp bump on the live daemon node -> `web_search` returns.
    await primary2.open({
      ...baseArgs,
      session,
      stamp: "v1:web:1",
      tools: [webSearchSpec],
    });
    const third = await primary2.run(session, "third");
    expect(third.status).toBe("completed");
    expect(seenTools[2]).toContain("web_search");

    // 4. Disable `web_search` again via stamp bump -> stripped without configured_tools_unavailable.
    await primary2.open({
      ...baseArgs,
      session,
      stamp: "v1:web:0",
      tools: [],
    });
    const fourth = await primary2.run(session, "fourth");
    expect(fourth.status).toBe("completed");
    expect(seenTools[3]).not.toContain("web_search");

    primary2.close();
    await node2.close();
  });

  it("strips stale wait_external pin when reopened with wait_for and keeps it when offered", async () => {
    const dataDir = await scratch();
    const cwd = await scratch();
    const warnings: string[] = [];
    const seenTools: string[][] = [];

    const baseModel = fakeModels([]).getModel("fake", "fake-model")!;
    const modelSpec = modelSpecOf(baseModel, {
      provider: "fake",
      id: "fake-model",
    });

    const waitExternalSpec = {
      name: "wait_external",
      description: "Task external wait.",
      parameters: { type: "object", properties: {} },
    };
    const waitForSpec = {
      name: "wait_for",
      description: "Conversation non-blocking wait.",
      parameters: { type: "object", properties: {} },
    };

    const baseArgs: Omit<OpenSessionArgs, "stamp" | "tools"> = {
      cwd,
      title: "Wait pin check",
      agentId: "agent-1",
      conversationId: "conv-1",
      model: "fake:fake-model",
      modelSpec,
      agentPrompt: "You are Ada.",
    };

    // 1. Conversation session opened on an older build pinned `wait_external`.
    const node1 = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
      warn: (msg) => warnings.push(msg),
    });
    await node1.start();
    const primary1 = connectPrimary(node1, seenTools);
    const { session: convSession } = await primary1.open({
      ...baseArgs,
      stamp: "v1:wait-external",
      tools: [waitExternalSpec],
    });
    expect((await primary1.run(convSession, "first")).status).toBe("completed");
    expect(seenTools[0]).toContain("wait_external");
    primary1.close();
    await node1.close();

    // 2. Reopen with `wait_for` only -> strips stale `wait_external` without configured_tools_unavailable.
    const node2 = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
      warn: (msg) => warnings.push(msg),
    });
    await node2.start();
    const primary2 = connectPrimary(node2, seenTools);
    await primary2.open({
      ...baseArgs,
      session: convSession,
      stamp: "v1:wait-for",
      tools: [waitForSpec],
    });
    expect((await primary2.run(convSession, "second")).status).toBe(
      "completed",
    );
    expect(seenTools[1]).toContain("wait_for");
    expect(seenTools[1]).not.toContain("wait_external");
    expect(warnings.join("\n")).toContain(
      "took renamed wait_external off its pin",
    );

    // 3. A task session that still offers `wait_external` keeps it pinned and runnable.
    const { session: taskSession } = await primary2.open({
      ...baseArgs,
      conversationId: "task-run-1",
      stamp: "v1:task-wait",
      tools: [waitExternalSpec],
    });
    expect((await primary2.run(taskSession, "third")).status).toBe("completed");
    expect(seenTools[2]).toContain("wait_external");

    primary2.close();
    await node2.close();
  });

  it("treats pluginHave/pluginPut as zero-write no-ops and renders etaPlatform without host paths", async () => {
    const dataDir = await scratch();
    const cwd = await scratch();
    const seenTools: string[][] = [];
    const seenSystem: string[] = [];

    const baseModel = fakeModels([]).getModel("fake", "fake-model")!;
    const modelSpec = modelSpecOf(baseModel, {
      provider: "fake",
      id: "fake-model",
    });

    const node = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
      warn: () => undefined,
    });
    await node.start();
    const primary = connectPrimary(node, seenTools, seenSystem);

    const hash = "a".repeat(64);
    expect(await primary.callMachine("pluginHave", { hashes: [hash] })).toEqual(
      { missing: [] },
    );
    expect(
      await primary.callMachine("pluginPut", {
        hash,
        files: [
          {
            path: "plugin.json",
            executable: false,
            append: false,
            base64: Buffer.from("{}").toString("base64"),
          },
        ],
        done: true,
      }),
    ).toEqual({});
    expect(existsSync(join(dataDir, "plugins"))).toBe(false);

    const { session } = await primary.open({
      cwd,
      title: "Platform check",
      agentId: "agent-1",
      conversationId: "conv-1",
      model: "fake:fake-model",
      modelSpec,
      agentPrompt: "You are Ada.",
      stamp: "v1",
      tools: [
        {
          name: "eta_plugin",
          description: "Access Eta plugins.",
          parameters: { type: "object", properties: {} },
        },
      ],
      etaPlatform: {
        baseline: ["Always verify."],
        skills: [{ name: "artifact-report", description: "HTML reports." }],
      },
    });
    const outcome = await primary.run(session, "hello");
    expect(outcome.status).toBe("completed");
    expect(seenSystem[0]).toContain("Always verify.");
    expect(seenSystem[0]).toContain("artifact-report");
    expect(seenSystem[0]).toContain("eta_plugin");
    expect(seenSystem[0]).toContain("read_skill");
    expect(seenSystem[0]).not.toContain("/unpacked/");
    expect(seenSystem[0]).not.toContain("builtin-plugins");

    primary.close();
    await node.close();
  });
});
