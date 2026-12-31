/**
 * Signed capability streaming for allowlisted videos over HTTP with Range support.
 *
 * Local files are served directly via `new Response(Bun.file(path), { headers })`, letting
 * `Bun.serve` natively handle RFC 9110 `200`/`206`/`416`/`HEAD` and zero-copy slicing.
 * Remote machine files (daemon/SSH) parse `Range` via `range-parser` and stream bounded chunks.
 */
import type { SshTransport } from "@eta/ssh";
import type { AttachmentStore } from "./conversations/attachments";
import type { MachineHub } from "./machines/hub";
import type { MachineStore } from "./machines/store";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { stat } from "node:fs/promises";
import { attachmentVideoType } from "@eta/client-contracts";
import { shellQuote } from "@eta/ssh";
import { parse as parseRange } from "range-parser";
import { transportOn } from "./machines/shell";

const MEDIA_CAPABILITY_TTL_MS = 60 * 60 * 1000;
const REMOTE_RANGE_MAX_BYTES = 2 * 1024 * 1024;
const MEDIA_HMAC_PREFIX = "eta-media-v1:";

const ALLOWED_VIDEO_MIMES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/ogg",
  "video/x-matroska",
]);

const isAllowedVideoMime = (mime: string | undefined): boolean =>
  mime !== undefined && ALLOWED_VIDEO_MIMES.has(mime);

export type MediaTarget =
  | { kind: "attachment"; id: string }
  | { kind: "file"; machineId: string; path: string; mime: string };

const mediaSignatureOf = (key: Buffer, payloadB64: string): string =>
  createHmac("sha256", key)
    .update(`${MEDIA_HMAC_PREFIX}${payloadB64}`)
    .digest("base64url");

/** Mint a domain-separated signed capability for `target`, valid until `expiresAt`. */
export function signMediaCapability(
  key: Buffer,
  target: MediaTarget,
  expiresAt: number,
): string {
  const payloadB64 = Buffer.from(
    JSON.stringify({ target, exp: expiresAt }),
    "utf8",
  ).toString("base64url");
  return `${payloadB64}.${mediaSignatureOf(key, payloadB64)}`;
}

/** Verify a signed media capability; forged, expired, disallowed-MIME, or wrong-domain tokens return `undefined`. */
export function verifyMediaCapability(
  key: Buffer,
  capability: string,
  now: number,
): { target: MediaTarget; expiresAt: number } | undefined {
  const parts = capability.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
  const [payloadB64, signature] = parts as [string, string];
  const expected = Buffer.from(mediaSignatureOf(key, payloadB64));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return undefined;

  let parsed: { target?: MediaTarget; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  const { target, exp } = parsed ?? {};
  if (
    typeof exp !== "number" ||
    !Number.isFinite(exp) ||
    exp < now ||
    !target
  ) {
    return undefined;
  }
  if (target.kind === "attachment" && target.id) {
    return { target: { kind: "attachment", id: target.id }, expiresAt: exp };
  }
  if (
    target.kind === "file" &&
    target.machineId &&
    target.path &&
    isAllowedVideoMime(target.mime)
  ) {
    return {
      target: {
        kind: "file",
        machineId: target.machineId,
        path: target.path,
        mime: target.mime,
      },
      expiresAt: exp,
    };
  }
  return undefined;
}

const notFound = (): Response =>
  new Response("not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });

/** Serve a local regular file via `Bun.file`; `Bun.serve` handles Range (`200`/`206`/`416`) and `HEAD` natively. */
export async function serveLocalFile(
  request: Request,
  filePath: string,
  headers: Record<string, string>,
): Promise<Response | undefined> {
  const info = await stat(filePath).catch(() => undefined);
  if (info === undefined || !info.isFile()) return undefined;
  return new Response(Bun.file(filePath), {
    headers:
      request.headers.get("range") === null
        ? { ...headers, "accept-ranges": "bytes" }
        : headers,
  });
}

async function statRemoteFile(
  transport: SshTransport,
  filePath: string,
): Promise<number | undefined> {
  const script = [
    `p=${shellQuote(filePath)}`,
    '[ -f "$p" ] && [ -r "$p" ] || exit 2',
    'size=$(stat -c \'%s\' "$p" 2>/dev/null || stat -f \'%z\' "$p" 2>/dev/null || wc -c < "$p") || exit 5',
    "printf '%s\\n' \"$(printf '%s' \"$size\" | tr -d '[:space:]')\"",
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: 15_000 });
  if (result.code !== 0) return undefined;
  const size = Number.parseInt(result.stdout.trim(), 10);
  return Number.isFinite(size) && size >= 0 ? size : undefined;
}

async function readRemoteChunk(
  transport: SshTransport,
  filePath: string,
  start: number,
  length: number,
): Promise<Buffer> {
  if (length <= 0) return Buffer.alloc(0);
  const quoted = shellQuote(filePath);
  const slice =
    start === 0
      ? `head -c ${length} ${quoted}`
      : `tail -c +${start + 1} ${quoted} | head -c ${length}`;
  const result = await transport.run(`${slice} | base64 | tr -d '\\r\\n'`, {
    timeoutMs: 60_000,
  });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim() ||
        `could not read remote media (exit ${result.code})`,
    );
  }
  return Buffer.from(result.stdout.trim(), "base64");
}

async function serveRemoteFileWithRange(
  request: Request,
  transport: SshTransport,
  filePath: string,
  headers: Record<string, string>,
  maxChunkBytes: number,
): Promise<Response | undefined> {
  const size = await statRemoteFile(transport, filePath);
  if (size === undefined) return undefined;

  const rangeHeader = request.headers.get("range");
  if (rangeHeader !== null) {
    const parsed = parseRange(size, rangeHeader);
    if (parsed.code === -1) {
      return new Response("range not satisfiable", {
        status: 416,
        headers: {
          ...headers,
          "accept-ranges": "bytes",
          "content-range": `bytes */${size}`,
          "cache-control": "no-store",
        },
      });
    }
    if (
      parsed.code === 0 &&
      parsed.type === "bytes" &&
      parsed.ranges.length === 1
    ) {
      const start = parsed.ranges[0]!.start;
      const end = Math.min(parsed.ranges[0]!.end, start + maxChunkBytes - 1);
      const length = end - start + 1;
      const body =
        request.method === "HEAD"
          ? null
          : await readRemoteChunk(transport, filePath, start, length);
      return new Response(body, {
        status: 206,
        headers: {
          ...headers,
          "accept-ranges": "bytes",
          "content-range": `bytes ${start}-${end}/${size}`,
          "content-length": String(length),
        },
      });
    }
  }

  const fullHeaders = {
    ...headers,
    "accept-ranges": "bytes",
    "content-length": String(size),
  };
  if (request.method === "HEAD")
    return new Response(null, { status: 200, headers: fullHeaders });
  if (size === 0)
    return new Response(new Uint8Array(0), {
      status: 200,
      headers: fullHeaders,
    });

  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= size) {
        controller.close();
        return;
      }
      const chunk = await readRemoteChunk(
        transport,
        filePath,
        offset,
        Math.min(maxChunkBytes, size - offset),
      );
      offset += chunk.byteLength;
      if (chunk.byteLength === 0) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
      if (offset >= size) controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: fullHeaders });
}

export interface MediaServiceOptions {
  key: Buffer;
  attachments: AttachmentStore;
  machines: MachineStore;
  hub: MachineHub;
  now?: () => number;
  maxRemoteChunkBytes?: number;
}

export class MediaService {
  readonly #key: Buffer;
  readonly #attachments: AttachmentStore;
  readonly #machines: MachineStore;
  readonly #hub: MachineHub;
  readonly #now: () => number;
  readonly #maxRemoteChunkBytes: number;

  constructor(options: MediaServiceOptions) {
    this.#key = options.key;
    this.#attachments = options.attachments;
    this.#machines = options.machines;
    this.#hub = options.hub;
    this.#now = options.now ?? Date.now;
    this.#maxRemoteChunkBytes =
      options.maxRemoteChunkBytes ?? REMOTE_RANGE_MAX_BYTES;
  }

  signAttachment(id: string): { url: string; expiresAt: number } {
    const expiresAt = this.#now() + MEDIA_CAPABILITY_TTL_MS;
    return {
      url: `/media/${signMediaCapability(this.#key, { kind: "attachment", id }, expiresAt)}`,
      expiresAt,
    };
  }

  signFile(input: { machineId: string; path: string; mime: string }): {
    url: string;
    expiresAt: number;
  } {
    if (!isAllowedVideoMime(input.mime))
      throw new Error(`unsupported media type: ${input.mime}`);
    const expiresAt = this.#now() + MEDIA_CAPABILITY_TTL_MS;
    return {
      url: `/media/${signMediaCapability(this.#key, { kind: "file", ...input }, expiresAt)}`,
      expiresAt,
    };
  }

  verify(
    capability: string,
  ): { target: MediaTarget; expiresAt: number } | undefined {
    return verifyMediaCapability(this.#key, capability, this.#now());
  }

  async route(request: Request): Promise<Response | undefined> {
    const parts = new URL(request.url).pathname.split("/");
    if (parts[1] !== "media") return undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("method not allowed", {
        status: 405,
        headers: { allow: "GET, HEAD" },
      });
    }
    if (parts.length !== 3 || !parts[2]) return notFound();
    const verified = this.verify(parts[2]);
    if (verified === undefined) return notFound();

    const { target } = verified;
    const baseHeaders = {
      "content-security-policy": "sandbox",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "cache-control": "private, max-age=3600",
    };

    if (target.kind === "attachment") {
      const record = this.#attachments.get(target.id);
      const mime =
        record === undefined
          ? undefined
          : attachmentVideoType(record.name, record.contentType);
      if (record === undefined || !isAllowedVideoMime(mime)) return notFound();
      return (
        (await serveLocalFile(request, this.#attachments.pathOf(record), {
          ...baseHeaders,
          "content-type": mime!,
        })) ?? notFound()
      );
    }

    const machine = this.#machines.get(target.machineId);
    if (machine === undefined) return notFound();
    const headers = { ...baseHeaders, "content-type": target.mime };
    if (machine.kind === "primary") {
      return (
        (await serveLocalFile(request, target.path, headers)) ?? notFound()
      );
    }
    let transport: SshTransport;
    try {
      transport = transportOn(machine, this.#hub);
    } catch {
      return new Response("machine unavailable", {
        status: 503,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        },
      });
    }
    return (
      (await serveRemoteFileWithRange(
        request,
        transport,
        target.path,
        headers,
        this.#maxRemoteChunkBytes,
      )) ?? notFound()
    );
  }
}
