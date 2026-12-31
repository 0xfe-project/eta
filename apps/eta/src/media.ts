/**
 * Signed capability streaming for allowlisted videos over HTTP with RFC 9110 Range support.
 *
 * A `<video>` element (and native players) cannot attach the host's Bearer token to media
 * requests, and sandboxed contexts carry no cookies. Like artifact previews, `/media/<capability>`
 * carries its own HMAC-SHA256 capability signed with the host's `.preview-key`, using a distinct
 * domain prefix (`eta-media-v1:`) so an artifact preview capability can never verify as a media
 * capability and vice versa.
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
import { transportOn } from "./machines/shell";

/** How long a signed media URL stays valid (1 hour, matching artifact previews). */
const MEDIA_CAPABILITY_TTL_MS = 60 * 60 * 1000;

/** Maximum bytes served in a single 206 Partial Content chunk for remote machine files. */
const REMOTE_RANGE_MAX_BYTES = 2 * 1024 * 1024;

/** Domain-separation prefix for HMAC-SHA256 signatures using `.preview-key`. */
const MEDIA_HMAC_PREFIX = "eta-media-v1:";

/** Strictly allowlisted video MIME types that `/media/<capability>` will ever serve. */
const ALLOWED_VIDEO_MIMES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/ogg",
  "video/x-matroska",
]);

function isAllowedVideoMime(mime: string | undefined): boolean {
  return mime !== undefined && ALLOWED_VIDEO_MIMES.has(mime);
}

export type MediaTarget =
  | { kind: "attachment"; id: string }
  | { kind: "file"; machineId: string; path: string; mime: string };

interface MediaCapabilityPayload {
  target: MediaTarget;
  exp: number;
}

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
    JSON.stringify({ target, exp: expiresAt } satisfies MediaCapabilityPayload),
    "utf8",
  ).toString("base64url");
  return `${payloadB64}.${mediaSignatureOf(key, payloadB64)}`;
}

/** Verify a signed media capability; forged, altered, expired, or wrong-domain tokens all return `undefined`. */
export function verifyMediaCapability(
  key: Buffer,
  capability: string,
  now: number,
): { target: MediaTarget; expiresAt: number } | undefined {
  const parts = capability.split(".");
  if (parts.length !== 2) return undefined;
  const [payloadB64, signature] = parts as [string, string];
  if (payloadB64 === "" || signature === "") return undefined;

  const expected = Buffer.from(mediaSignatureOf(key, payloadB64));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { target, exp } = parsed as Partial<MediaCapabilityPayload>;
  if (
    typeof exp !== "number" ||
    !Number.isFinite(exp) ||
    exp < now ||
    typeof target !== "object" ||
    target === null
  ) {
    return undefined;
  }
  if (target.kind === "attachment") {
    if (typeof target.id !== "string" || target.id === "") return undefined;
    return { target: { kind: "attachment", id: target.id }, expiresAt: exp };
  }
  if (target.kind === "file") {
    if (
      typeof target.machineId !== "string" ||
      target.machineId === "" ||
      typeof target.path !== "string" ||
      target.path === "" ||
      typeof target.mime !== "string" ||
      !isAllowedVideoMime(target.mime)
    ) {
      return undefined;
    }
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

export type ParsedByteRange =
  | { kind: "none" }
  | { kind: "unsatisfiable" }
  | { kind: "range"; start: number; end: number };

/**
 * Parse a single RFC 9110 `Range: bytes=...` header against a representation of `size` bytes.
 * Unknown units or multi-range headers return `{ kind: "none" }` so the caller serves `200 OK`.
 */
export function parseByteRange(
  header: string | null,
  size: number,
): ParsedByteRange {
  if (header === null) return { kind: "none" };
  const trimmed = header.trim();
  if (trimmed === "" || !/^bytes=/i.test(trimmed)) return { kind: "none" };
  const spec = trimmed.slice(6).trim();
  if (spec.includes(",")) return { kind: "none" };
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (match === null) return { kind: "unsatisfiable" };
  const rawStart = match[1] ?? "";
  const rawEnd = match[2] ?? "";
  if (rawStart === "" && rawEnd === "") return { kind: "unsatisfiable" };
  if (size <= 0) return { kind: "unsatisfiable" };

  if (rawStart === "") {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isSafeInteger(suffix) || suffix <= 0)
      return { kind: "unsatisfiable" };
    return { kind: "range", start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size)
    return { kind: "unsatisfiable" };

  if (rawEnd === "") return { kind: "range", start, end: size - 1 };

  const end = Number.parseInt(rawEnd, 10);
  if (!Number.isSafeInteger(end) || end < start)
    return { kind: "unsatisfiable" };
  return { kind: "range", start, end: Math.min(end, size - 1) };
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

/**
 * Stream a local regular file using zero-copy `Bun.file` / `Bun.file().slice()` with RFC 9110
 * Range support (`200`, `206`, `416`, `HEAD`). Returns `undefined` if the file does not exist or
 * is not a regular file.
 */
export async function serveLocalFileWithRange(
  request: Request,
  filePath: string,
  headers: Record<string, string>,
): Promise<Response | undefined> {
  const info = await stat(filePath).catch(() => undefined);
  if (info === undefined || !info.isFile()) return undefined;
  const size = info.size;
  const parsed = parseByteRange(request.headers.get("range"), size);
  if (parsed.kind === "unsatisfiable") {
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
  if (parsed.kind === "range") {
    const length = parsed.end - parsed.start + 1;
    const body =
      request.method === "HEAD"
        ? null
        : Bun.file(filePath).slice(parsed.start, parsed.end + 1);
    return new Response(body, {
      status: 206,
      headers: {
        ...headers,
        "accept-ranges": "bytes",
        "content-range": `bytes ${parsed.start}-${parsed.end}/${size}`,
        "content-length": String(length),
      },
    });
  }
  const body = request.method === "HEAD" ? null : Bun.file(filePath);
  return new Response(body, {
    status: 200,
    headers: {
      ...headers,
      "accept-ranges": "bytes",
      "content-length": String(size),
    },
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

/**
 * Stream a file from a remote machine (daemon/SSH) with bounded Range chunks (default 2 MiB max
 * per 206 response) so large videos are never buffered whole in memory.
 */
async function serveRemoteFileWithRange(
  request: Request,
  transport: SshTransport,
  filePath: string,
  headers: Record<string, string>,
  maxChunkBytes: number,
): Promise<Response | undefined> {
  const size = await statRemoteFile(transport, filePath);
  if (size === undefined) return undefined;
  const parsed = parseByteRange(request.headers.get("range"), size);
  if (parsed.kind === "unsatisfiable") {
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
  if (parsed.kind === "range") {
    const end = Math.min(parsed.end, parsed.start + maxChunkBytes - 1);
    const length = end - parsed.start + 1;
    const body =
      request.method === "HEAD"
        ? null
        : await readRemoteChunk(transport, filePath, parsed.start, length);
    return new Response(body, {
      status: 206,
      headers: {
        ...headers,
        "accept-ranges": "bytes",
        "content-range": `bytes ${parsed.start}-${end}/${size}`,
        "content-length": String(length),
      },
    });
  }
  if (request.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: {
        ...headers,
        "accept-ranges": "bytes",
        "content-length": String(size),
      },
    });
  }
  if (size === 0) {
    return new Response(new Uint8Array(0), {
      status: 200,
      headers: {
        ...headers,
        "accept-ranges": "bytes",
        "content-length": "0",
      },
    });
  }
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= size) {
        controller.close();
        return;
      }
      const length = Math.min(maxChunkBytes, size - offset);
      const chunk = await readRemoteChunk(transport, filePath, offset, length);
      offset += chunk.byteLength;
      if (chunk.byteLength === 0) {
        controller.close();
        return;
      }
      controller.enqueue(chunk);
      if (offset >= size) controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      ...headers,
      "accept-ranges": "bytes",
      "content-length": String(size),
    },
  });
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
    const capability = signMediaCapability(
      this.#key,
      { kind: "attachment", id },
      expiresAt,
    );
    return { url: `/media/${capability}`, expiresAt };
  }

  signFile(input: { machineId: string; path: string; mime: string }): {
    url: string;
    expiresAt: number;
  } {
    if (!isAllowedVideoMime(input.mime)) {
      throw new Error(`unsupported media type: ${input.mime}`);
    }
    const expiresAt = this.#now() + MEDIA_CAPABILITY_TTL_MS;
    const capability = signMediaCapability(
      this.#key,
      {
        kind: "file",
        machineId: input.machineId,
        path: input.path,
        mime: input.mime,
      },
      expiresAt,
    );
    return { url: `/media/${capability}`, expiresAt };
  }

  verify(
    capability: string,
  ): { target: MediaTarget; expiresAt: number } | undefined {
    return verifyMediaCapability(this.#key, capability, this.#now());
  }

  async route(request: Request): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    const parts = pathname.split("/");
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
        (await serveLocalFileWithRange(
          request,
          this.#attachments.pathOf(record),
          {
            ...baseHeaders,
            "content-type": mime!,
          },
        )) ?? notFound()
      );
    }

    if (!isAllowedVideoMime(target.mime)) return notFound();
    const machine = this.#machines.get(target.machineId);
    if (machine === undefined) return notFound();
    const headers = { ...baseHeaders, "content-type": target.mime };
    if (machine.kind === "primary") {
      return (
        (await serveLocalFileWithRange(request, target.path, headers)) ??
        notFound()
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
