import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";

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
  const server = createHttpServer((req, res) => {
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

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeWsFrame(opcode: number, payload: Uint8Array): Uint8Array {
  const len = payload.length;
  let header: Uint8Array;
  if (len < 126) {
    header = new Uint8Array([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = new Uint8Array([
      0x80 | opcode,
      126,
      (len >> 8) & 0xff,
      len & 0xff,
    ]);
  } else {
    header = new Uint8Array([
      0x80 | opcode,
      127,
      0,
      0,
      0,
      0,
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
    ]);
  }
  const frame = new Uint8Array(header.length + len);
  frame.set(header, 0);
  frame.set(payload, header.length);
  return frame;
}

/** Starts a minimal local WebSocket server that sends `helloPayload` on open and emits incoming text messages. */
export async function startWsHelloServer(
  helloPayload: string,
  onMessage: (text: string) => void,
): Promise<{ port: number; stop: () => Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createNetServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    let upgraded = false;
    let pending = Buffer.alloc(0);

    const drainFrames = () => {
      while (pending.length >= 2) {
        const b0 = pending[0]!;
        const b1 = pending[1]!;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (pending.length < 4) return;
          payloadLen = (pending[2]! << 8) | pending[3]!;
          offset = 4;
        } else if (payloadLen === 127) {
          if (pending.length < 10) return;
          payloadLen =
            ((pending[6]! << 24) >>> 0) +
            (pending[7]! << 16) +
            (pending[8]! << 8) +
            pending[9]!;
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (pending.length < offset + maskLen + payloadLen) return;
        const payload = new Uint8Array(payloadLen);
        if (masked) {
          const maskOffset = offset;
          const dataOffset = offset + 4;
          for (let i = 0; i < payloadLen; i += 1) {
            payload[i] =
              pending[dataOffset + i]! ^ pending[maskOffset + (i % 4)]!;
          }
        } else {
          payload.set(pending.subarray(offset, offset + payloadLen));
        }
        pending = pending.subarray(offset + maskLen + payloadLen);
        if (opcode === 0x08) {
          socket.write(encodeWsFrame(0x08, new Uint8Array(0)));
          socket.end();
          return;
        }
        if (opcode === 0x09) {
          socket.write(encodeWsFrame(0x0a, payload));
          continue;
        }
        if (opcode === 0x01 || opcode === 0x02) {
          onMessage(Buffer.from(payload).toString("utf8"));
        }
      }
    };

    socket.on("data", (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      if (upgraded) {
        drainFrames();
        return;
      }
      const text = pending.toString("utf8");
      const headerEnd = text.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;
      const rawHead = text.slice(0, headerEnd);
      const byteHeadEnd = Buffer.byteLength(rawHead + "\r\n\r\n", "utf8");
      pending = pending.subarray(byteHeadEnd);
      const lines = rawHead.split("\r\n");
      const headers = new Map<string, string>();
      for (const line of lines.slice(1)) {
        const colon = line.indexOf(":");
        if (colon === -1) continue;
        headers.set(
          line.slice(0, colon).trim().toLowerCase(),
          line.slice(colon + 1).trim(),
        );
      }
      const key = headers.get("sec-websocket-key");
      if (key === undefined) {
        socket.end(
          "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
        );
        return;
      }
      const accept = createHash("sha1")
        .update(`${key}${WS_GUID}`)
        .digest("base64");
      upgraded = true;
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "",
          "",
        ].join("\r\n"),
      );
      socket.write(encodeWsFrame(0x01, Buffer.from(helloPayload, "utf8")));
      drainFrames();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
