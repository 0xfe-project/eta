/**
 * The proxy a model request and a release download actually reach.
 *
 * The platform parsers have their own tests. Here the values they produce are handed to the real
 * network setup and the real Bun fetch clients, with a local proxy standing in for the internet:
 * both macOS's scutil shape and GNOME's gsettings shape must carry a model call, an update asset
 * download, and an HTTPS tunnel request through it.
 */
import type { SystemProxy } from "@eta/server";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { Releases } from "@eta/releases";
import { buildModels, initializeNetwork, readSystemProxy } from "@eta/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "./support/host";

const ENV_KEYS = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
] as const;

const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  saved.clear();
});

interface Probe {
  method: string | undefined;
  url: string;
}

async function localProxy(seen: Probe[]): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const chunk = (delta: unknown, finishReason: string | null = null) =>
    `data: ${JSON.stringify({
      choices: [{ delta, finish_reason: finishReason, index: 0 }],
      id: "chatcmpl-proxy",
      model: "m1",
      object: "chat.completion.chunk",
    })}\n\n`;
  const server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url ?? "" });
    request.resume();
    const url = request.url ?? "";
    if (url.endsWith("/v1/chat/completions")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `${chunk({ content: "hello", role: "assistant" })}${chunk({}, "stop")}data: [DONE]\n\n`,
      );
      return;
    }
    response.writeHead(200, { "content-type": "application/octet-stream" });
    response.end("release bytes");
  });
  server.on("connect", (request, socket) => {
    seen.push({ method: "CONNECT", url: request.url ?? "" });
    socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("the proxy did not get a TCP port");
  return {
    port: address.port,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) =>
          error === undefined ? resolve() : reject(error),
        ),
      ),
  };
}

function systemProxyFor(
  platform: "darwin" | "linux",
  port: number,
): () => Promise<SystemProxy> {
  if (platform === "darwin") {
    const text = `HTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : ${String(port)}\nHTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : ${String(port)}\nExceptionsList : <array> {\n0 : *.internal\n}`;
    return () => readSystemProxy("darwin", async () => text);
  }
  return () =>
    readSystemProxy("linux", async (_file, args) => {
      const query = args.join(" ");
      if (query === "get org.gnome.system.proxy mode") return "'manual'\n";
      if (query === "get org.gnome.system.proxy.http host")
        return "'127.0.0.1'\n";
      if (query === "get org.gnome.system.proxy.http port")
        return `${String(port)}\n`;
      if (query === "get org.gnome.system.proxy.https host")
        return "'127.0.0.1'\n";
      if (query === "get org.gnome.system.proxy.https port")
        return `${String(port)}\n`;
      if (query === "get org.gnome.system.proxy ignore-hosts")
        return "['*.internal']\n";
      throw new Error(`unexpected gsettings query: ${query}`);
    });
}

describe.each(["darwin", "linux"] as const)(
  "%s system proxy carries host traffic",
  (platform) => {
    it("sends model requests, update downloads, and HTTPS tunnels through the proxy", async () => {
      const seen: Probe[] = [];
      const proxy = await localProxy(seen);
      try {
        const status = await initializeNetwork(
          { mode: "system" },
          process.env,
          systemProxyFor(platform, proxy.port),
        );
        expect(status).toEqual({ source: "system" });

        const { models, failed } = await buildModels([
          {
            apiKey: "sk-test",
            baseUrl: "http://provider.test/v1",
            id: "local",
            kind: "openai-compatible",
            models: [{ contextWindow: 32_000, id: "m1" }],
          },
        ]);
        expect(failed).toEqual([]);
        const result = await models!.completeSimple(
          models!.getModel("local", "m1")!,
          { messages: [{ content: "hello", role: "user", timestamp: 0 }] },
        );
        expect(result.stopReason).toBe("stop");
        expect(result.errorMessage).toBeUndefined();

        const dir = await tempDir("eta-proxy-download-");
        const target = join(dir, "eta-host");
        const releases = new Releases({
          token: () => Promise.resolve({}),
          upstream: "http://releases.test/repo",
        });
        const digest = await releases.download(
          { name: "eta-host", url: "http://releases.test/asset" },
          target,
        );
        expect(await readFile(target, "utf8")).toBe("release bytes");
        expect(digest).toMatch(/^[a-f0-9]{64}$/);

        await fetch("https://secure.test/private").catch(() => undefined);

        expect(seen).toContainEqual({
          method: "POST",
          url: "http://provider.test/v1/chat/completions",
        });
        expect(seen).toContainEqual({
          method: "GET",
          url: "http://releases.test/asset",
        });
        expect(seen).toContainEqual({
          method: "CONNECT",
          url: "secure.test:443",
        });
      } finally {
        await proxy.close();
      }
    });
  },
);
