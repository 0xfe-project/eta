/**
 * Reading a file: a prefix at most, text or the fact of a binary, and a path that stays where it
 * was named. `..` is refused on the typed text; a link is followed and kept only when it does not
 * leave the directory that names it.
 */
import { Buffer } from "node:buffer";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Places } from "../src";
import { BINARY_PROBE_BYTES, MAX_READ_BYTES } from "../src/read";
import { fakeFs } from "./fake-fs";

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function scratch(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

const hostOs = process.platform;

describe("read", () => {
  it("returns text, a slice, and a prefix when the file is past the cap", async () => {
    const at = await scratch("eta-places-read-");
    const places = new Places({ home: at, os: hostOs });
    await mkdir(join(at, "proj"));
    await writeFile(join(at, "proj", "note.txt"), "hello");
    expect(await places.read("~/proj/note.txt")).toEqual({
      path: join(at, "proj", "note.txt"),
      size: 5,
      binary: false,
      content: "hello",
      truncated: false,
    });
    expect(await places.read("~/proj/note.txt", 1, 2)).toMatchObject({
      content: "el",
      truncated: true,
      size: 5,
    });
    expect(await places.read("~/proj/note.txt", 5)).toMatchObject({
      content: "",
      truncated: false,
    });

    const big = Buffer.alloc(MAX_READ_BYTES + 3, 0x61);
    await writeFile(join(at, "proj", "big.txt"), big);
    const capped = await places.read("~/proj/big.txt", 0, MAX_READ_BYTES + 50);
    expect(capped).toMatchObject({
      size: MAX_READ_BYTES + 3,
      binary: false,
      truncated: true,
    });
    expect(capped.content).toBe("a".repeat(MAX_READ_BYTES));
  });

  it("does not cut a character in half, at the probe or at the cap", async () => {
    const at = await scratch("eta-places-utf8-");
    const places = new Places({ home: at, os: hostOs });
    const spanning = Buffer.concat([
      Buffer.alloc(BINARY_PROBE_BYTES - 1, 0x61),
      Buffer.from("你z"),
    ]);
    await writeFile(join(at, "span.txt"), spanning);
    const text = await places.read(join(at, "span.txt"));
    expect(text.binary).toBe(false);
    expect(text.truncated).toBe(false);
    expect(text.content.endsWith("你z")).toBe(true);

    const cut = Buffer.concat([
      Buffer.alloc(MAX_READ_BYTES - 1, 0x61),
      Buffer.from("你more"),
    ]);
    await writeFile(join(at, "cut.txt"), cut);
    const prefix = await places.read(join(at, "cut.txt"));
    expect(prefix.truncated).toBe(true);
    expect(prefix.content).toBe("a".repeat(MAX_READ_BYTES - 1));
    expect(prefix.content.includes("你")).toBe(false);
  });

  it("returns metadata only when the start is binary", async () => {
    const at = await scratch("eta-places-bin-");
    const places = new Places({ home: at, os: hostOs });
    await writeFile(join(at, "nul.bin"), Buffer.from([0x68, 0x00, 0x69]));
    await writeFile(join(at, "bad.bin"), Buffer.from([0xff, 0xfe, 0x41]));
    await writeFile(join(at, "empty.txt"), "");
    expect(await places.read("~/nul.bin")).toMatchObject({
      size: 3,
      binary: true,
      content: "",
      truncated: false,
    });
    expect(await places.read("~/bad.bin")).toMatchObject({
      binary: true,
      content: "",
    });
    expect(await places.read("~/empty.txt")).toEqual({
      path: join(at, "empty.txt"),
      size: 0,
      binary: false,
      content: "",
      truncated: false,
    });
  });

  it("refuses a climb, a link that leaves, and what is not a file", async () => {
    const at = await scratch("eta-places-guard-");
    const outside = await scratch("eta-places-out-");
    const places = new Places({ home: at, os: hostOs });
    const proj = join(at, "proj");
    await mkdir(proj);
    await writeFile(join(proj, "keep.txt"), "hello");
    await writeFile(join(outside, "secret.txt"), "secret");
    await symlink(join(outside, "secret.txt"), join(proj, "leak"));
    await symlink(join(proj, "keep.txt"), join(proj, "alias.txt"));
    await symlink(outside, join(proj, "out"));

    await expect(places.read("~/proj/../secret.txt")).rejects.toMatchObject({
      failure: { code: "invalid", detail: "climbs" },
    });
    await expect(places.read(`${proj}/../../etc/passwd`)).rejects.toMatchObject(
      {
        failure: { code: "invalid", detail: "climbs" },
      },
    );
    await expect(places.read("~/proj/leak")).rejects.toMatchObject({
      failure: { code: "invalid", detail: "leaves" },
    });
    await expect(places.read("~/proj/out/secret.txt")).rejects.toMatchObject({
      failure: { code: "invalid", detail: "leaves" },
    });
    // The same bytes, asked for by the path that is actually theirs.
    expect(await places.read(join(outside, "secret.txt"))).toMatchObject({
      content: "secret",
      binary: false,
    });
    expect(await places.read("~/proj/alias.txt")).toMatchObject({
      content: "hello",
      binary: false,
      truncated: false,
    });

    await expect(places.read("~/proj")).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
    await expect(places.read("~/proj/missing")).rejects.toMatchObject({
      failure: { code: "not_found" },
    });
    await expect(places.read("relative/note.txt")).rejects.toMatchObject({
      failure: { code: "not_absolute" },
    });
    await expect(places.read("~/proj/note.txt", -1)).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
    await expect(places.read("~/proj/keep.txt", 0, 0)).rejects.toMatchObject({
      failure: { code: "invalid" },
    });
  });

  it("on Windows rules, refuses a climb before it touches the filesystem", async () => {
    const fs = fakeFs("win32", ["C:\\Users\\Ada\\code"]);
    const places = new Places({ home: "C:\\Users\\Ada", os: "win32", fs });
    await expect(
      places.read("C:\\Users\\Ada\\..\\Windows\\secret"),
    ).rejects.toMatchObject({
      failure: { code: "invalid", detail: "climbs" },
    });
    await expect(places.read("code\\note.txt")).rejects.toMatchObject({
      failure: { code: "not_absolute" },
    });
  });
});
