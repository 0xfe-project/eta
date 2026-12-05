/**
 * The host's own files, from the checkout and from a table: `resource()` in both modes, unpacking
 * to `<dataDir>/unpacked`, and the daemon builds in a directory (`released-builds.test.ts` has a
 * released host's). A table's paths are plain files here; `embed.test.ts` compiles a real
 * executable.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "xmas:test";
import { buildsIn } from "../src/machines/builds";
import {
  cliArgs,
  EMBEDDED_MANIFEST,
  embeddedFiles,
  embedResources,
  isCompiledBinary,
  loadEmbeddedManifest,
  resource,
  resourceNames,
  unpack,
} from "../src/resources";

const mode = (path: string): number => statSync(path).mode & 0o777;
const tempRoots: string[] = [];

async function tempDir(prefix = "eta-res-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

afterEach(async () => {
  embedResources(undefined);
  for (const root of tempRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

describe("resource", () => {
  it("is the checkout's file when run from source", () => {
    const name = "migrations/0001-agents.sql";
    expect(resourceNames("migrations")).toContain(name);
    expect(readFileSync(resource(name), "utf8")).toContain("CREATE TABLE");
    expect(() => resource("nothing.txt")).toThrow(/no resource/);
  });

  it("carries no page and no daemons when run from source", () => {
    expect(embeddedFiles("web")).toBeUndefined();
    expect(embeddedFiles("daemon")).toBeUndefined();
    expect(embeddedFiles("cpa")).toBeUndefined();
  });

  it("is the table's path when embedded, by the original name", () => {
    embedResources({
      files: {
        "Eta-Logo.png": "/$bunfs/root/Eta-Logo-1234.png",
        "migrations/0002-b.sql": "/$bunfs/root/0002-b-5678.sql",
        "migrations/0001-a.sql": "/$bunfs/root/0001-a-9abc.sql",
        "web/assets/app.js": "/$bunfs/root/app-def0.js",
      },
      digests: {},
    });
    expect(resource("Eta-Logo.png")).toBe("/$bunfs/root/Eta-Logo-1234.png");
    expect(resourceNames("migrations")).toEqual([
      "migrations/0001-a.sql",
      "migrations/0002-b.sql",
    ]);
    expect(embeddedFiles("web")).toEqual({
      "assets/app.js": "/$bunfs/root/app-def0.js",
    });
    expect(() => resource("migrations/0003-c.sql")).toThrow(/no resource/);
  });
});

describe("unpack", () => {
  /** A table with one executable in `tool/`, at `digest`. */
  async function tool(body = "#!/bin/sh\necho ok\n", digest = "aaaa") {
    const dir = await tempDir("eta-carried-");
    const dataDir = await tempDir("eta-data-");
    writeFileSync(join(dir, "run-1234"), body);
    embedResources({
      files: { "tool/run": join(dir, "run-1234") },
      digests: { tool: digest },
    });
    return {
      dataDir,
      target: join(dataDir, "unpacked", `tool-${digest}`, "run"),
    };
  }

  it("writes an executable to a directory named after the content", async () => {
    const { dataDir, target } = await tool();
    expect(await unpack(dataDir, "tool/run")).toBe(target);
    expect(readFileSync(target, "utf8")).toContain("echo ok");
    if (process.platform !== "win32") {
      // Windows NTFS has no POSIX mode bits and cannot spawn extensionless #!/bin/sh scripts.
      expect(mode(target)).toBe(0o755);
      expect(mode(join(target, ".."))).toBe(0o755);
      expect(spawnSync(target, [], { encoding: "utf8" }).stdout).toBe("ok\n");
    }
  });

  it("leaves a file that is already there alone", async () => {
    const { dataDir, target } = await tool();
    await unpack(dataDir, "tool/run");
    const before = statSync(target).mtimeMs;
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    await unpack(dataDir, "tool/run");
    expect(statSync(target).mtimeMs).toBe(before);
  });

  it("writes it once for callers at the same time, and leaves no part behind", async () => {
    const { dataDir, target } = await tool();
    const paths = await Promise.all(
      Array.from({ length: 8 }, () => unpack(dataDir, "tool/run")),
    );
    expect(new Set(paths)).toEqual(new Set([target]));
    expect(readdirSync(join(target, ".."))).toEqual(["run"]);
  });

  it("comes back after the directory is deleted", async () => {
    const { dataDir, target } = await tool();
    await unpack(dataDir, "tool/run");
    await rm(join(dataDir, "unpacked"), { recursive: true });
    expect(await unpack(dataDir, "tool/run")).toBe(target);
    expect(existsSync(target)).toBe(true);
  });

  it("replaces a file cut short", async () => {
    const { dataDir, target } = await tool();
    await unpack(dataDir, "tool/run");
    writeFileSync(target, "#!");
    await unpack(dataDir, "tool/run");
    expect(readFileSync(target, "utf8")).toContain("echo ok");
  });

  it("removes other versions of the same directory, and only those", async () => {
    const { dataDir, target } = await tool();
    const root = join(dataDir, "unpacked");
    for (const old of ["tool-bbbb", "tool-cccc", "other-dddd"]) {
      mkdirSync(join(root, old), { recursive: true });
      writeFileSync(join(root, old, "file"), "old");
    }
    await unpack(dataDir, "tool/run");
    expect(readdirSync(root).sort()).toEqual(["other-dddd", "tool-aaaa"]);
    expect(existsSync(target)).toBe(true);
  });

  it("writes nothing when the content is not what was expected", async () => {
    const { dataDir, target } = await tool();
    await expect(
      unpack(dataDir, "tool/run", { size: 18, sha256: "0".repeat(64) }),
    ).rejects.toThrow(/unpacked to/);
    expect(readdirSync(join(target, ".."))).toEqual([]);
  });
});

describe("the daemon builds in a directory", () => {
  it("are read again when the manifest changes on disk", async () => {
    const dir = await tempDir("eta-builds-");
    const manifest = (version: string) =>
      JSON.stringify({
        version,
        builds: { "linux-x64": { file: "d", sha256: "0", size: 1 } },
      });
    const builds = buildsIn(dir);
    expect(builds.version()).toBeUndefined();

    writeFileSync(join(dir, "manifest.json"), manifest("v1"));
    expect(builds.version()).toBe("v1");
    expect(await builds.get("linux-x64")?.path()).toBe(join(dir, "d"));

    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    writeFileSync(join(dir, "manifest.json"), manifest("v2"));
    expect(builds.version()).toBe("v2");

    await rm(join(dir, "manifest.json"));
    expect(builds.version()).toBeUndefined();
  });
});

describe("compiled binary helpers", () => {
  it("distinguishes source runtimes from compiled binaries", () => {
    expect(isCompiledBinary("/usr/local/bin/bun")).toBe(false);
    expect(isCompiledBinary("/home/user/.cache/xmas/xmas")).toBe(false);
    expect(isCompiledBinary("/usr/bin/node")).toBe(false);
    expect(isCompiledBinary("C:\\Tools\\xmas.exe")).toBe(false);
    expect(isCompiledBinary("/opt/eta/eta-host")).toBe(true);
    expect(isCompiledBinary("C:\\eta\\eta-host.exe")).toBe(true);
  });

  it("handles source and XMASPKG argv layouts without dropping the first argument", () => {
    expect(
      cliArgs(
        ["xmas", "/app/src/main.ts", "--version"],
        "/app/src/main.ts",
        false,
      ),
    ).toEqual(["--version"]);
    expect(
      cliArgs(
        ["eta-host", "--version", "--json"],
        "/home/u/.xmas/apps/abc/main.js",
        true,
      ),
    ).toEqual(["--version", "--json"]);
    expect(
      cliArgs(["eta-host"], "/home/u/.xmas/apps/abc/main.js", true),
    ).toEqual([]);
    expect(
      cliArgs(
        ["eta-host", "/home/u/.xmas/apps/abc/main.js", "--help"],
        "/home/u/.xmas/apps/abc/main.js",
        true,
      ),
    ).toEqual(["--help"]);
    expect(
      cliArgs(["eta-host", "/$bunfs/root/eta-host", "--help"], undefined, true),
    ).toEqual(["--help"]);
  });

  it("loads embedded-manifest.json and resolves files and worker URLs relative to the app dir", async () => {
    const dir = await tempDir("eta-manifest-");
    expect(loadEmbeddedManifest(dir)).toBeUndefined();

    writeFileSync(
      join(dir, EMBEDDED_MANIFEST),
      JSON.stringify({
        files: { "web/index.html": "web/index.html" },
        digests: { cpa: "abcd1234" },
        workers: { extract: "workers/extract-worker.js" },
        unpacked: { "cpa/cli.zst": { size: 10, sha256: "f".repeat(64) } },
      }),
    );

    expect(loadEmbeddedManifest(dir)).toEqual({
      files: { "web/index.html": resolve(dir, "web/index.html") },
      digests: { cpa: "abcd1234" },
      workers: {
        extract: pathToFileURL(resolve(dir, "workers/extract-worker.js")).href,
      },
      unpacked: { "cpa/cli.zst": { size: 10, sha256: "f".repeat(64) } },
    });
  });
});
