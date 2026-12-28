import type { OpenSessionArgs, RunOutcome } from "@eta/client-contracts";
import type { ClientFrame, ServerFrame } from "@eta/client-wire-proto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
  const dir = await mkdtemp(join(tmpdir(), "eta-daemon-compaction-"));
  tempDirs.push(dir);
  return dir;
}

describe("daemon native session compaction (#1827)", () => {
  it("runs automatic threshold compaction over remoteModels and persists a compaction entry", async () => {
    const dataDir = await scratch();
    const cwd = await scratch();
    const node = new DaemonNode({
      dataDir,
      home: dataDir,
      version: "test",
    });
    await node.start();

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

    const seenSystemPrompts: string[] = [];
    const models = fakeModels([
      // Turn 1: report usage past the 64K default ceiling so Turn 2 triggers compaction.
      assistantMessage({
        content: [{ type: "text", text: "turn-1 reply ".repeat(6_000) }],
        usage: {
          input: 70_000,
          output: 500,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 70_500,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      }),
      // Turn 2: report usage again so there is a prior turn to summarize before Turn 3.
      assistantMessage({
        content: [{ type: "text", text: "turn-2 reply ".repeat(6_000) }],
        usage: {
          input: 75_000,
          output: 500,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 75_500,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      }),
      // Compaction summarizer response.
      assistantMessage({
        content: [{ type: "text", text: "## Goal\nCompacted daemon history." }],
      }),
      // Turn 3 reply after compaction.
      assistantMessage({
        content: [{ type: "text", text: "after-compaction" }],
      }),
    ]);

    primaryPeer.handle("model.stream", async (raw, { signal, emit }) => {
      const params = raw as {
        model: { provider: string; id: string };
        context: { systemPrompt?: string };
        options?: Record<string, unknown>;
      };
      seenSystemPrompts.push(params.context.systemPrompt ?? "");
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

    try {
      const baseModel = models.getModel("fake", "fake-model")!;
      const opened = await callMachine<{ session: string }>("open", {
        cwd,
        title: "Remote compaction check",
        agentId: "agent-1",
        conversationId: "conv-1",
        model: "fake:fake-model",
        modelSpec: modelSpecOf(baseModel, {
          provider: "fake",
          id: "fake-model",
        }),
        agentPrompt: "You are Ada.",
        stamp: "v1:compaction",
        tools: [],
      } satisfies OpenSessionArgs);

      await primaryPeer.call("run", {
        session: opened.session,
        text: "first long turn ".repeat(5_000),
      });
      await primaryPeer.call("run", {
        session: opened.session,
        text: "second long turn ".repeat(5_000),
      });
      const third = (await primaryPeer.call("run", {
        session: opened.session,
        text: "third turn should trigger compaction",
      })) as RunOutcome;

      expect(third.status).toBe("completed");
      expect(
        seenSystemPrompts.some((prompt) =>
          prompt.toLowerCase().includes("summariz"),
        ),
      ).toBe(true);

      const journal = await readFile(
        join(dataDir, "sessions", opened.session, "journal.jsonl"),
        "utf8",
      );
      expect(journal).toContain('"type":"compaction"');
    } finally {
      attached.close();
      await node.close();
    }
  });
});
