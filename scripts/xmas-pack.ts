/**
 * Bundle & pack ESM entrypoints and assets into standalone executables using
 * Xmas.JS (libc build)'s native `XMASPKG\0` self-extracting binary layout:
 *
 *   [prebuilt xmas binary][gzipped POSIX/PAX tar payload][payload_len: u64 LE][b"XMASPKG\0"]
 *
 * On launch, `xmas` verifies the 16-byte trailer, extracts the tar.gz archive to
 * `~/.xmas/apps/<sha256(payload)[:16]>/` (caching once `main.js` exists), changes into
 * that directory, and runs `main.js`.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync, inflateRawSync } from "node:zlib";

const rawXmasVersion = readFileSync(
  resolve(import.meta.dirname, "../.xmas-version"),
  "utf8",
).trim();
export const XMAS_VERSION = rawXmasVersion.startsWith("v")
  ? rawXmasVersion
  : `v${rawXmasVersion}`;
const XMAS_VARIANT = "libc";
export const XMAS_CACHE_KEY = `${XMAS_VERSION}-${XMAS_VARIANT}`;
const XMAS_RELEASE_BASE = `https://github.com/0xfe-project/Xmas.JS/releases/download/${XMAS_VERSION}`;
const XMASPKG_MAGIC = Buffer.from("XMASPKG\0", "ascii");
const TAR_BLOCK = 512;

const SHIM_NS = "xmas-compat";
const CJS_SHIM_NS = "xmas-cjs-compat";
const REAL_PREFIX = "xmas-real:";

const DEFAULT_EXTERNALS = ["xmas:*", "bun:ffi", "node-pty"] as const;

const XMAS_NODE_BUILTINS = new Set([
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "console",
  "crypto",
  "diagnostics_channel",
  "dns",
  "dns/promises",
  "events",
  "fs",
  "fs/promises",
  "http",
  "https",
  "module",
  "net",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "perf_hooks",
  "process",
  "querystring",
  "readline",
  "readline/promises",
  "stream",
  "stream/promises",
  "stream/web",
  "string_decoder",
  "timers",
  "timers/promises",
  "tls",
  "tty",
  "url",
  "util",
  "util/types",
  "worker_threads",
  "zlib",
]);

const MODULE_SHIM_IMPORTS: readonly (readonly [string, string])[] = [
  ["async_hooks", "m_async_hooks"],
  ["buffer", "m_buffer"],
  ["console", "m_console"],
  ["dns", "m_dns"],
  ["dns/promises", "m_dns_promises"],
  ["fs", "m_fs"],
  ["http", "m_http"],
  ["https", "m_https"],
  ["net", "m_net"],
  ["os", "m_os"],
  ["querystring", "m_querystring"],
  ["readline", "m_readline"],
  ["readline/promises", "m_readline_promises"],
  ["stream/promises", "m_stream_promises"],
  ["tls", "m_tls"],
  ["util", "m_util"],
  ["util/types", "m_util_types"],
  ["worker_threads", "m_worker_threads"],
];

export type XmasPlatform =
  | "linux-x64"
  | "linux-arm64"
  | "darwin-x64"
  | "darwin-arm64"
  | "win32-x64";

export interface XmasTarget {
  readonly archive: string;
  readonly format: "tar.gz" | "zip";
  readonly binary: "xmas" | "xmas.exe";
}

export const XMAS_TARGETS: Readonly<Record<XmasPlatform, XmasTarget>> = {
  "linux-x64": {
    archive: `xmas-${XMAS_VARIANT}-${XMAS_VERSION}-x86_64-unknown-linux-gnu.tar.gz`,
    format: "tar.gz",
    binary: "xmas",
  },
  "linux-arm64": {
    archive: `xmas-${XMAS_VARIANT}-${XMAS_VERSION}-aarch64-unknown-linux-gnu.tar.gz`,
    format: "tar.gz",
    binary: "xmas",
  },
  "darwin-x64": {
    archive: `xmas-${XMAS_VARIANT}-${XMAS_VERSION}-x86_64-apple-darwin.tar.gz`,
    format: "tar.gz",
    binary: "xmas",
  },
  "darwin-arm64": {
    archive: `xmas-${XMAS_VARIANT}-${XMAS_VERSION}-aarch64-apple-darwin.tar.gz`,
    format: "tar.gz",
    binary: "xmas",
  },
  "win32-x64": {
    archive: `xmas-${XMAS_VARIANT}-${XMAS_VERSION}-x86_64-pc-windows-msvc.zip`,
    format: "zip",
    binary: "xmas.exe",
  },
};

export function isXmasPlatform(value: string): value is XmasPlatform {
  return Object.prototype.hasOwnProperty.call(XMAS_TARGETS, value);
}

export interface PackEntry {
  readonly name: string;
  readonly data: Uint8Array;
  readonly mode?: number;
}

export interface PackOptions {
  readonly platform: XmasPlatform;
  readonly mainJs: Uint8Array;
  readonly assets?: readonly PackEntry[];
  readonly outfile: string;
  readonly cacheDir?: string;
}

export interface BundleOptions {
  readonly entrypoint: string;
  readonly outfile: string;
  readonly define?: Readonly<Record<string, string>>;
  readonly external?: readonly string[];
  readonly minify?: boolean;
  readonly bunBin?: string;
}

interface BunResolveArgs {
  readonly path: string;
  readonly importer: string;
  readonly namespace: string;
  readonly kind: string;
}

interface BunLoadArgs {
  readonly path: string;
}

interface BunPluginBuilder {
  onResolve(
    options: { filter: RegExp },
    callback: (args: BunResolveArgs) => {
      path: string;
      namespace?: string;
      external?: boolean;
    } | null,
  ): void;
  onLoad(
    options: { filter: RegExp; namespace: string },
    callback: (
      args: BunLoadArgs,
    ) =>
      | Promise<{ loader: "js"; contents: string } | null>
      | { loader: "js"; contents: string }
      | null,
  ): void;
}

interface BunPlugin {
  readonly name: string;
  setup(build: BunPluginBuilder): void;
}

interface BunBuildOutput {
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface BunBuildResult {
  readonly success: boolean;
  readonly outputs: readonly BunBuildOutput[];
  readonly logs: readonly unknown[];
}

interface BunBuildApi {
  build(options: {
    readonly entrypoints: readonly string[];
    readonly format: "esm";
    readonly target: "node";
    readonly minify: boolean;
    readonly define?: Readonly<Record<string, string>>;
    readonly external: readonly string[];
    readonly plugins: readonly BunPlugin[];
  }): Promise<BunBuildResult>;
}

function esmReexportShim(
  spec: string,
  names: readonly string[],
  overrides: Readonly<Record<string, string>>,
): string {
  const seen = new Set<string>(["default"]);
  const lines = [`import * as real from ${JSON.stringify(spec)};`];
  for (const [key, expr] of Object.entries(overrides)) {
    seen.add(key);
    lines.push(`export const ${key} = ${expr};`);
  }
  for (const name of names) {
    if (seen.has(name) || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) continue;
    seen.add(name);
    lines.push(`export const ${name} = real.${name};`);
  }
  const overrideKeys = Object.keys(overrides).join(", ");
  lines.push(
    `const def = Object.assign({}, real.default ?? real, { ${overrideKeys} });`,
  );
  lines.push("export default def;");
  return lines.join("\n");
}

function bufferOverrides(): Readonly<Record<string, string>> {
  return {
    constants:
      "real.constants ?? { MAX_LENGTH: 4294967296, MAX_STRING_LENGTH: 536870888 }",
  };
}

function fsOverrides(): Readonly<Record<string, string>> {
  return {
    globSync:
      'real.globSync ?? (() => { throw new Error("fs.globSync is not supported in this Xmas.JS build"); })',
    watchFile:
      "real.watchFile ?? (() => ({ close() {}, ref() { return this; }, unref() { return this; } }))",
    unwatchFile: "real.unwatchFile ?? (() => {})",
  };
}

function utilOverrides(): Readonly<Record<string, string>> {
  return {
    TextDecoder: "real.TextDecoder ?? globalThis.TextDecoder",
    TextEncoder: "real.TextEncoder ?? globalThis.TextEncoder",
  };
}

function moduleWrapperPreamble(): string {
  const imports = [
    `import * as real from "${REAL_PREFIX}module";`,
    ...MODULE_SHIM_IMPORTS.map(
      ([mod, alias]) => `import * as ${alias} from "${REAL_PREFIX}${mod}";`,
    ),
  ].join("\n");

  return `${imports}
const wrappedBuffer = Object.assign({}, m_buffer.default ?? m_buffer, m_buffer, {
  constants: m_buffer.constants ?? { MAX_LENGTH: 4294967296, MAX_STRING_LENGTH: 536870888 },
});
const wrappedFs = Object.assign({}, m_fs.default ?? m_fs, m_fs, {
  globSync: m_fs.globSync ?? (() => { throw new Error("fs.globSync is not supported in this Xmas.JS build"); }),
  watchFile: m_fs.watchFile ?? (() => ({ close() {}, ref() { return this; }, unref() { return this; } })),
  unwatchFile: m_fs.unwatchFile ?? (() => {}),
});
const wrappedUtil = Object.assign({}, m_util.default ?? m_util, m_util, {
  TextDecoder: m_util.TextDecoder ?? globalThis.TextDecoder,
  TextEncoder: m_util.TextEncoder ?? globalThis.TextEncoder,
});
const wrappedConstants = Object.assign({}, m_os.constants?.errno, m_os.constants?.signals, m_fs.constants);
const builtinMap = {
  async_hooks: m_async_hooks.default ?? m_async_hooks,
  buffer: wrappedBuffer,
  console: m_console.default ?? m_console,
  constants: wrappedConstants,
  dns: m_dns.default ?? m_dns,
  "dns/promises": m_dns_promises.default ?? m_dns_promises,
  fs: wrappedFs,
  http: m_http.default ?? m_http,
  https: m_https.default ?? m_https,
  net: m_net.default ?? m_net,
  querystring: m_querystring.default ?? m_querystring,
  readline: m_readline.default ?? m_readline,
  "readline/promises": m_readline_promises.default ?? m_readline_promises,
  "stream/promises": m_stream_promises.default ?? m_stream_promises,
  tls: m_tls.default ?? m_tls,
  util: wrappedUtil,
  "util/types": m_util_types.default ?? m_util_types,
  worker_threads: m_worker_threads.default ?? m_worker_threads,
};
const wrappedCreateRequire = (from) => {
  const inner = real.createRequire(from);
  const req = (spec) => {
    const bare = String(spec).replace(/^node:/, "");
    if (Object.prototype.hasOwnProperty.call(builtinMap, bare)) {
      return builtinMap[bare];
    }
    return inner(spec);
  };
  req.resolve = (spec, ...rest) => {
    const bare = String(spec).replace(/^node:/, "");
    return Object.prototype.hasOwnProperty.call(builtinMap, bare)
      ? bare
      : inner.resolve(spec, ...rest);
  };
  req.cache = inner.cache;
  req.main = inner.main;
  return req;
};
const wrappedDefault = Object.assign({}, real.default ?? real, { createRequire: wrappedCreateRequire });
builtinMap.module = wrappedDefault;
`;
}

function undiciShimBody(): string {
  return `import * as m_buffer from "${REAL_PREFIX}buffer";
import * as m_net from "${REAL_PREFIX}net";
const BufferImpl = m_buffer.Buffer ?? m_buffer.default?.Buffer ?? globalThis.Buffer;
const netConnect = m_net.connect ?? m_net.default?.connect;

class Agent {
  constructor(options = {}) {
    this.options = options ?? {};
  }
  async close() {}
  async destroy() {}
}

class ProxyAgent {
  constructor(options) {
    this.options = typeof options === "string" ? { uri: options } : { ...(options ?? {}) };
  }
  async close() {}
  async destroy() {}
}

function pemText(value) {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    const parts = value.map((item) => pemText(item)).filter((item) => item !== undefined);
    return parts.length === 0 ? undefined : parts.join("\\n");
  }
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) {
    return BufferImpl.from(value).toString("utf8");
  }
  if (typeof value === "object" && value.pem !== undefined) {
    return pemText(value.pem);
  }
  return undefined;
}

function normalizeHeaders(input) {
  const out = Object.create(null);
  if (!input) return out;
  if (typeof globalThis.Headers === "function" && input instanceof globalThis.Headers) {
    for (const [k, v] of input.entries()) {
      const key = String(k).toLowerCase();
      out[key] = out[key] === undefined ? String(v) : out[key] + ", " + v;
    }
    return out;
  }
  if (Array.isArray(input)) {
    for (const pair of input) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const key = String(pair[0]).toLowerCase();
      const val = String(pair[1]);
      out[key] = out[key] === undefined ? val : out[key] + ", " + val;
    }
    return out;
  }
  if (typeof input === "object") {
    for (const [k, v] of Object.entries(input)) {
      if (v === undefined) continue;
      const key = String(k).toLowerCase();
      out[key] = Array.isArray(v) ? v.map(String).join(", ") : String(v);
    }
  }
  return out;
}

function lookupAddress(lookup, hostname) {
  return new Promise((resolve, reject) => {
    try {
      lookup(hostname, { all: false }, (err, addr) => {
        if (err) {
          reject(err);
          return;
        }
        if (Array.isArray(addr)) {
          const first = addr[0];
          resolve(typeof first === "string" ? first : first?.address);
        } else if (addr && typeof addr === "object") {
          resolve(addr.address);
        } else {
          resolve(addr);
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}

async function bodyToBytes(body) {
  if (body === undefined || body === null) return undefined;
  if (typeof body === "string") return BufferImpl.from(body, "utf8");
  if (body instanceof Uint8Array || ArrayBuffer.isView(body)) {
    return BufferImpl.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof ArrayBuffer) return BufferImpl.from(body);
  if (typeof globalThis.URLSearchParams === "function" && body instanceof globalThis.URLSearchParams) {
    return BufferImpl.from(body.toString(), "utf8");
  }
  return BufferImpl.from(await new globalThis.Response(body).arrayBuffer());
}

function notSupported(message) {
  const err = new Error(message);
  err.code = "ENOTSUP";
  return err;
}

function abortErrorOf(signal) {
  return signal?.reason ?? new DOMException("The operation was aborted", "AbortError");
}

function parseHttpHead(headText) {
  const lines = headText.split("\\r\\n");
  const statusLine = lines.shift() ?? "";
  const match = /^HTTP\\/\\d+\\.\\d+\\s+(\\d{3})(?:\\s+(.*))?$/.exec(statusLine);
  if (!match) throw new Error("Invalid HTTP proxy response status line: " + statusLine);
  const status = Number(match[1]);
  const statusText = match[2] ?? "";
  const headers = new globalThis.Headers();
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return { status, statusText, headers };
}

async function fetchViaHttpProxy(targetUrl, proxyUri, options) {
  const { method, headers, body, signal, token } = options;
  if (signal?.aborted) throw abortErrorOf(signal);
  const proxyUrl = new URL(proxyUri);
  if (proxyUrl.protocol !== "http:") {
    throw notSupported("Proxy protocol " + proxyUrl.protocol + " is not supported in this Xmas.JS build");
  }
  if (targetUrl.protocol !== "http:") {
    throw notSupported("HTTPS via HTTP proxy requires CONNECT tunneling, which is not supported in this Xmas.JS build");
  }
  const bodyBytes = await bodyToBytes(body);
  if (signal?.aborted) throw abortErrorOf(signal);

  const proxyHost = proxyUrl.hostname.replace(/^\\[|\\]$/g, "");
  const proxyPort = proxyUrl.port !== "" ? Number(proxyUrl.port) : 80;
  const headerLines = [
    method + " " + targetUrl.href + " HTTP/1.1",
    "Host: " + targetUrl.host,
    "Connection: close",
  ];
  if (headers["proxy-authorization"] === undefined) {
    if (proxyUrl.username !== "" || proxyUrl.password !== "") {
      const creds = decodeURIComponent(proxyUrl.username) + ":" + decodeURIComponent(proxyUrl.password);
      headerLines.push("Proxy-Authorization: Basic " + BufferImpl.from(creds, "utf8").toString("base64"));
    } else if (typeof token === "string" && token !== "") {
      headerLines.push("Proxy-Authorization: " + token);
    }
  }
  for (const [k, v] of Object.entries(headers)) {
    if (k === "host" || k === "connection" || k === "proxy-connection" || k === "content-length") continue;
    headerLines.push(k + ": " + v);
  }
  if (bodyBytes !== undefined) {
    headerLines.push("Content-Length: " + bodyBytes.byteLength);
  }
  const requestHead = BufferImpl.from(headerLines.join("\\r\\n") + "\\r\\n\\r\\n", "utf8");
  const separator = BufferImpl.from("\\r\\n\\r\\n", "ascii");
  const crlf = BufferImpl.from("\\r\\n", "ascii");
  const indexOfBytes = (haystack, needle) => {
    const limit = haystack.byteLength - needle.byteLength;
    outer: for (let i = 0; i <= limit; i += 1) {
      for (let j = 0; j < needle.byteLength; j += 1) {
        if (haystack[i + j] !== needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  };

  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: proxyHost, port: proxyPort });
    let headDone = false;
    let settled = false;
    let rawHead = BufferImpl.alloc(0);

    const cleanupHead = () => {
      if (signal && typeof signal.removeEventListener === "function") {
        signal.removeEventListener("abort", onHeadAbort);
      }
    };
    const failHead = (err) => {
      if (settled) return;
      settled = true;
      cleanupHead();
      socket.destroy();
      reject(err);
    };
    const onHeadAbort = () => failHead(abortErrorOf(signal));
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", onHeadAbort, { once: true });
    }

    const startBodyStream = (parsed, initialBody) => {
      settled = true;
      cleanupHead();
      const noBody =
        method === "HEAD" ||
        parsed.status === 204 ||
        parsed.status === 304 ||
        (parsed.status >= 100 && parsed.status < 200);
      if (noBody) {
        socket.destroy();
        resolve(new globalThis.Response(null, { status: parsed.status, statusText: parsed.statusText, headers: parsed.headers }));
        return;
      }

      const te = (parsed.headers.get("transfer-encoding") ?? "").toLowerCase();
      const isChunked = te.split(",").some((part) => part.trim() === "chunked");
      const clHeader = parsed.headers.get("content-length");
      const contentLength = !isChunked && clHeader !== null && /^\\d+$/.test(clHeader.trim()) ? Number(clHeader.trim()) : undefined;

      let streamClosed = false;
      let bytesRead = 0;
      let chunkState = "size";
      let chunkRemaining = 0;
      let pending = BufferImpl.alloc(0);
      let cleanupBodyAbort = () => {};

      const stream = new globalThis.ReadableStream({
        start(controller) {
          const finish = () => {
            if (streamClosed) return;
            streamClosed = true;
            cleanupBodyAbort();
            socket.destroy();
            controller.close();
          };
          const fail = (err) => {
            if (streamClosed) return;
            streamClosed = true;
            cleanupBodyAbort();
            socket.destroy();
            controller.error(err);
          };
          const onBodyAbort = () => fail(abortErrorOf(signal));
          if (signal && typeof signal.addEventListener === "function") {
            cleanupBodyAbort = () => {
              if (typeof signal.removeEventListener === "function") {
                signal.removeEventListener("abort", onBodyAbort);
              }
            };
            if (signal.aborted) {
              onBodyAbort();
              return;
            }
            signal.addEventListener("abort", onBodyAbort, { once: true });
          }

          const pushSlice = (buf) => {
            if (streamClosed || buf.byteLength === 0) return;
            controller.enqueue(new Uint8Array(buf));
          };

          const feed = (chunk) => {
            if (streamClosed) return;
            if (!isChunked) {
              if (contentLength !== undefined) {
                const left = contentLength - bytesRead;
                if (left <= 0) {
                  finish();
                  return;
                }
                const slice = chunk.byteLength > left ? chunk.subarray(0, left) : chunk;
                bytesRead += slice.byteLength;
                pushSlice(slice);
                if (bytesRead >= contentLength) finish();
                return;
              }
              pushSlice(chunk);
              return;
            }
            pending = pending.byteLength === 0 ? chunk : BufferImpl.concat([pending, chunk]);
            while (!streamClosed) {
              if (chunkState === "size") {
                const lineEnd = indexOfBytes(pending, crlf);
                if (lineEnd === -1) break;
                const sizeText = pending.subarray(0, lineEnd).toString("ascii").split(";")[0].trim();
                const len = Number.parseInt(sizeText, 16);
                if (!Number.isFinite(len) || len < 0) {
                  fail(new Error("Invalid chunked response size: " + sizeText));
                  return;
                }
                pending = pending.subarray(lineEnd + 2);
                if (len === 0) {
                  finish();
                  return;
                }
                chunkRemaining = len;
                chunkState = "data";
              } else if (chunkState === "data") {
                if (pending.byteLength === 0) break;
                const take = Math.min(chunkRemaining, pending.byteLength);
                pushSlice(pending.subarray(0, take));
                pending = pending.subarray(take);
                chunkRemaining -= take;
                if (chunkRemaining === 0) chunkState = "crlf";
              } else {
                if (pending.byteLength < 2) break;
                pending = pending.subarray(2);
                chunkState = "size";
              }
            }
          };

          socket.on("data", (d) => feed(BufferImpl.isBuffer(d) ? d : BufferImpl.from(d)));
          socket.once("end", () => {
            if (isChunked && !streamClosed) {
              fail(new Error("Unexpected EOF in chunked proxy response"));
              return;
            }
            if (contentLength !== undefined && bytesRead < contentLength && !streamClosed) {
              fail(new Error("Truncated proxy response body"));
              return;
            }
            finish();
          });
          socket.once("error", (err) => fail(err));

          if (initialBody.byteLength > 0) feed(initialBody);
        },
        cancel() {
          streamClosed = true;
          cleanupBodyAbort();
          socket.destroy();
        },
      });

      resolve(new globalThis.Response(stream, { status: parsed.status, statusText: parsed.statusText, headers: parsed.headers }));
    };

    const onHeadData = (chunk) => {
      if (headDone) return;
      const buf = BufferImpl.isBuffer(chunk) ? chunk : BufferImpl.from(chunk);
      rawHead = rawHead.byteLength === 0 ? buf : BufferImpl.concat([rawHead, buf]);
      while (!headDone) {
        const idx = indexOfBytes(rawHead, separator);
        if (idx === -1) return;
        const headText = rawHead.subarray(0, idx).toString("latin1");
        const rest = rawHead.subarray(idx + 4);
        let parsed;
        try {
          parsed = parseHttpHead(headText);
        } catch (err) {
          failHead(err);
          return;
        }
        if (parsed.status >= 100 && parsed.status < 200 && parsed.status !== 101) {
          rawHead = rest;
          continue;
        }
        headDone = true;
        socket.removeListener("data", onHeadData);
        socket.removeListener("end", onHeadEnd);
        socket.removeListener("error", onHeadError);
        startBodyStream(parsed, rest);
      }
    };
    const onHeadEnd = () => {
      if (!headDone) failHead(new Error("Proxy closed connection before sending response headers"));
    };
    const onHeadError = (err) => {
      if (!headDone) failHead(err);
    };

    socket.on("data", onHeadData);
    socket.once("end", onHeadEnd);
    socket.once("error", onHeadError);
    socket.write(requestHead);
    if (bodyBytes !== undefined && bodyBytes.byteLength > 0) socket.write(bodyBytes);
  });
}

async function fetch(input, init = {}) {
  const signal = init.signal;
  if (signal?.aborted) throw abortErrorOf(signal);
  const url = input instanceof URL ? new URL(input.href) : new URL(typeof input === "string" ? input : input.url);
  const headers = normalizeHeaders(init.headers);
  const method = init.method ?? "GET";
  const redirect = init.redirect ?? "follow";
  const dispatcher = init.dispatcher;
  if (dispatcher && dispatcher.options && typeof dispatcher.options.uri === "string") {
    return fetchViaHttpProxy(url, dispatcher.options.uri, {
      method,
      headers,
      body: init.body,
      signal,
      token: dispatcher.options.token,
    });
  }
  const connect = dispatcher?.options?.connect ?? {};
  let fetchUrl = url;
  if (url.protocol === "http:" && typeof connect.lookup === "function") {
    const address = await lookupAddress(connect.lookup, url.hostname);
    if (typeof address === "string" && address !== "") {
      fetchUrl = new URL(url.href);
      fetchUrl.hostname = address.includes(":") ? "[" + address + "]" : address;
      if (headers.host === undefined) headers.host = url.host;
    }
  }
  const fetchInit = {
    method,
    headers,
    redirect,
    ...(init.body !== undefined ? { body: init.body } : {}),
    ...(signal !== undefined ? { signal } : {}),
  };
  if (url.protocol === "https:") {
    const ca = pemText(connect.ca);
    const cert = pemText(connect.cert);
    const key = pemText(connect.key);
    const insecure = connect.rejectUnauthorized === false;
    if (
      (ca !== undefined || insecure || cert !== undefined || key !== undefined) &&
      typeof globalThis.__fetch_tls === "function"
    ) {
      const tlsWire = [ca ?? "", insecure ? "1" : "", cert ?? "", key ?? ""].join("\\u0000");
      return globalThis.__fetch_tls(fetchUrl.href, fetchInit, tlsWire);
    }
  }
  return globalThis.fetch(fetchUrl.href, fetchInit);
}

const RequestImpl = globalThis.Request;
`;
}

function createXmasCompatPlugin(): BunPlugin {
  return {
    name: "xmas-compat",
    setup(build) {
      build.onResolve({ filter: /^xmas-real:/ }, (args) => ({
        path: `node:${args.path.slice(REAL_PREFIX.length)}`,
        external: true,
      }));

      build.onResolve({ filter: /^undici$/ }, (args) => {
        if (args.importer === "runtime") return null;
        if (args.kind === "require-call") {
          return { path: "cjs/undici", namespace: CJS_SHIM_NS };
        }
        return { path: "undici", namespace: SHIM_NS };
      });

      build.onResolve(
        { filter: /^(?:node:)?(buffer|fs|util|module|constants)$/ },
        (args) => {
          if (args.importer === "runtime") return null;
          const bare = args.path.replace(/^node:/, "");
          if (args.kind === "require-call") {
            return { path: `cjs/${bare}`, namespace: CJS_SHIM_NS };
          }
          return { path: bare, namespace: SHIM_NS };
        },
      );

      build.onResolve({ filter: /^(?:node:)?[a-z][a-z0-9_/-]*$/ }, (args) => {
        if (args.importer === "runtime") return null;
        if (args.kind !== "require-call") return null;
        const bare = args.path.replace(/^node:/, "");
        if (!XMAS_NODE_BUILTINS.has(bare)) return null;
        return { path: `cjs/${bare}`, namespace: CJS_SHIM_NS };
      });

      build.onLoad({ filter: /.*/, namespace: SHIM_NS }, async (args) => {
        const bare = args.path;
        if (bare === "undici") {
          return {
            loader: "js",
            contents: `${undiciShimBody()}
export { Agent, ProxyAgent, fetch, RequestImpl as Request };
export default { Agent, ProxyAgent, fetch, Request: RequestImpl };
`,
          };
        }
        if (bare === "buffer") {
          const ns = (await import("node:buffer")) as Record<string, unknown>;
          return {
            loader: "js",
            contents: esmReexportShim(
              `${REAL_PREFIX}buffer`,
              Object.keys(ns),
              bufferOverrides(),
            ),
          };
        }
        if (bare === "fs") {
          const ns = (await import("node:fs")) as Record<string, unknown>;
          return {
            loader: "js",
            contents: esmReexportShim(
              `${REAL_PREFIX}fs`,
              Object.keys(ns),
              fsOverrides(),
            ),
          };
        }
        if (bare === "util") {
          const ns = (await import("node:util")) as Record<string, unknown>;
          return {
            loader: "js",
            contents: esmReexportShim(
              `${REAL_PREFIX}util`,
              Object.keys(ns),
              utilOverrides(),
            ),
          };
        }
        if (bare === "constants") {
          return {
            loader: "js",
            contents: `import * as fsReal from "${REAL_PREFIX}fs";
import * as osReal from "${REAL_PREFIX}os";
const all = Object.assign({}, osReal.constants?.errno, osReal.constants?.signals, fsReal.constants);
export default all;
`,
          };
        }
        if (bare === "module") {
          const ns = (await import("node:module")) as Record<string, unknown>;
          const names = Object.keys(ns);
          const preamble = moduleWrapperPreamble();
          const exportsList = names
            .filter(
              (name) =>
                name !== "default" &&
                name !== "createRequire" &&
                /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name),
            )
            .map((name) => `export const ${name} = real.${name};`)
            .join("\n");
          return {
            loader: "js",
            contents: `${preamble}
export const createRequire = wrappedCreateRequire;
${exportsList}
export default wrappedDefault;
`,
          };
        }
        return null;
      });

      build.onLoad({ filter: /.*/, namespace: CJS_SHIM_NS }, (args) => {
        const bare = args.path.slice("cjs/".length);
        if (bare === "undici") {
          return {
            loader: "js",
            contents: `${undiciShimBody()}
module.exports = { Agent, ProxyAgent, fetch, Request: RequestImpl };
`,
          };
        }
        if (bare === "buffer") {
          return {
            loader: "js",
            contents: `import * as real from "${REAL_PREFIX}buffer";
const constants = real.constants ?? { MAX_LENGTH: 4294967296, MAX_STRING_LENGTH: 536870888 };
module.exports = Object.assign({}, real.default ?? real, real, { constants });
`,
          };
        }
        if (bare === "fs") {
          return {
            loader: "js",
            contents: `import * as real from "${REAL_PREFIX}fs";
const globSync = real.globSync ?? (() => { throw new Error("fs.globSync is not supported in this Xmas.JS build"); });
const watchFile = real.watchFile ?? (() => ({ close() {}, ref() { return this; }, unref() { return this; } }));
const unwatchFile = real.unwatchFile ?? (() => {});
module.exports = Object.assign({}, real.default ?? real, real, { globSync, watchFile, unwatchFile });
`,
          };
        }
        if (bare === "util") {
          return {
            loader: "js",
            contents: `import * as real from "${REAL_PREFIX}util";
module.exports = Object.assign({}, real.default ?? real, real, {
  TextDecoder: real.TextDecoder ?? globalThis.TextDecoder,
  TextEncoder: real.TextEncoder ?? globalThis.TextEncoder,
});
`,
          };
        }
        if (bare === "constants") {
          return {
            loader: "js",
            contents: `import * as fsReal from "${REAL_PREFIX}fs";
import * as osReal from "${REAL_PREFIX}os";
module.exports = Object.assign({}, osReal.constants?.errno, osReal.constants?.signals, fsReal.constants);
`,
          };
        }
        if (bare === "module") {
          return {
            loader: "js",
            contents: `${moduleWrapperPreamble()}
module.exports = wrappedDefault;
`,
          };
        }
        return {
          loader: "js",
          contents: `import * as real from "${REAL_PREFIX}${bare}";
module.exports = real.default ?? real;
`,
        };
      });
    },
  };
}

export async function bundleForXmas(options: BundleOptions): Promise<void> {
  const bunApi = (globalThis as { Bun?: Partial<BunBuildApi> }).Bun;
  if (typeof bunApi?.build !== "function") {
    const result = spawnSync(
      options.bunBin ?? "bun",
      [
        fileURLToPath(import.meta.url),
        "--xmas-bundle",
        JSON.stringify(options),
      ],
      { encoding: "utf8" },
    );
    if (result.status !== 0) {
      throw new Error(
        `bun bundleForXmas failed (${result.status}): ${result.stderr || result.stdout}`,
      );
    }
    return;
  }

  const result = await bunApi.build({
    entrypoints: [options.entrypoint],
    format: "esm",
    target: "node",
    minify: options.minify ?? true,
    ...(options.define === undefined ? {} : { define: options.define }),
    external: [...DEFAULT_EXTERNALS, ...(options.external ?? [])],
    plugins: [createXmasCompatPlugin()],
  });
  if (!result.success) {
    const details = result.logs.map((entry) => String(entry)).join("\n");
    throw new Error(
      `Bun.build failed for ${options.entrypoint}${details === "" ? "" : `:\n${details}`}`,
    );
  }
  const output = result.outputs[0];
  if (output === undefined) {
    throw new Error(`Bun.build produced no output for ${options.entrypoint}`);
  }
  const bytes = Buffer.from(await output.arrayBuffer());
  mkdirSync(dirname(options.outfile), { recursive: true });
  writeFileSync(options.outfile, bytes);
}

function hasXmasTrailer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  for (let i = 0; i < XMASPKG_MAGIC.byteLength; i += 1) {
    if (bytes[bytes.byteLength - 8 + i] !== XMASPKG_MAGIC[i]) return false;
  }
  return true;
}

function isPlainXmasBinary(path: string): boolean {
  try {
    const info = statSync(path);
    if (!info.isFile() || info.size <= 16) return false;
    return !hasXmasTrailer(readFileSync(path));
  } catch {
    return false;
  }
}

function writeAtomic(path: string, data: Uint8Array, mode: number): void {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.part`;
  try {
    writeFileSync(part, data);
    if (process.platform !== "win32") chmodSync(part, mode);
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
}

export function parseSha256Sums(text: string): Record<string, string> {
  const sums: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (match === null) continue;
    sums[match[2]!] = match[1]!.toLowerCase();
  }
  return sums;
}

function readTarText(tar: Uint8Array, start: number, length: number): string {
  const end = Math.min(start + length, tar.byteLength);
  let nul = start;
  while (nul < end && tar[nul] !== 0) nul += 1;
  return Buffer.from(tar.subarray(start, nul)).toString("utf8");
}

function parsePaxPath(data: Uint8Array): string | undefined {
  const buf = Buffer.from(data);
  let offset = 0;
  while (offset < buf.byteLength) {
    const space = buf.indexOf(0x20, offset);
    if (space === -1) break;
    const recLen = Number.parseInt(
      buf.subarray(offset, space).toString("ascii"),
      10,
    );
    if (!Number.isFinite(recLen) || recLen <= 0) break;
    const recEnd = offset + recLen;
    if (recEnd > buf.byteLength) break;
    const record = buf
      .subarray(space + 1, recEnd - (buf[recEnd - 1] === 0x0a ? 1 : 0))
      .toString("utf8");
    const eq = record.indexOf("=");
    if (eq !== -1 && record.slice(0, eq) === "path") {
      return record.slice(eq + 1);
    }
    offset = recEnd;
  }
  return undefined;
}

export function extractTarEntry(
  tar: Uint8Array,
  match: (name: string) => boolean,
): Buffer | undefined {
  let at = 0;
  let nextPaxPath: string | undefined;
  let nextLongName: string | undefined;

  while (at + TAR_BLOCK <= tar.byteLength) {
    let zeroBlock = true;
    for (let i = 0; i < TAR_BLOCK; i += 1) {
      if (tar[at + i] !== 0) {
        zeroBlock = false;
        break;
      }
    }
    if (zeroBlock) break;

    const name = readTarText(tar, at, 100);
    const sizeText = readTarText(tar, at + 124, 12).trim();
    const size = sizeText === "" ? 0 : Number.parseInt(sizeText, 8);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Invalid tar entry size for ${name}: ${sizeText}`);
    }
    const typeFlag = String.fromCharCode(tar[at + 156] ?? 0);
    const prefix = readTarText(tar, at + 345, 155);
    const bodyStart = at + TAR_BLOCK;
    const bodyEnd = bodyStart + size;
    if (bodyEnd > tar.byteLength) {
      throw new Error(`Truncated tar entry for ${name}`);
    }

    if (typeFlag === "L") {
      nextLongName = Buffer.from(tar.subarray(bodyStart, bodyEnd))
        .toString("utf8")
        .replace(/\0+$/u, "");
    } else if (typeFlag === "x") {
      nextPaxPath = parsePaxPath(tar.subarray(bodyStart, bodyEnd));
    } else if (typeFlag === "g") {
      // Global PAX headers carry no per-file path.
    } else {
      const resolved =
        nextPaxPath ??
        nextLongName ??
        (prefix === "" ? name : `${prefix}/${name}`);
      nextPaxPath = undefined;
      nextLongName = undefined;

      if (typeFlag === "0" || typeFlag === "\0") {
        const normalized = resolved.replaceAll("\\", "/");
        if (match(normalized)) {
          return Buffer.from(tar.subarray(bodyStart, bodyEnd));
        }
      }
    }

    at = bodyStart + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  return undefined;
}

export function extractZipEntry(
  zip: Uint8Array,
  match: (name: string) => boolean,
): Buffer | undefined {
  const bytes = Buffer.from(zip);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minOffset = Math.max(0, bytes.byteLength - 65_557);

  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minOffset; pos -= 1) {
    if (view.getUint32(pos, true) !== 0x06054b50) continue;
    const commentLen = view.getUint16(pos + 20, true);
    if (pos + 22 + commentLen === bytes.byteLength) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive: missing end of central directory");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (
    entryCount === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error("ZIP64 archives are not supported");
  }

  let at = cdOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) {
      throw new Error("Invalid ZIP central directory header");
    }
    const method = view.getUint16(at + 10, true);
    const compressedSize = view.getUint32(at + 20, true);
    const uncompressedSize = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const localHeaderOffset = view.getUint32(at + 42, true);
    const name = bytes
      .subarray(at + 46, at + 46 + nameLen)
      .toString("utf8")
      .replaceAll("\\", "/");
    at += 46 + nameLen + extraLen + commentLen;

    if (!match(name)) continue;

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new Error(`Invalid ZIP local header for ${name}`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`Truncated ZIP entry data for ${name}`);
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    let out: Buffer;
    if (method === 0) {
      out = Buffer.from(compressed);
    } else if (method === 8) {
      out = inflateRawSync(compressed);
    } else {
      throw new Error(
        `Unsupported ZIP compression method ${method} for ${name}`,
      );
    }
    if (out.byteLength !== uncompressedSize) {
      throw new Error(
        `ZIP entry ${name} unpacked to ${out.byteLength} bytes, expected ${uncompressedSize}`,
      );
    }
    return out;
  }

  return undefined;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

async function ensureXmasBinary(
  platform: XmasPlatform,
  cacheDir?: string,
): Promise<string> {
  const target = XMAS_TARGETS[platform];
  const cacheRoot =
    cacheDir ??
    (process.env.ETA_XMAS_CACHE?.trim() || join(homedir(), ".cache", "xmas"));
  const here = `${process.platform}-${process.arch}`;

  if (platform === here) {
    const local = join(cacheRoot, XMAS_CACHE_KEY, target.binary);
    if (isPlainXmasBinary(local)) return local;
  }

  const cached = join(
    cacheRoot,
    XMAS_CACHE_KEY,
    "targets",
    platform,
    target.binary,
  );
  if (isPlainXmasBinary(cached)) return cached;

  const sumsPath = join(cacheRoot, XMAS_CACHE_KEY, "targets", "SHA256SUMS");
  let sums: Record<string, string> = existsSync(sumsPath)
    ? parseSha256Sums(readFileSync(sumsPath, "utf8"))
    : {};
  let expectedSha = sums[target.archive];
  if (expectedSha === undefined) {
    const sumsText = (
      await fetchBuffer(`${XMAS_RELEASE_BASE}/SHA256SUMS`)
    ).toString("utf8");
    sums = parseSha256Sums(sumsText);
    expectedSha = sums[target.archive];
    if (expectedSha === undefined) {
      throw new Error(
        `SHA256SUMS for ${XMAS_VERSION} does not list ${target.archive}`,
      );
    }
    writeAtomic(sumsPath, Buffer.from(sumsText, "utf8"), 0o644);
  }

  const archiveBytes = await fetchBuffer(
    `${XMAS_RELEASE_BASE}/${target.archive}`,
  );
  const actualSha = createHash("sha256")
    .update(archiveBytes)
    .digest("hex")
    .toLowerCase();
  if (actualSha !== expectedSha) {
    throw new Error(
      `${target.archive} sha256 mismatch: got ${actualSha}, expected ${expectedSha}`,
    );
  }

  const binaryBytes =
    target.format === "tar.gz"
      ? extractTarEntry(
          gunzipSync(archiveBytes),
          (name) => posix.basename(name) === target.binary,
        )
      : extractZipEntry(
          archiveBytes,
          (name) => posix.basename(name) === target.binary,
        );
  if (binaryBytes === undefined) {
    throw new Error(`${target.archive} did not contain ${target.binary}`);
  }

  writeAtomic(cached, binaryBytes, 0o755);
  return cached;
}

function normalizeEntryName(raw: string): string {
  const name = raw.replaceAll("\\", "/");
  if (name === "" || name.startsWith("/") || name.endsWith("/")) {
    throw new Error(`Invalid archive entry name: ${JSON.stringify(raw)}`);
  }
  const segments = name.split("/");
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    throw new Error(`Invalid archive entry path: ${JSON.stringify(raw)}`);
  }
  return name;
}

function truncateUtf8(value: string, maxBytes: number): Buffer {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.byteLength <= maxBytes) return bytes;
  let end = maxBytes;
  // Walk back past UTF-8 continuation bytes so we never split a multi-byte character.
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end);
}

function splitUstarPath(
  name: string,
): { name: string; prefix: string } | undefined {
  if (Buffer.byteLength(name, "utf8") <= 100) return { name, prefix: "" };
  for (
    let slash = name.lastIndexOf("/");
    slash > 0;
    slash = name.lastIndexOf("/", slash - 1)
  ) {
    const prefix = name.slice(0, slash);
    const leaf = name.slice(slash + 1);
    if (
      Buffer.byteLength(prefix, "utf8") <= 155 &&
      Buffer.byteLength(leaf, "utf8") <= 100
    ) {
      return { name: leaf, prefix };
    }
  }
  return undefined;
}

function encodePaxRecord(key: string, value: string): Buffer {
  const rest = Buffer.from(` ${key}=${value}\n`, "utf8");
  let total = rest.byteLength + 1;
  while (true) {
    const next = String(total).length + rest.byteLength;
    if (next === total) {
      return Buffer.concat([Buffer.from(String(total), "ascii"), rest]);
    }
    total = next;
  }
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  target.set(Buffer.from(text, "ascii"), offset);
}

function writeTarHeader(options: {
  name: string;
  prefix: string;
  mode: number;
  size: number;
  typeFlag: string;
}): Buffer {
  const header = Buffer.alloc(TAR_BLOCK);
  header.set(truncateUtf8(options.name, 100), 0);
  writeAscii(
    header,
    100,
    `${(options.mode & 0o7777).toString(8).padStart(7, "0")}\0`,
  );
  writeAscii(header, 108, "0000000\0");
  writeAscii(header, 116, "0000000\0");
  writeAscii(header, 124, `${options.size.toString(8).padStart(11, "0")}\0`);
  writeAscii(header, 136, "00000000000\0");
  header.subarray(148, 156).fill(0x20);
  writeAscii(header, 156, options.typeFlag);
  writeAscii(header, 257, "ustar\0");
  writeAscii(header, 263, "00");
  if (options.prefix !== "") {
    header.set(truncateUtf8(options.prefix, 155), 345);
  }
  let sum = 0;
  for (let i = 0; i < TAR_BLOCK; i += 1) sum += header[i]!;
  writeAscii(header, 148, `${sum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

function tarDataPadding(size: number): number {
  const rem = size % TAR_BLOCK;
  return rem === 0 ? 0 : TAR_BLOCK - rem;
}

export function buildTarGz(entries: readonly PackEntry[]): Buffer {
  const seen = new Set<string>();
  const normalized = entries.map((entry) => {
    const name = normalizeEntryName(entry.name);
    if (seen.has(name)) {
      throw new Error(`Duplicate archive entry: ${name}`);
    }
    seen.add(name);
    return { name, data: entry.data, mode: entry.mode ?? 0o644 };
  });

  // `xmas` skips extraction when `main.js` already exists in the app cache dir, so
  // writing `main.js` last guarantees every asset lands before it.
  normalized.sort((a, b) => {
    if (a.name === "main.js" && b.name !== "main.js") return 1;
    if (b.name === "main.js" && a.name !== "main.js") return -1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  const chunks: Buffer[] = [];
  for (const entry of normalized) {
    const split = splitUstarPath(entry.name);
    let headerName: string;
    let headerPrefix: string;

    if (split !== undefined) {
      headerName = split.name;
      headerPrefix = split.prefix;
    } else {
      const paxPayload = encodePaxRecord("path", entry.name);
      const paxName = `PaxHeader/${posix.basename(entry.name)}`;
      chunks.push(
        writeTarHeader({
          name: paxName,
          prefix: "",
          mode: 0o644,
          size: paxPayload.byteLength,
          typeFlag: "x",
        }),
      );
      chunks.push(paxPayload);
      const paxPad = tarDataPadding(paxPayload.byteLength);
      if (paxPad > 0) chunks.push(Buffer.alloc(paxPad));

      headerName = posix.basename(entry.name);
      headerPrefix = "";
    }

    chunks.push(
      writeTarHeader({
        name: headerName,
        prefix: headerPrefix,
        mode: entry.mode,
        size: entry.data.byteLength,
        typeFlag: "0",
      }),
    );
    chunks.push(Buffer.from(entry.data));
    const pad = tarDataPadding(entry.data.byteLength);
    if (pad > 0) chunks.push(Buffer.alloc(pad));
  }

  chunks.push(Buffer.alloc(TAR_BLOCK * 2));
  return gzipSync(Buffer.concat(chunks), { level: 6 });
}

function writeAllSync(fd: number, data: Uint8Array): void {
  let offset = 0;
  while (offset < data.byteLength) {
    const written = writeSync(fd, data, offset, data.byteLength - offset);
    if (written <= 0) throw new Error("Short write while packing binary");
    offset += written;
  }
}

export async function packXmasBinary(options: PackOptions): Promise<void> {
  const assets = options.assets ?? [];
  for (const asset of assets) {
    if (normalizeEntryName(asset.name) === "main.js") {
      throw new Error("assets must not include main.js");
    }
  }

  const runtimePath = await ensureXmasBinary(
    options.platform,
    options.cacheDir,
  );
  const runtimeBytes = readFileSync(runtimePath);
  if (hasXmasTrailer(runtimeBytes)) {
    throw new Error(
      `Refusing to pack onto already-packed binary: ${runtimePath}`,
    );
  }

  const payload = buildTarGz([
    ...assets,
    { name: "main.js", data: options.mainJs, mode: 0o644 },
  ]);
  const trailer = Buffer.alloc(16);
  const trailerView = new DataView(
    trailer.buffer,
    trailer.byteOffset,
    trailer.byteLength,
  );
  trailerView.setBigUint64(0, BigInt(payload.byteLength), true);
  trailer.set(XMASPKG_MAGIC, 8);

  mkdirSync(dirname(options.outfile), { recursive: true });
  const part = `${options.outfile}.${process.pid}.${randomBytes(4).toString("hex")}.part`;
  let fd: number | undefined;
  try {
    fd = openSync(part, "w", 0o755);
    writeAllSync(fd, runtimeBytes);
    writeAllSync(fd, payload);
    writeAllSync(fd, trailer);
    closeSync(fd);
    fd = undefined;
    if (process.platform !== "win32") chmodSync(part, 0o755);
    renameSync(part, options.outfile);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure while propagating original error.
      }
    }
    rmSync(part, { force: true });
    throw error;
  }

  // Do not run `codesign` after appending the XMASPKG trailer: the prebuilt macOS `xmas`
  // runtime already carries its linker ad-hoc signature covering `[0, LC_CODE_SIGNATURE.dataoff)`,
  // and appending past `__LINKEDIT` causes `codesign -s - --force` to fail in `codesign_allocate`
  // (and would also overwrite the trailing `XMASPKG\0` EOF layout if re-signed).
}

const PACK_CLI_USAGE =
  "usage: bun scripts/xmas-pack.ts <entrypoint> --outfile <path> [--platform <platform>] [--external <spec>]... [--define <key=value>]... [--cache-dir <dir>] [--no-minify]\n";

class PackCliUsageError extends Error {}

async function runPackCli(argv: readonly string[]): Promise<void> {
  let entrypoint: string | undefined;
  let outfile: string | undefined;
  let platformArg: string | undefined;
  let cacheDir: string | undefined;
  let minify = true;
  const external: string[] = [];
  const define: Record<string, string> = {};
  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (!afterDoubleDash && token === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && (token === "--help" || token === "-h")) {
      process.stdout.write(PACK_CLI_USAGE);
      return;
    }
    if (!afterDoubleDash && token === "--no-minify") {
      minify = false;
      continue;
    }
    if (!afterDoubleDash && token.startsWith("-")) {
      const eq = token.indexOf("=");
      const flag = eq === -1 ? token : token.slice(0, eq);
      const readValue = (): string => {
        if (eq !== -1) return token.slice(eq + 1);
        const next = argv[i + 1];
        if (next === undefined) {
          throw new PackCliUsageError(`missing value for ${flag}`);
        }
        i += 1;
        return next;
      };

      switch (flag) {
        case "--outfile":
        case "-o":
          outfile = readValue();
          break;
        case "--platform":
          platformArg = readValue();
          break;
        case "--external":
          external.push(readValue());
          break;
        case "--define": {
          const entry = readValue();
          const splitAt = entry.indexOf("=");
          if (splitAt <= 0) {
            throw new PackCliUsageError(
              `invalid --define (expected key=value): ${entry}`,
            );
          }
          define[entry.slice(0, splitAt)] = entry.slice(splitAt + 1);
          break;
        }
        case "--cache-dir":
          cacheDir = readValue();
          break;
        default:
          throw new PackCliUsageError(`unknown option: ${flag}`);
      }
      continue;
    }

    if (entrypoint !== undefined) {
      throw new PackCliUsageError(`unexpected extra argument: ${token}`);
    }
    entrypoint = token;
  }

  if (entrypoint === undefined) {
    throw new PackCliUsageError("missing <entrypoint>");
  }
  if (outfile === undefined || outfile.trim() === "") {
    throw new PackCliUsageError("missing required --outfile <path>");
  }

  const targetPlatform = platformArg ?? `${process.platform}-${process.arch}`;
  if (!isXmasPlatform(targetPlatform)) {
    throw new PackCliUsageError(
      `unsupported target platform: ${targetPlatform}`,
    );
  }

  const work = mkdtempSync(join(tmpdir(), "xmas-pack-cli-"));
  try {
    const mainJsPath = join(work, "main.js");
    await bundleForXmas({
      entrypoint: resolve(entrypoint),
      outfile: mainJsPath,
      ...(external.length > 0 ? { external } : {}),
      ...(Object.keys(define).length > 0 ? { define } : {}),
      minify,
    });
    await packXmasBinary({
      platform: targetPlatform,
      mainJs: readFileSync(mainJsPath),
      outfile: resolve(outfile),
      ...(cacheDir === undefined ? {} : { cacheDir: resolve(cacheDir) }),
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  if (process.argv[2] === "--xmas-bundle") {
    const raw = process.argv[3];
    if (raw === undefined) {
      process.stderr.write(
        "usage: xmas-pack.ts --xmas-bundle <json-options>\n",
      );
      process.exit(1);
    }
    try {
      await bundleForXmas(JSON.parse(raw) as BundleOptions);
    } catch (error) {
      process.stderr.write(
        `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      );
      process.exit(1);
    }
  } else {
    try {
      await runPackCli(process.argv.slice(2));
    } catch (error) {
      if (error instanceof PackCliUsageError) {
        process.stderr.write(`xmas-pack: ${error.message}\n${PACK_CLI_USAGE}`);
        process.exit(2);
      }
      process.stderr.write(
        `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
      );
      process.exit(1);
    }
  }
}
