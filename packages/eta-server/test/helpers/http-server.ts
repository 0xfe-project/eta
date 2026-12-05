import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { Buffer } from "node:buffer";
import { createServer } from "node:http";

export interface TestHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: {
    get(name: string): string | null;
  };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export interface TestHttpEndpoint {
  readonly port: number;
  stop(closeActive?: boolean): Promise<void>;
}

export async function startHttpEndpoint(
  handler: (request: TestHttpRequest) => Response | Promise<Response>,
): Promise<TestHttpEndpoint> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: string | Uint8Array) => {
      chunks.push(
        typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk),
      );
    });
    req.once("end", () => {
      void (async () => {
        const rawBody = Buffer.concat(chunks);
        const headersObj: IncomingHttpHeaders = req.headers;
        const address = server.address() as AddressInfo;
        const wrappedRequest: TestHttpRequest = {
          method: req.method ?? "GET",
          url: `http://127.0.0.1:${address.port}${req.url ?? "/"}`,
          headers: {
            get(name: string): string | null {
              const val = headersObj[name.toLowerCase()];
              if (Array.isArray(val)) return val.join(", ");
              return val ?? null;
            },
          },
          text: async () => rawBody.toString("utf8"),
          json: async () => JSON.parse(rawBody.toString("utf8")) as unknown,
        };
        const response = await handler(wrappedRequest);
        const outHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        res.writeHead(response.status, outHeaders);
        const body = new Uint8Array(await response.arrayBuffer());
        res.end(body);
      })().catch((error) => {
        if (!res.headersSent) res.writeHead(500);
        res.end(error instanceof Error ? error.message : String(error));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
