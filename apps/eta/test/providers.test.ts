/**
 * Model providers through the real host: a client saves a custom OpenAI-compatible provider over
 * the socket, the `providers` state moves, and the key is a boolean on the wire and a string only
 * in the config file, which only its owner can read.
 */
import type { ProvidersView, ServerFrame } from "@eta/client-contracts";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { world } from "./support/world";

type StateFrame = Extract<ServerFrame, { type: "state" }>;

const SECRET = "sk-test-0123456789abcdef";

/** The `providers` config as the newest state frame left it. */
function configOf(frames: ServerFrame[]): ProvidersView | undefined {
  let config: ProvidersView | undefined;
  for (const frame of frames) {
    if (frame.type !== "state" || frame.target !== "providers") continue;
    const sections =
      (frame as StateFrame).snapshot?.sections ??
      (frame as StateFrame).patch?.sections;
    if (sections?.config !== undefined)
      config = sections.config as ProvidersView;
  }
  return config;
}

describe("model providers", () => {
  it("save a custom provider: state moves, the key stays off the wire, the file is private", async () => {
    const host = await testHost();
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    const hello = await client.hello();
    // An eager target: its state rides in hello (empty until the host has read the file).
    expect(Object.keys(hello.state)).toContain("providers");

    // Subscribing is what brings the pushes; the snapshot carries the revision a write must carry.
    client.subscribe("providers");
    await until(() => configOf(client.frames) !== undefined);
    const first = configOf(client.frames)!;
    expect(first.providers).toEqual([]);

    const saved = (await client.call("providers", "save", {
      revision: first.revision,
      provider: {
        id: "custom",
        name: "Custom",
        kind: "openai-compatible",
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: SECRET,
        headers: { "x-test": "1" },
        models: [{ id: "m1", name: "One", contextWindow: 32_000 }],
      },
    })) as { revision: string };

    await until(
      () =>
        configOf(client.frames)?.providers.some((p) => p.id === "custom") ===
        true,
    );
    const view = configOf(client.frames)!;
    expect(view.revision).toBe(saved.revision);
    expect(view.providers).toEqual([
      {
        id: "custom",
        name: "Custom",
        kind: "openai-compatible",
        baseUrl: "http://127.0.0.1:9/v1",
        // The key is reported as present; the key itself is not on the wire.
        hasApiKey: true,
        headers: { "x-test": "1" },
        models: [{ id: "m1", name: "One", contextWindow: 32_000 }],
      },
    ]);
    expect(JSON.stringify(client.frames)).not.toContain(SECRET);

    // On disk the config holds the key, readable by its owner alone.
    const path = join(host.dataDir, "config.json");
    expect(JSON.parse(await readFile(path, "utf8")).providers[0].apiKey).toBe(
      SECRET,
    );
    if (process.platform !== "win32")
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    client.close();
  });

  it("refuse a write made on a config that has moved on, and take it back by id", async () => {
    const host = await testHost();
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    await client.hello();
    client.subscribe("providers");
    await until(() => configOf(client.frames) !== undefined);
    const stale = configOf(client.frames)!.revision;
    const provider = {
      id: "a",
      baseUrl: "http://127.0.0.1:9/v1",
      models: [{ id: "m" }],
    };
    await client.call("providers", "save", { revision: stale, provider });

    await expect(
      client.call("providers", "save", {
        revision: stale,
        provider: { ...provider, id: "b" },
      }),
    ).rejects.toThrow("config_changed");

    await until(() => configOf(client.frames)?.providers.length === 1);
    const current = configOf(client.frames)!;
    // The refused write left the file as the first write made it.
    expect(current.providers.map((entry) => entry.id)).toEqual(["a"]);
    expect(
      JSON.parse(
        await readFile(join(host.dataDir, "config.json"), "utf8"),
      ).providers.map((entry: { id: string }) => entry.id),
    ).toEqual(["a"]);
    await client.call("providers", "delete", {
      revision: current.revision,
      id: "a",
    });
    await until(() => configOf(client.frames)?.providers.length === 0);
    // And there is no default model to point at what was deleted.
    expect(configOf(client.frames)).not.toHaveProperty("defaultModel");
    client.close();
  });
});

it("replays a signed Chat tool call after execution and a host restart", async () => {
  const dataDir = await tempDir();
  interface ChatRequest {
    messages: { tool_calls?: unknown[] }[];
    tools?: { function: { name: string } }[];
  }
  const calls: ChatRequest[] = [];
  const signed = {
    id: "call_board",
    type: "function",
    function: { name: "list_tasks", arguments: "{}" },
    extra_content: { google: { thought_signature: "fixture+/==" } },
  };
  const endpoint = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as ChatRequest;
      // Other host work (e.g. memory extraction) can use the same provider.
      const chat = body.tools?.some(
        (tool) => tool.function.name === "list_tasks",
      );
      if (chat) calls.push(body);
      const first = chat && calls.length === 1;
      const delta = first
        ? { tool_calls: [{ index: 0, ...signed }] }
        : { content: "All done." };
      const choices = [
        { index: 0, delta, finish_reason: first ? "tool_calls" : "stop" },
      ];
      return new Response(
        `data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`,
        {
          headers: { "content-type": "text/event-stream" },
        },
      );
    },
  });
  // Use the configured provider, not the test host's scripted model layer.
  const start = () => world({ dataDir, models: undefined, captain: false });
  try {
    const first = await start();
    first.client.subscribe("providers");
    await until(() => configOf(first.client.frames) !== undefined);
    await first.client.call("providers", "save", {
      revision: configOf(first.client.frames)!.revision,
      provider: {
        id: "relay",
        kind: "openai-compatible",
        baseUrl: `http://127.0.0.1:${endpoint.port}/v1`,
        models: [{ id: "alias" }],
      },
    });
    const agent = await first.agent("Ada", { model: "relay:alias" });
    const project = await first.project();
    const group = await first.group(project.id, [agent.id]);
    const ask = async (w: typeof first) => {
      await w.watch(group.id);
      const sent = await w.send(group.id, "Check the board");
      const row = await w.settled(group.id, sent.replies[0]!.id);
      expect(row.text).toContain("All done.");
    };
    await ask(first);
    expect(calls[1]?.messages).toContainEqual(
      expect.objectContaining({
        role: "tool",
        tool_call_id: signed.id,
        content: expect.stringContaining("The board has no such tasks."),
      }),
    );
    const sessionId = first.client.section<{ sessionId: string }[]>(
      `conversations.${group.id}`,
      "members",
    )![0]!.sessionId;
    first.client.close();
    await first.host.close();
    const journal = await readFile(
      join(dataDir, "sessions", sessionId, "journal.jsonl"),
      "utf8",
    );
    expect(journal).toContain('"thoughtSignature":"fixture+/=="');
    const second = await start();
    await ask(second);
    second.client.close();
    expect(calls).toHaveLength(3);
    for (const turn of calls.slice(1)) {
      expect(turn.messages.flatMap((m) => m.tool_calls ?? [])).toEqual([
        signed,
      ]);
    }
  } finally {
    await endpoint.stop(true);
  }
});
