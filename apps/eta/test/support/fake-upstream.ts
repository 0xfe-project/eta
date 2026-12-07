/**
 * A fake Codex backend for the LLM gateway.
 *
 * What it answers depends on the prompt the request carries: `fail-500` and `fail-429` fail,
 * `slow` streams until the client goes away (and counts that), anything else streams a short
 * answer of four deltas with usage. CPA reaches it as a Codex API key whose base URL is this
 * server, so the whole path (CPA's routing, its Responses translation, the stream back out) is
 * the real one.
 */
import type { AddressInfo } from "node:net";
import type { CpaConfig } from "@cpajs/cpa-lite/client";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";

export const MODEL = "gpt-test";

export interface FakeUpstream {
  readonly url: string;
  requests: number;
  /** The body of every request, as CPA sent it. */
  bodies: string[];
  userAgents: (string | null)[];
  /** Streams whose client went away before the end. */
  cancelled: number;
  stop: () => Promise<void>;
}

const encoder = new TextEncoder();

function event(name: string, data: unknown): Uint8Array {
  return encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function fakeUpstream(): Promise<FakeUpstream> {
  const state = {
    requests: 0,
    cancelled: 0,
    bodies: [] as string[],
    userAgents: [] as (string | null)[],
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.once("end", () => {
      state.requests += 1;
      const ua = req.headers["user-agent"];
      state.userAgents.push(typeof ua === "string" ? ua : null);
      const prompt = Buffer.concat(chunks).toString("utf8");
      state.bodies.push(prompt);
      if (prompt.includes("fail-500")) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "boom" } }));
        return;
      }
      if (prompt.includes("fail-429")) {
        res.writeHead(429, {
          "content-type": "application/json",
          "retry-after": "1",
        });
        res.end(
          JSON.stringify({
            error: { type: "usage_limit_reached", message: "slow down" },
          }),
        );
        return;
      }
      const slow = prompt.includes("slow");
      const words = ["Hello", " from", " the", " fake"];
      const text = words.join("");
      const response = {
        id: "resp_1",
        object: "response",
        created_at: 1,
        status: "in_progress",
        model: MODEL,
        output: [] as unknown[],
      };
      const delta = (value: string) =>
        event("response.output_text.delta", {
          type: "response.output_text.delta",
          item_id: "msg_1",
          output_index: 0,
          content_index: 0,
          delta: value,
        });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.flushHeaders();
      res.write(
        Buffer.from(
          event("response.created", { type: "response.created", response }),
        ),
      );
      res.write(
        Buffer.from(
          event("response.output_item.added", {
            type: "response.output_item.added",
            output_index: 0,
            item: {
              type: "message",
              id: "msg_1",
              role: "assistant",
              status: "in_progress",
              content: [],
            },
          }),
        ),
      );
      res.write(
        Buffer.from(
          event("response.content_part.added", {
            type: "response.content_part.added",
            item_id: "msg_1",
            output_index: 0,
            content_index: 0,
            part: { type: "output_text", text: "" },
          }),
        ),
      );
      let timer: ReturnType<typeof setInterval> | undefined;
      let finished = false;
      res.once("close", () => {
        if (timer !== undefined) clearInterval(timer);
        if (!finished) state.cancelled += 1;
      });
      if (slow) {
        let i = 0;
        timer = setInterval(() => {
          if (!res.writableEnded) res.write(Buffer.from(delta(` ${i++}`)));
        }, 20);
        return;
      }
      for (const word of words) res.write(Buffer.from(delta(word)));
      const done = {
        type: "message",
        id: "msg_1",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      };
      res.write(
        Buffer.from(
          event("response.output_text.done", {
            type: "response.output_text.done",
            item_id: "msg_1",
            output_index: 0,
            content_index: 0,
            text,
          }),
        ),
      );
      res.write(
        Buffer.from(
          event("response.output_item.done", {
            type: "response.output_item.done",
            output_index: 0,
            item: done,
          }),
        ),
      );
      res.write(
        Buffer.from(
          event("response.completed", {
            type: "response.completed",
            response: {
              ...response,
              status: "completed",
              output: [done],
              usage: { input_tokens: 5, output_tokens: 4, total_tokens: 9 },
            },
          }),
        ),
      );
      finished = true;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    get requests() {
      return state.requests;
    },
    get cancelled() {
      return state.cancelled;
    },
    bodies: state.bodies,
    userAgents: state.userAgents,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** CPA's config for the fake: a Codex API key serving `MODEL`. */
export function cpaExtraFor(upstream: FakeUpstream): CpaConfig {
  return {
    "api-keys": {
      codex: [
        {
          "base-url": upstream.url,
          keys: [{ "api-key": "test-key" }],
          models: [{ name: MODEL, alias: MODEL }],
        },
      ],
    },
  };
}
