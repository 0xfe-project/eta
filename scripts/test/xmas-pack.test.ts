import { spawnSync } from "node:child_process";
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
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import process from "node:process";
import { crc32, deflateRawSync, gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  buildTarGz,
  bundleForXmas,
  extractTarEntry,
  extractZipEntry,
  isXmasPlatform,
  packXmasBinary,
  parseSha256Sums,
  XMAS_TARGETS,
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

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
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
      expect(target.archive).toContain("v0.10.0-rc.1");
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
        `${a}  xmas-v0.10.0-rc.1-x86_64-unknown-linux-gnu.tar.gz\n\n${b} *xmas-v0.10.0-rc.1-x86_64-pc-windows-msvc.zip\n`,
      ),
    ).toEqual({
      "xmas-v0.10.0-rc.1-x86_64-unknown-linux-gnu.tar.gz": "a".repeat(64),
      "xmas-v0.10.0-rc.1-x86_64-pc-windows-msvc.zip": b,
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

describe("packXmasBinary", () => {
  it("packs a self-extracting executable with trailer, assets, and CLI args", async () => {
    const platform = `${process.platform}-${process.arch}`;
    if (!isXmasPlatform(platform)) return;
    const target = XMAS_TARGETS[platform];
    const execName = basename(process.execPath).toLowerCase();
    const runningXmas =
      execName === "xmas" || execName === "xmas.exe"
        ? process.execPath
        : undefined;
    const defaultCached = join(
      process.env.ETA_XMAS_CACHE?.trim() ||
        join(process.env.HOME ?? "", ".cache", "xmas"),
      "v0.10.0-rc.1",
      target.binary,
    );
    const sourceXmas =
      runningXmas ?? (existsSync(defaultCached) ? defaultCached : undefined);
    if (sourceXmas === undefined) return;

    const work = makeTempDir("eta-xmas-pack-");
    const cacheDir = join(work, "cache");
    const runtimeDir = join(cacheDir, "v0.10.0-rc.1");
    mkdirSync(runtimeDir, { recursive: true });
    copyFileSync(sourceXmas, join(runtimeDir, target.binary));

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
process.stdout.write(JSON.stringify({ data, mode, argv: process.argv.slice(1) }) + "\\n");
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
    };
    expect(parsed.data).toBe("world");
    expect(parsed.argv).toEqual(["--flag", "arg1"]);
    if (process.platform !== "win32") {
      expect(parsed.mode).toBe(0o755);
      expect(statSync(outfile).mode & 0o111).not.toBe(0);
    }
    expect(
      existsSync(join(home, ".xmas", "apps", payloadHash, "main.js")),
    ).toBe(true);
  });

  it("bundles xmas-compat shims for node:buffer constants, node:util TextDecoder, and CJS requires", async () => {
    const platform = `${process.platform}-${process.arch}`;
    if (!isXmasPlatform(platform)) return;
    const target = XMAS_TARGETS[platform];
    const execName = basename(process.execPath).toLowerCase();
    const runningXmas =
      execName === "xmas" || execName === "xmas.exe"
        ? process.execPath
        : undefined;
    const defaultCached = join(
      process.env.ETA_XMAS_CACHE?.trim() ||
        join(process.env.HOME ?? "", ".cache", "xmas"),
      "v0.10.0-rc.1",
      target.binary,
    );
    const sourceXmas =
      runningXmas ?? (existsSync(defaultCached) ? defaultCached : undefined);
    if (sourceXmas === undefined) return;

    const work = makeTempDir("eta-xmas-compat-");
    const cacheDir = join(work, "cache");
    const runtimeDir = join(cacheDir, "v0.10.0-rc.1");
    mkdirSync(runtimeDir, { recursive: true });
    copyFileSync(sourceXmas, join(runtimeDir, target.binary));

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
process.stdout.write(JSON.stringify({
  maxStringLength: bufConstants.MAX_STRING_LENGTH,
  hasDecoder: typeof UtilDecoder === "function",
  legacy,
}) + "\\n");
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
      legacy: {
        hasHttp: true,
        hasConstants: true,
        maxStringLength: 536870888,
      },
    });
  });
});
