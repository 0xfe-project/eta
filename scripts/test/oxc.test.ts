import { Buffer } from "node:buffer";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "xmas:test";
import { installCachedBinary } from "../oxc.ts";
import { buildTarGz } from "../xmas-pack.ts";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "eta-oxc-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("installCachedBinary", () => {
  it("installs safely under concurrent callers without leaving staging files", async () => {
    const home = join(tempDir(), "oxlint", "1.95.0", "linux-x64");
    const archiveBytes = buildTarGz([
      {
        name: "oxlint-linux-x64",
        data: Buffer.from("#!/bin/sh\necho ok\n"),
        mode: 0o755,
      },
    ]);

    const paths = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        installCachedBinary({
          name: "oxlint",
          home,
          asset: "oxlint-linux-x64.tar.gz",
          url: "https://example.invalid/oxlint.tar.gz",
          fetchArchive: async (_url, to) => {
            await new Promise<void>((resolve) =>
              setTimeout(resolve, (idx % 4) * 5),
            );
            writeFileSync(to, archiveBytes);
          },
        }),
      ),
    );

    const expected = join(home, "oxlint");
    expect(new Set(paths)).toEqual(new Set([expected]));
    expect(readFileSync(expected, "utf8")).toBe("#!/bin/sh\necho ok\n");
    if (process.platform !== "win32") {
      expect(statSync(expected).mode & 0o111).not.toBe(0);
    }
    expect(readdirSync(home)).toEqual(["oxlint"]);

    // Subsequent calls reuse the cached binary without calling fetchArchive.
    let fetchedAgain = false;
    const cached = await installCachedBinary({
      name: "oxlint",
      home,
      asset: "oxlint-linux-x64.tar.gz",
      url: "https://example.invalid/oxlint.tar.gz",
      fetchArchive: async () => {
        fetchedAgain = true;
      },
    });
    expect(cached).toBe(expected);
    expect(fetchedAgain).toBe(false);
  });

  it("cleans up the staging directory when downloading fails", async () => {
    const home = join(tempDir(), "oxlint", "1.95.0", "linux-x64");
    let failed: unknown;
    try {
      await installCachedBinary({
        name: "oxlint",
        home,
        asset: "oxlint-linux-x64.tar.gz",
        url: "https://example.invalid/oxlint.tar.gz",
        fetchArchive: async () => {
          throw new Error("network down");
        },
      });
    } catch (error) {
      failed = error;
    }
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toBe("network down");
    expect(existsSync(join(home, "oxlint"))).toBe(false);
    expect(readdirSync(home)).toEqual([]);
  });
});
