import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { crc32, deflateRawSync, gunzipSync } from "node:zlib";
import { Database } from "xmas:sqlite";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  buildTarGz,
  bundleForXmas,
  extractTarEntry,
  extractZipEntry,
  isXmasPlatform,
  packXmasBinary,
  parseSha256Sums,
  XMAS_CACHE_KEY,
  XMAS_TARGETS,
  XMAS_VERSION,
  type BundleOptions,
  type PackEntry,
  type XmasPlatform,
  type XmasTarget,
} from "../xmas-pack";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function removeTempDir(dir: string): Promise<void> {
  const retryable = new Set(["EACCES", "EBUSY", "ENOTEMPTY", "EPERM"]);
  for (let attempt = 0; ; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        process.platform !== "win32" ||
        !code ||
        !retryable.has(code) ||
        attempt >= 20
      ) {
        throw error;
      }
      await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 100));
    }
  }
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await removeTempDir(dir);
  }
});

function listTarEntries(
  tar: Uint8Array,
): { name: string; mode: number; typeFlag: string; size: number }[] {
  const out: { name: string; mode: number; typeFlag: string; size: number }[] =
    [];
  const text = (start: number, length: number): string => {
    const end = start + length;
    let nul = start;
    while (nul < end && tar[nul] !== 0) nul += 1;
    return Buffer.from(tar.subarray(start, nul)).toString("utf8");
  };
  let at = 0;
  while (at + 512 <= tar.byteLength) {
    const name = text(at, 100);
    if (name === "") break;
    const mode = Number.parseInt(text(at + 100, 8).trim() || "0", 8);
    const size = Number.parseInt(text(at + 124, 12).trim() || "0", 8);
    const typeFlag = String.fromCharCode(tar[at + 156] ?? 0);
    const prefix = text(at + 345, 155);
    out.push({
      name: prefix === "" ? name : `${prefix}/${name}`,
      mode,
      typeFlag,
      size,
    });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

function makeZip(
  entries: readonly { name: string; data: Uint8Array; compress: boolean }[],
): Buffer {
  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.data);
    const compressed = entry.compress ? deflateRawSync(raw) : raw;
    const method = entry.compress ? 8 : 0;
    const sum = crc32(raw) >>> 0;

    const local = Buffer.alloc(30);
    const localView = new DataView(
      local.buffer,
      local.byteOffset,
      local.byteLength,
    );
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, method, true);
    localView.setUint32(14, sum, true);
    localView.setUint32(18, compressed.byteLength, true);
    localView.setUint32(22, raw.byteLength, true);
    localView.setUint16(26, nameBuf.byteLength, true);
    localView.setUint16(28, 0, true);

    localChunks.push(local, nameBuf, compressed);

    const cd = Buffer.alloc(46);
    const cdView = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
    cdView.setUint32(0, 0x02014b50, true);
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, method, true);
    cdView.setUint32(16, sum, true);
    cdView.setUint32(20, compressed.byteLength, true);
    cdView.setUint32(24, raw.byteLength, true);
    cdView.setUint16(28, nameBuf.byteLength, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint32(42, offset, true);
    cdChunks.push(cd, nameBuf);

    offset += 30 + nameBuf.byteLength + compressed.byteLength;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  const eocdView = new DataView(eocd.buffer, eocd.byteOffset, eocd.byteLength);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, cdBuf.byteLength, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

describe("XMAS_TARGETS", () => {
  it("maps the supported release platforms", () => {
    const platforms: XmasPlatform[] = [
      "linux-x64",
      "linux-arm64",
      "darwin-x64",
      "darwin-arm64",
      "win32-x64",
    ];
    for (const platform of platforms) {
      expect(isXmasPlatform(platform)).toBe(true);
      const target: XmasTarget = XMAS_TARGETS[platform];
      expect(target.archive.startsWith(`xmas-libc-${XMAS_VERSION}-`)).toBe(
        true,
      );
    }
    expect(isXmasPlatform("freebsd-x64")).toBe(false);
  });
});

describe("parseSha256Sums", () => {
  it("parses standard and binary checksum lines", () => {
    const a = "A".repeat(64);
    const b = "b".repeat(64);
    expect(
      parseSha256Sums(
        `${a}  xmas-libc-${XMAS_VERSION}-x86_64-unknown-linux-gnu.tar.gz\n\n${b} *xmas-libc-${XMAS_VERSION}-x86_64-pc-windows-msvc.zip\n`,
      ),
    ).toEqual({
      [`xmas-libc-${XMAS_VERSION}-x86_64-unknown-linux-gnu.tar.gz`]: "a".repeat(
        64,
      ),
      [`xmas-libc-${XMAS_VERSION}-x86_64-pc-windows-msvc.zip`]: b,
    });
  });
});

describe("buildTarGz and extractTarEntry", () => {
  it("round-trips entries, preserves modes, and places main.js last", () => {
    const entries: PackEntry[] = [
      { name: "main.js", data: Buffer.from("console.log('hi')\n") },
      { name: "z/asset.txt", data: Buffer.from("hello"), mode: 0o644 },
      { name: "bin/tool", data: Buffer.from("#!/bin/sh\n"), mode: 0o755 },
    ];
    const tar = gunzipSync(buildTarGz(entries));
    const listed = listTarEntries(tar);
    expect(listed.map((e) => e.name)).toEqual([
      "bin/tool",
      "z/asset.txt",
      "main.js",
    ]);
    expect(listed[0]!.mode).toBe(0o755);
    expect(listed[1]!.mode).toBe(0o644);
    expect(listed[2]!.mode).toBe(0o644);

    expect(
      extractTarEntry(tar, (name) => name === "bin/tool")?.toString("utf8"),
    ).toBe("#!/bin/sh\n");
    expect(
      extractTarEntry(tar, (name) => name === "main.js")?.toString("utf8"),
    ).toBe("console.log('hi')\n");
    expect(extractTarEntry(tar, (name) => name === "missing")).toBeUndefined();
  });

  it("handles USTAR prefix paths and PAX long paths", () => {
    const ustarPath = `${"dir/".repeat(25)}leaf.txt`;
    expect(ustarPath.length).toBeGreaterThan(100);
    const paxLongSegment = `assets/${"very-long-segment-".repeat(8)}file.json`;
    expect(paxLongSegment.length).toBeGreaterThan(150);
    const paxTotalOver260 = `${"nested/".repeat(40)}deep.txt`;
    expect(paxTotalOver260.length).toBeGreaterThan(260);

    const tar = gunzipSync(
      buildTarGz([
        { name: ustarPath, data: Buffer.from("ustar") },
        { name: paxLongSegment, data: Buffer.from("pax-leaf") },
        { name: paxTotalOver260, data: Buffer.from("pax-deep") },
      ]),
    );

    expect(
      extractTarEntry(tar, (name) => name === ustarPath)?.toString("utf8"),
    ).toBe("ustar");
    expect(
      extractTarEntry(tar, (name) => name === paxLongSegment)?.toString("utf8"),
    ).toBe("pax-leaf");
    expect(
      extractTarEntry(tar, (name) => name === paxTotalOver260)?.toString(
        "utf8",
      ),
    ).toBe("pax-deep");
  });

  it("rejects traversal, empty, absolute, and duplicate paths", () => {
    for (const bad of ["", "/abs", "../up", "a/./b", "a//b", "dir/"]) {
      expect(() =>
        buildTarGz([{ name: bad, data: Buffer.from("x") }]),
      ).toThrow();
    }
    expect(() =>
      buildTarGz([
        { name: "dup.txt", data: Buffer.from("1") },
        { name: "dup.txt", data: Buffer.from("2") },
      ]),
    ).toThrow(/Duplicate/);
  });
});

describe("extractZipEntry", () => {
  it("extracts stored and deflated entries", () => {
    const zip = makeZip([
      {
        name: "pkg/README.md",
        data: Buffer.from("readme"),
        compress: false,
      },
      {
        name: "pkg/xmas.exe",
        data: Buffer.from("MZ-binary-payload-".repeat(20)),
        compress: true,
      },
    ]);
    expect(
      extractZipEntry(zip, (name) => name.endsWith("README.md"))?.toString(
        "utf8",
      ),
    ).toBe("readme");
    expect(
      extractZipEntry(zip, (name) => name.endsWith("xmas.exe"))?.toString(
        "utf8",
      ),
    ).toBe("MZ-binary-payload-".repeat(20));
    expect(extractZipEntry(zip, (name) => name === "absent")).toBeUndefined();
  });
});

function preparePackWorkspace(prefix: string):
  | {
      work: string;
      platform: XmasPlatform;
      target: XmasTarget;
      cacheDir: string;
    }
  | undefined {
  const platform = `${process.platform}-${process.arch}`;
  if (!isXmasPlatform(platform)) return undefined;
  const target = XMAS_TARGETS[platform];
  const execName = basename(process.execPath).toLowerCase();
  const runningXmas =
    execName === "xmas" || execName === "xmas.exe"
      ? process.execPath
      : undefined;
  const defaultCached = join(
    process.env.ETA_XMAS_CACHE?.trim() ||
      join(process.env.HOME ?? "", ".cache", "xmas"),
    XMAS_CACHE_KEY,
    target.binary,
  );
  const sourceXmas =
    runningXmas ?? (existsSync(defaultCached) ? defaultCached : undefined);
  if (sourceXmas === undefined) return undefined;

  const work = makeTempDir(prefix);
  const cacheDir = join(work, "cache");
  const runtimeDir = join(cacheDir, XMAS_CACHE_KEY);
  mkdirSync(runtimeDir, { recursive: true });
  copyFileSync(sourceXmas, join(runtimeDir, target.binary));
  return { work, platform, target, cacheDir };
}

describe("packXmasBinary", () => {
  it("packs a self-extracting executable with trailer, assets, and CLI args", async () => {
    const setup = preparePackWorkspace("eta-xmas-pack-");
    if (setup === undefined) return;
    const { work, platform, cacheDir } = setup;

    const outfile = join(
      work,
      platform.startsWith("win32") ? "packed.exe" : "packed",
    );
    const mainJs = Buffer.from(
      `import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
const data = readFileSync(join(import.meta.dirname, "data/hello.txt"), "utf8");
const mode = statSync(join(import.meta.dirname, "bin/helper.sh")).mode & 0o777;
console.log(JSON.stringify({
  data,
  mode,
  argv: process.argv.slice(1),
  formatted: new Intl.NumberFormat("en-US").format(1234.5),
}));
`,
    );

    await packXmasBinary({
      platform,
      mainJs,
      assets: [
        { name: "data/hello.txt", data: Buffer.from("world"), mode: 0o644 },
        {
          name: "bin/helper.sh",
          data: Buffer.from("#!/bin/sh\necho ok\n"),
          mode: 0o755,
        },
      ],
      outfile,
      cacheDir,
    });

    const packedBytes = readFileSync(outfile);
    expect(
      packedBytes.subarray(packedBytes.byteLength - 8).toString("ascii"),
    ).toBe("XMASPKG\0");
    const trailerView = new DataView(
      packedBytes.buffer,
      packedBytes.byteOffset + packedBytes.byteLength - 16,
      16,
    );
    const payloadLen = Number(trailerView.getBigUint64(0, true));
    const payload = packedBytes.subarray(
      packedBytes.byteLength - 16 - payloadLen,
      packedBytes.byteLength - 16,
    );
    const payloadHash = createHash("sha256")
      .update(payload)
      .digest("hex")
      .slice(0, 16);

    const home = join(work, "home");
    mkdirSync(home, { recursive: true });
    const run = spawnSync(outfile, ["--flag", "arg1"], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home },
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const parsed = JSON.parse(run.stdout) as {
      data: string;
      mode: number;
      argv: string[];
      formatted: string;
    };
    expect(parsed.data).toBe("world");
    expect(parsed.argv).toEqual(["--flag", "arg1"]);
    expect(parsed.formatted).toBe("1,234.5");
    if (process.platform !== "win32") {
      expect(parsed.mode).toBe(0o755);
      expect(statSync(outfile).mode & 0o111).not.toBe(0);
    }
    expect(
      existsSync(join(home, ".xmas", "apps", payloadHash, "main.js")),
    ).toBe(true);
  });

  it("bundles xmas-compat shims for node:buffer constants, node:util TextDecoder, and CJS requires", async () => {
    const setup = preparePackWorkspace("eta-xmas-compat-");
    if (setup === undefined) return;
    const { work, platform, cacheDir } = setup;

    const entryTs = join(work, "entry.ts");
    const cjsFile = join(work, "legacy.cjs");
    const bundleFile = join(work, "main.js");
    writeFileSync(
      cjsFile,
      `const http = require("node:http");
const constants = require("constants");
const buf = require("node:buffer");
module.exports = {
  hasHttp: typeof http.request === "function",
  hasConstants: typeof constants === "object" && constants !== null,
  maxStringLength: buf.constants.MAX_STRING_LENGTH,
};
`,
    );
    writeFileSync(
      entryTs,
      `import { constants as bufConstants } from "node:buffer";
import { TextDecoder as UtilDecoder } from "util";
import legacy from "./legacy.cjs";
import process from "node:process";
console.log(JSON.stringify({
  maxStringLength: bufConstants.MAX_STRING_LENGTH,
  hasDecoder: typeof UtilDecoder === "function",
  formatted: new Intl.NumberFormat("en-US").format(9876543.21),
  legacy,
}));
`,
    );

    const bundleOptions: BundleOptions = {
      entrypoint: entryTs,
      outfile: bundleFile,
      minify: true,
    };
    await bundleForXmas(bundleOptions);

    const outfile = join(
      work,
      platform.startsWith("win32") ? "compat.exe" : "compat",
    );
    await packXmasBinary({
      platform,
      mainJs: readFileSync(bundleFile),
      outfile,
      cacheDir,
    });

    const home = join(work, "home");
    mkdirSync(home, { recursive: true });
    const run = spawnSync(outfile, [], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home },
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({
      maxStringLength: 536870888,
      hasDecoder: true,
      formatted: "9,876,543.21",
      legacy: {
        hasHttp: true,
        hasConstants: true,
        maxStringLength: 536870888,
      },
    });
  });

  it("packs standalone upgrade-e2e helpers via the CLI (bad-host and fake-releases)", async () => {
    const setup = preparePackWorkspace("eta-xmas-cli-");
    if (setup === undefined) return;
    const { work, platform, cacheDir } = setup;

    const xmasPackPath = resolve(import.meta.dirname, "..", "xmas-pack.ts");
    const badHostEntry = resolve(
      import.meta.dirname,
      "..",
      "upgrade-e2e",
      "bad-host.ts",
    );
    const fakeReleasesEntry = resolve(
      import.meta.dirname,
      "..",
      "upgrade-e2e",
      "fake-releases.ts",
    );

    const ext = platform.startsWith("win32") ? ".exe" : "";
    const badHostBin = join(work, `bad-host${ext}`);
    const packBad = spawnSync(
      process.execPath,
      [
        xmasPackPath,
        badHostEntry,
        "--outfile",
        badHostBin,
        "--cache-dir",
        cacheDir,
      ],
      { encoding: "utf8" },
    );
    expect(packBad.stderr).toBe("");
    expect(packBad.status).toBe(0);

    const badHome = join(work, "bad-home");
    mkdirSync(join(badHome, ".eta"), { recursive: true });
    const badEnv = { ...process.env, HOME: badHome, USERPROFILE: badHome };
    const badVersion = spawnSync(badHostBin, ["--version"], {
      encoding: "utf8",
      env: badEnv,
    });
    expect(badVersion.stderr).toBe("");
    expect(badVersion.status).toBe(0);
    expect(badVersion.stdout).toBe("eta-host 99.0.0 (bad)\n");

    const db = new Database(join(badHome, ".eta", "eta.sqlite"));
    db.exec(
      "CREATE TABLE eta_migrations (id TEXT PRIMARY KEY, applied_at INTEGER); INSERT INTO eta_migrations VALUES ('0001-agents', 1);",
    );
    db.close();

    const badMigrations = spawnSync(badHostBin, ["--migrations"], {
      encoding: "utf8",
      env: badEnv,
    });
    expect(badMigrations.stderr).toBe("");
    expect(badMigrations.status).toBe(0);
    expect(badMigrations.stdout).toBe("0001-agents\n9999-bad.sql\n");

    const e2ePackDir = join(work, "e2e-pack");
    const fakeReleasesBin = join(e2ePackDir, `fake-releases${ext}`);
    const packFake = spawnSync(
      process.execPath,
      [
        xmasPackPath,
        fakeReleasesEntry,
        "--outfile",
        fakeReleasesBin,
        "--cache-dir",
        cacheDir,
      ],
      { encoding: "utf8" },
    );
    expect(packFake.stderr).toBe("");
    expect(packFake.status).toBe(0);

    for (const version of ["0.9.0", "0.10.0"]) {
      const dir = join(e2ePackDir, "builds", version);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SHA256SUMS"), "");
    }

    const fakeHome = join(work, "fake-home");
    mkdirSync(fakeHome, { recursive: true });
    const child = spawn(fakeReleasesBin, ["builds", "0"], {
      stdio: "pipe",
      env: { ...process.env, HOME: fakeHome, USERPROFILE: fakeHome, PWD: work },
    });
    const exited = new Promise<void>((resolveExit) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolveExit();
        return;
      }
      child.once("exit", () => resolveExit());
      child.once("close", () => resolveExit());
      child.once("error", () => resolveExit());
    });

    try {
      const port = await new Promise<number>((resolvePort, rejectPort) => {
        let out = "";
        let err = "";
        const timer = setTimeout(() => {
          rejectPort(
            new Error(
              `fake-releases timed out starting (stdout=${out}, stderr=${err})`,
            ),
          );
        }, 5000);
        child.stdout.on("data", (chunk: Uint8Array | string) => {
          out +=
            typeof chunk === "string"
              ? chunk
              : Buffer.from(chunk).toString("utf8");
          const match = / on (\d+)\r?\n/.exec(out);
          if (match?.[1] !== undefined) {
            clearTimeout(timer);
            resolvePort(Number(match[1]));
          }
        });
        child.stderr.on("data", (chunk: Uint8Array | string) => {
          err +=
            typeof chunk === "string"
              ? chunk
              : Buffer.from(chunk).toString("utf8");
        });
        child.once("error", (spawnErr) => {
          clearTimeout(timer);
          rejectPort(spawnErr);
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          rejectPort(
            new Error(
              `fake-releases exited early (${code}): stdout=${out} stderr=${err}`,
            ),
          );
        });
      });

      const latestResp = await fetch(
        `http://127.0.0.1:${port}/repos/o/r/releases/latest`,
      );
      expect(latestResp.status).toBe(200);
      const latest = (await latestResp.json()) as { tag_name: string };
      expect(latest.tag_name).toBe("v0.10.0");

      const listResp = await fetch(
        `http://127.0.0.1:${port}/repos/o/r/releases`,
      );
      expect(listResp.status).toBe(200);
      const releases = (await listResp.json()) as { tag_name: string }[];
      expect(releases.map((item) => item.tag_name)).toEqual([
        "v0.10.0",
        "v0.9.0",
      ]);
    } finally {
      child.kill("SIGTERM");
      let waitTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        exited,
        new Promise<void>((resolveWait) => {
          waitTimer = setTimeout(resolveWait, 2000);
        }),
      ]);
      clearTimeout(waitTimer);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        let killTimer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          exited,
          new Promise<void>((resolveWait) => {
            killTimer = setTimeout(resolveWait, 1000);
          }),
        ]);
        clearTimeout(killTimer);
      }
    }
  });

  it("bundles an undici compat shim supporting pinned Agent lookup, manual redirects, and HTTP ProxyAgent", async () => {
    const setup = preparePackWorkspace("eta-xmas-undici-");
    if (setup === undefined) return;
    const { work, platform, cacheDir } = setup;

    const entryTs = join(work, "entry.ts");
    const bundleFile = join(work, "main.js");
    writeFileSync(
      entryTs,
      `import process from "node:process";
const [targetPort, proxyPort] = process.argv.slice(1);
const undici = await import("undici");

const agent = new undici.Agent({
  connect: {
    lookup: (_host, options, cb) =>
      options?.all
        ? cb(null, [{ address: "127.0.0.1", family: 4 }])
        : cb(null, "127.0.0.1", 4),
  },
});
const pinnedRes = await undici.fetch(
  \`http://pinned.test:\${targetPort}/check\`,
  {
    redirect: "manual",
    dispatcher: agent,
  },
);
const pinnedBody = await pinnedRes.json();

const redirectRes = await undici.fetch(
  \`http://127.0.0.1:\${targetPort}/redirect\`,
  {
    redirect: "manual",
    dispatcher: agent,
  },
);
await redirectRes.text();
await agent.destroy();

const proxyAgent = new undici.ProxyAgent({
  uri: \`http://127.0.0.1:\${proxyPort}\`,
});
const proxiedRes = await undici.fetch("http://example.invalid/proxied", {
  redirect: "manual",
  dispatcher: proxyAgent,
});
const proxiedText = await proxiedRes.text();
await proxyAgent.destroy();

console.log(
  JSON.stringify({
    pinnedStatus: pinnedRes.status,
    pinnedBody,
    redirectStatus: redirectRes.status,
    redirectLocation: redirectRes.headers.get("location"),
    proxiedStatus: proxiedRes.status,
    proxiedText,
  }),
);
`,
    );

    await bundleForXmas({
      entrypoint: entryTs,
      outfile: bundleFile,
      minify: true,
    });

    const outfile = join(
      work,
      platform.startsWith("win32") ? "undici-shim.exe" : "undici-shim",
    );
    await packXmasBinary({
      platform,
      mainJs: readFileSync(bundleFile),
      outfile,
      cacheDir,
    });

    const targetServer = createHttpServer((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(302, { location: "/check" }).end("redirecting");
        return;
      }
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ host: req.headers.host, url: req.url }));
    });
    await new Promise<void>((resolveListen) => {
      targetServer.listen(0, "127.0.0.1", resolveListen);
    });
    const targetPort = (targetServer.address() as AddressInfo).port;

    let seenProxyRequest = "";
    const proxyServer = createTcpServer((socket) => {
      let buf = "";
      socket.on("data", (chunk: Buffer | string) => {
        buf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        if (!buf.includes("\r\n\r\n")) return;
        seenProxyRequest = buf;
        socket.write(
          "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n7\r\nproxied\r\n0\r\n\r\n",
        );
        socket.end();
      });
    });
    await new Promise<void>((resolveListen) => {
      proxyServer.listen(0, "127.0.0.1", resolveListen);
    });
    const proxyPort = (proxyServer.address() as AddressInfo).port;

    try {
      const home = join(work, "home");
      mkdirSync(home, { recursive: true });
      const result = await new Promise<{
        stdout: string;
        stderr: string;
        code: number | null;
      }>((resolveRun, rejectRun) => {
        const child = spawn(outfile, [String(targetPort), String(proxyPort)], {
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, HOME: home, USERPROFILE: home },
        });
        let stdout = "";
        let stderr = "";
        child.stdout?.on("data", (chunk: Buffer | string) => {
          stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        });
        child.stderr?.on("data", (chunk: Buffer | string) => {
          stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        });
        child.on("error", rejectRun);
        child.on("close", (code) => resolveRun({ stdout, stderr, code }));
      });

      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        pinnedStatus: 200,
        pinnedBody: { host: `pinned.test:${targetPort}`, url: "/check" },
        redirectStatus: 302,
        redirectLocation: "/check",
        proxiedStatus: 200,
        proxiedText: "proxied",
      });
      expect(seenProxyRequest).toContain(
        "GET http://example.invalid/proxied HTTP/1.1\r\n",
      );
      expect(seenProxyRequest).toContain("Host: example.invalid\r\n");
    } finally {
      await new Promise<void>((resolveClose) =>
        targetServer.close(() => resolveClose()),
      );
      await new Promise<void>((resolveClose) =>
        proxyServer.close(() => resolveClose()),
      );
    }
  }, 60_000);

  it("loads xmas:ffi inside a packed executable and calls native C symbols", async () => {
    const setup = preparePackWorkspace("eta-xmas-ffi-pack-");
    if (setup === undefined) return;
    const { work, platform, cacheDir } = setup;

    const entryTs = join(work, "ffi-entry.ts");
    const bundleFile = join(work, "main.js");
    writeFileSync(
      entryTs,
      `const spec: string = "xmas:ffi";
const { dlopen } = await import(spec);
const libc =
  process.platform === "win32"
    ? "ucrtbase.dll"
    : process.platform === "darwin"
      ? "/usr/lib/libSystem.B.dylib"
      : "libc.so.6";
const { symbols, close } = dlopen(libc, {
  strlen: { args: ["cstring"], returns: "usize" },
});
const len = symbols.strlen("hello");
close();
console.log(JSON.stringify({ len: String(len), kind: typeof len }));
`,
    );

    await bundleForXmas({
      entrypoint: entryTs,
      outfile: bundleFile,
      minify: true,
    });

    const outfile = join(
      work,
      platform.startsWith("win32") ? "ffi-test.exe" : "ffi-test",
    );
    await packXmasBinary({
      platform,
      mainJs: readFileSync(bundleFile),
      outfile,
      cacheDir,
    });

    const home = join(work, "home");
    mkdirSync(home, { recursive: true });
    const result = await new Promise<{
      stdout: string;
      stderr: string;
      code: number | null;
    }>((resolveRun, rejectRun) => {
      const child = spawn(outfile, [], {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, HOME: home, USERPROFILE: home },
      });
      let stdout = "";
      let stderr = "";
      child.stdout?.on("data", (chunk: Buffer | string) => {
        stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer | string) => {
        stderr += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      });
      child.on("error", rejectRun);
      child.on("close", (code) => resolveRun({ stdout, stderr, code }));
    });

    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({ len: "5", kind: "bigint" });
  }, 60_000);
});
