import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";

export interface TestServer {
  readonly port: number;
  readonly url: URL;
  stop(closeActive?: boolean): Promise<void>;
}

/** Starts a local HTTP server bridging `node:http` to a Web `fetch` handler. */
export async function startTestServer(
  fetchHandler: (request: Request) => Response | Promise<Response>,
  options: { port?: number; hostname?: string } = {},
): Promise<TestServer> {
  const hostname = options.hostname ?? "127.0.0.1";
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.once("end", () => {
      const controller = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      void (async () => {
        const rawBody = Buffer.concat(chunks);
        const method = req.method ?? "GET";
        const address = server.address() as AddressInfo;
        const hostHeader = req.headers.host ?? `${hostname}:${address.port}`;
        const url = `http://${hostHeader}${req.url ?? "/"}`;
        const headers = new Headers();
        for (const [key, val] of Object.entries(
          req.headers as IncomingHttpHeaders,
        )) {
          if (val === undefined) continue;
          if (Array.isArray(val)) {
            for (const item of val) headers.append(key, item);
          } else {
            headers.set(key, val);
          }
        }
        const canHaveBody = method !== "GET" && method !== "HEAD";
        const request = new Request(url, {
          method,
          headers,
          signal: controller.signal,
          ...(canHaveBody && rawBody.byteLength > 0 ? { body: rawBody } : {}),
        });
        const response = await fetchHandler(request);
        if (controller.signal.aborted) return;
        const outHeaders: Record<string, string | string[]> = {};
        response.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        const cookies = response.headers.getSetCookie?.() ?? [];
        if (cookies.length > 0) outHeaders["set-cookie"] = cookies;
        res.writeHead(response.status, outHeaders);
        const body = Buffer.from(await response.arrayBuffer());
        res.end(body);
      })().catch((error) => {
        if (res.writableEnded) return;
        if (!res.headersSent) res.writeHead(500);
        res.end(error instanceof Error ? error.message : String(error));
      });
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(options.port ?? 0, hostname, resolve),
  );
  const { port } = server.address() as AddressInfo;
  return {
    port,
    url: new URL(`http://${hostname}:${port}`),
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
