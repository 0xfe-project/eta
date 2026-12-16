import type { ServerWebSocket } from "bun";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";

// Keep in sync with `pages` in `apps/client/src/shared/routes.ts`.
const SPA_ROUTES = new Set([
  "chat",
  "tasks",
  "routines",
  "plugins",
  "market",
  "usage",
  "settings",
  "captain",
  "pending",
  "more",
  "onboard",
]);

const EXPLICIT_PROXY_EXACT = new Set(["/ws", "/up", "/_eta", "/trpc"]);
const EXPLICIT_PROXY_PREFIXES = ["/_eta/", "/trpc/", "/.well-known/", "/ws/"];

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const NO_STORE_TEXT_HEADERS = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store",
} as const;

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 18_790;
const DEFAULT_ROOT = resolve(
  import.meta.dir,
  "../../../../apps/client/dist/Eta",
);
const MAX_WS_PAYLOAD_BYTES = 16 * 1024 * 1024;
const MAX_CLOSE_REASON_BYTES = 123;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

type BunWebSocketConstructor = new (
  url: string | URL,
  options?: Bun.WebSocketOptions,
) => WebSocket;

const BunWebSocket = WebSocket as unknown as BunWebSocketConstructor;

interface CliConfig {
  upstream: URL;
  root: string;
  host: string;
  port: number;
}

interface SocketData {
  targetUrl: string;
  headers: Record<string, string>;
  protocols: string[] | undefined;
  upstream: WebSocket | undefined;
  pending: Array<string | Uint8Array>;
  closed: boolean;
}

function usageText(): string {
  return [
    "Usage: bun preview-proxy.ts --upstream <url> [options]",
    "",
    "Same-origin reverse proxy for live-previewing a local Eta Client web build",
    "(`apps/client/dist/Eta`) against a remote or isolated Eta Host.",
    "",
    "Options:",
    "  --upstream <url>   Target Eta Host origin (http:// or https://);",
    "                     defaults to ETA_PREVIEW_UPSTREAM",
    `  --root <dir>       Built web root (default: ${DEFAULT_ROOT})`,
    `  --port <number>    Local listen port, 0 for ephemeral (default: ${DEFAULT_PORT})`,
    `  --host <hostname>  Local listen host (default: ${DEFAULT_HOST})`,
    "  -h, --help         Show this help message",
    "",
  ].join("\n");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failCli(message: string): never {
  process.stderr.write(`error: ${message}\n\n${usageText()}`);
  process.exit(1);
}

function parseUpstreamUrl(raw: string | undefined): URL {
  const trimmed = raw?.trim();
  if (!trimmed) {
    failCli(
      "missing --upstream <url> (or set ETA_PREVIEW_UPSTREAM environment variable)",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    failCli(`invalid --upstream URL: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    failCli(`--upstream must use http:// or https://, got ${parsed.protocol}`);
  }
  return new URL(parsed.origin);
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (
    trimmed === "" ||
    !Number.isInteger(parsed) ||
    parsed < 0 ||
    parsed > 65_535
  ) {
    failCli(`--port must be an integer from 0 to 65535, got ${raw}`);
  }
  return parsed;
}

function parseCli(argv: string[]): CliConfig {
  let values: {
    upstream?: string;
    root?: string;
    port?: string;
    host?: string;
    help?: boolean;
  };
  try {
    ({ values } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        upstream: { type: "string" },
        root: { type: "string" },
        port: { type: "string" },
        host: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (error) {
    failCli(errorMessage(error));
  }

  if (values.help) {
    process.stdout.write(usageText());
    process.exit(0);
  }

  const upstream = parseUpstreamUrl(
    values.upstream ?? process.env.ETA_PREVIEW_UPSTREAM,
  );
  const root = resolve(values.root?.trim() || DEFAULT_ROOT);
  const host = values.host?.trim() || DEFAULT_HOST;
  const port = parsePort(values.port);

  const indexPath = join(root, "index.html");
  if (!existsSync(indexPath)) {
    process.stderr.write(
      [
        `error: web build entry not found at ${indexPath}`,
        "Hint: `bun run --cwd apps/client package:web` writes its output under `apps/client/dist/Eta` (not `apps/client/dist`).",
        "Run the build first or pass `--root <dir>` pointing at a directory containing `index.html`.",
        "",
      ].join("\n"),
    );
    process.exit(1);
  }

  return { upstream, root, host, port };
}

function isExplicitProxyPath(pathname: string): boolean {
  return (
    EXPLICIT_PROXY_EXACT.has(pathname) ||
    EXPLICIT_PROXY_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

function isSpaRoute(decodedPathname: string): boolean {
  if (decodedPathname === "/") return true;
  const firstSegment = decodedPathname.split("/").filter(Boolean)[0];
  return firstSegment !== undefined && SPA_ROUTES.has(firstSegment);
}

function connectionTokenSet(headers: Headers): Set<string> {
  const tokens = new Set<string>();
  const connection = headers.get("connection");
  if (connection === null) return tokens;
  for (const part of connection.split(",")) {
    const token = part.trim().toLowerCase();
    if (token !== "") tokens.add(token);
  }
  return tokens;
}

function rewriteSetCookie(cookie: string, clientIsHttps: boolean): string {
  const withoutDomain = cookie.replace(/;\s*domain=[^;]*/gi, "");
  if (clientIsHttps) return withoutDomain;
  return withoutDomain
    .replace(/;\s*secure\b/gi, "")
    .replace(/^__Secure-eta_session=/i, "eta_session=");
}

function rewriteLocation(location: string, upstreamOrigin: string): string {
  if (location.startsWith(upstreamOrigin)) {
    const suffix = location.slice(upstreamOrigin.length);
    return suffix === "" || suffix.startsWith("/") || suffix.startsWith("?")
      ? suffix || "/"
      : location;
  }
  return location;
}

async function proxyHttp(
  request: Request,
  incomingUrl: URL,
  upstreamUrl: URL,
): Promise<Response> {
  const targetUrl = new URL(
    `${incomingUrl.pathname}${incomingUrl.search}`,
    upstreamUrl.origin,
  );
  const outgoingHeaders = new Headers();
  const reqConnTokens = connectionTokenSet(request.headers);

  for (const [name, value] of request.headers.entries()) {
    const lower = name.toLowerCase();
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      reqConnTokens.has(lower) ||
      lower === "host" ||
      lower === "accept-encoding" ||
      lower === "x-forwarded-host" ||
      lower === "x-forwarded-proto" ||
      lower === "x-forwarded-for"
    ) {
      continue;
    }
    if (lower === "origin") {
      outgoingHeaders.set("origin", upstreamUrl.origin);
      continue;
    }
    if (lower === "referer") {
      try {
        const parsedRef = new URL(value);
        if (parsedRef.origin === incomingUrl.origin) {
          outgoingHeaders.set(
            "referer",
            new URL(
              `${parsedRef.pathname}${parsedRef.search}${parsedRef.hash}`,
              upstreamUrl.origin,
            ).href,
          );
          continue;
        }
      } catch {
        // Keep malformed Referer untouched.
      }
    }
    outgoingHeaders.append(name, value);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(targetUrl, {
      method: request.method,
      headers: outgoingHeaders,
      body: hasBody ? (request.body ?? undefined) : undefined,
      redirect: "manual",
    });
  } catch (error) {
    process.stderr.write(
      `[preview-proxy] upstream fetch failed (${request.method} ${targetUrl.pathname}): ${errorMessage(error)}\n`,
    );
    return new Response(`upstream unavailable: ${errorMessage(error)}`, {
      status: 502,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  const responseHeaders = new Headers();
  const resConnTokens = connectionTokenSet(upstreamResponse.headers);
  for (const [name, value] of upstreamResponse.headers.entries()) {
    const lower = name.toLowerCase();
    if (
      HOP_BY_HOP_HEADERS.has(lower) ||
      resConnTokens.has(lower) ||
      lower === "content-encoding" ||
      lower === "content-length" ||
      lower === "set-cookie" ||
      lower === "location"
    ) {
      continue;
    }
    responseHeaders.append(name, value);
  }

  const location = upstreamResponse.headers.get("location");
  if (location !== null) {
    responseHeaders.set(
      "location",
      rewriteLocation(location, upstreamUrl.origin),
    );
  }

  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const clientIsHttps =
    incomingUrl.protocol === "https:" || forwardedProto === "https";

  for (const cookie of upstreamResponse.headers.getSetCookie()) {
    responseHeaders.append(
      "set-cookie",
      rewriteSetCookie(cookie, clientIsHttps),
    );
  }

  const nullBodyStatus =
    upstreamResponse.status === 204 ||
    upstreamResponse.status === 205 ||
    upstreamResponse.status === 304;
  const responseBody =
    request.method === "HEAD" || nullBodyStatus ? null : upstreamResponse.body;

  return new Response(responseBody, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers: responseHeaders,
  });
}

async function serveLocalFile(
  path: string,
  method: string,
  contentTypeOverride?: string,
): Promise<Response | undefined> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return undefined;
  } catch {
    return undefined;
  }

  const file = Bun.file(path);
  const contentType =
    contentTypeOverride ?? (file.type || "application/octet-stream");
  const headers: Record<string, string> = {
    "content-type": contentType,
    "cache-control": "no-store",
  };
  if (method === "HEAD") {
    headers["content-length"] = String(file.size);
    return new Response(null, { status: 200, headers });
  }
  return new Response(file, { status: 200, headers });
}

function validCloseCode(code: number | undefined): number | undefined {
  if (code === undefined) return undefined;
  if (
    code === 1000 ||
    code === 1001 ||
    code === 1002 ||
    code === 1003 ||
    (code >= 1007 && code <= 1011) ||
    (code >= 3000 && code <= 4999)
  ) {
    return code;
  }
  return undefined;
}

function truncateCloseReason(reason: string): string {
  const encoded = textEncoder.encode(reason);
  if (encoded.byteLength <= MAX_CLOSE_REASON_BYTES) return reason;
  let end = MAX_CLOSE_REASON_BYTES;
  while (end > 0 && (encoded[end]! & 0b1100_0000) === 0b1000_0000) {
    end -= 1;
  }
  return textDecoder.decode(encoded.subarray(0, end));
}

function closeClientSocket(
  client: ServerWebSocket<SocketData>,
  code?: number,
  reason?: string,
): void {
  try {
    const safeCode = validCloseCode(code);
    if (safeCode === undefined) {
      client.close();
    } else {
      client.close(safeCode, truncateCloseReason(reason ?? ""));
    }
  } catch {
    // Socket already closing or closed.
  }
}

function closeUpstreamSocket(
  upstream: WebSocket,
  code?: number,
  reason?: string,
): void {
  if (
    upstream.readyState !== WebSocket.OPEN &&
    upstream.readyState !== WebSocket.CONNECTING
  ) {
    return;
  }
  try {
    const safeCode = validCloseCode(code);
    if (safeCode === undefined) {
      upstream.close();
    } else {
      upstream.close(safeCode, truncateCloseReason(reason ?? ""));
    }
  } catch {
    // Socket already closing or closed.
  }
}

function buildSocketData(
  request: Request,
  incomingUrl: URL,
  upstreamUrl: URL,
): SocketData {
  const wsBase = upstreamUrl.origin.replace(/^http/, "ws");
  const targetUrl = new URL(
    `${incomingUrl.pathname}${incomingUrl.search}`,
    wsBase,
  ).href;

  const headers: Record<string, string> = {
    origin: upstreamUrl.origin,
  };
  for (const name of ["cookie", "authorization", "x-eta-token", "user-agent"]) {
    const value = request.headers.get(name);
    if (value !== null) headers[name] = value;
  }

  const protocolHeader = request.headers.get("sec-websocket-protocol");
  const protocols = protocolHeader
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  return {
    targetUrl,
    headers,
    protocols: protocols && protocols.length > 0 ? protocols : undefined,
    upstream: undefined,
    pending: [],
    closed: false,
  };
}

async function handleRequest(
  request: Request,
  server: Bun.Server<SocketData>,
  config: CliConfig,
): Promise<Response | undefined> {
  const incomingUrl = new URL(request.url);

  if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
    const data = buildSocketData(request, incomingUrl, config.upstream);
    if (server.upgrade(request, { data })) return undefined;
    return new Response("websocket upgrade failed", {
      status: 400,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return await proxyHttp(request, incomingUrl, config.upstream);
  }

  if (incomingUrl.searchParams.has("token")) {
    return await proxyHttp(request, incomingUrl, config.upstream);
  }

  if (isExplicitProxyPath(incomingUrl.pathname)) {
    return await proxyHttp(request, incomingUrl, config.upstream);
  }

  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(incomingUrl.pathname);
  } catch {
    return new Response("bad request", {
      status: 400,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  const candidate = resolve(
    config.root,
    `.${decodedPathname.replaceAll("\\", "/")}`,
  );
  if (candidate !== config.root && !candidate.startsWith(config.root + sep)) {
    return new Response("forbidden", {
      status: 403,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  if (decodedPathname !== "/") {
    const staticFile = await serveLocalFile(candidate, request.method);
    if (staticFile !== undefined) return staticFile;
  }

  if (decodedPathname.startsWith("/assets/")) {
    return new Response("not found", {
      status: 404,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  if (isSpaRoute(decodedPathname)) {
    const indexResponse = await serveLocalFile(
      join(config.root, "index.html"),
      request.method,
      "text/html; charset=utf-8",
    );
    if (indexResponse !== undefined) return indexResponse;
    return new Response("web build index.html missing", {
      status: 503,
      headers: NO_STORE_TEXT_HEADERS,
    });
  }

  return await proxyHttp(request, incomingUrl, config.upstream);
}

function main(): void {
  const config = parseCli(process.argv.slice(2));

  const server = Bun.serve<SocketData>({
    hostname: config.host,
    port: config.port,
    idleTimeout: 0,
    fetch(request, bunServer) {
      return handleRequest(request, bunServer, config);
    },
    websocket: {
      idleTimeout: 0,
      maxPayloadLength: MAX_WS_PAYLOAD_BYTES,
      open(client) {
        const { data } = client;
        const options: Bun.WebSocketOptions = {
          headers: data.headers,
          ...(data.protocols !== undefined
            ? { protocols: data.protocols }
            : {}),
        };
        let upstream: WebSocket;
        try {
          upstream = new BunWebSocket(data.targetUrl, options);
        } catch (error) {
          process.stderr.write(
            `[preview-proxy] WebSocket connect failed: ${errorMessage(error)}\n`,
          );
          data.closed = true;
          closeClientSocket(client, 1011, "upstream connect failed");
          return;
        }
        upstream.binaryType = "arraybuffer";
        data.upstream = upstream;

        upstream.onopen = () => {
          if (data.closed) {
            closeUpstreamSocket(upstream, 1000, "client closed");
            return;
          }
          while (
            data.pending.length > 0 &&
            upstream.readyState === WebSocket.OPEN
          ) {
            const frame = data.pending.shift();
            if (frame !== undefined) upstream.send(frame);
          }
        };

        upstream.onmessage = (event) => {
          if (data.closed) return;
          if (typeof event.data === "string") {
            client.sendText(event.data);
            return;
          }
          if (event.data instanceof ArrayBuffer) {
            client.sendBinary(new Uint8Array(event.data));
            return;
          }
          if (ArrayBuffer.isView(event.data)) {
            client.sendBinary(
              new Uint8Array(
                event.data.buffer,
                event.data.byteOffset,
                event.data.byteLength,
              ),
            );
          }
        };

        upstream.onerror = () => {
          process.stderr.write(
            `[preview-proxy] WebSocket error on ${data.targetUrl}\n`,
          );
          if (!data.closed) {
            data.closed = true;
            closeClientSocket(client, 1011, "upstream websocket error");
          }
          closeUpstreamSocket(upstream, 1011, "upstream websocket error");
        };

        upstream.onclose = (event) => {
          if (data.closed) return;
          data.closed = true;
          closeClientSocket(client, event.code, event.reason);
        };
      },
      message(client, body) {
        const { data } = client;
        if (data.closed) return;
        const frame: string | Uint8Array =
          typeof body === "string" ? body : new Uint8Array(body);
        const upstream = data.upstream;
        if (upstream && upstream.readyState === WebSocket.OPEN) {
          upstream.send(frame);
        } else {
          data.pending.push(frame);
        }
      },
      close(client, code, reason) {
        const { data } = client;
        if (data.closed) return;
        data.closed = true;
        data.pending.length = 0;
        if (data.upstream) {
          closeUpstreamSocket(data.upstream, code, reason);
        }
      },
    },
  });

  const listenHost = server.hostname ?? config.host;
  const listenPort = server.port ?? config.port;
  process.stdout.write(
    [
      `[preview-proxy] listening on http://${listenHost}:${listenPort}`,
      `[preview-proxy] root      ${config.root}`,
      `[preview-proxy] upstream  ${config.upstream.origin}`,
      "",
    ].join("\n"),
  );

  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    server.stop(true);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main();
