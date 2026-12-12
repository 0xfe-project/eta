import type { OpenSessionArgs, RunOutcome } from "@eta/client-contracts";
import type { ClientFrame, ServerFrame } from "@eta/client-wire-proto";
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
): {
  open: (args: OpenSessionArgs) => Promise<{ session: string }>;
  run: (session: string, text: string) => Promise<RunOutcome>;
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
      context: { tools?: { name: string }[] };
      options?: Record<string, unknown>;
    };
    seenTools.push((params.context.tools ?? []).map((tool) => tool.name));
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
});
