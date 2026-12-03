/**
 * The generated manifest, and what it comes to in a real `XMASPKG` executable: paths resolved
 * through `embedded-manifest.json`, files that can be read, and an unpack that holds with several
 * processes on one data directory.
 */
import type { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import process from "node:process";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  bundleForXmas,
  isXmasPlatform,
  packXmasBinary,
  XMAS_TARGETS,
  type PackEntry,
} from "../../../scripts/xmas-pack";
import {
  compressed,
  digestOf,
  embeddedManifest,
  filesIn,
  writeEmbedded,
} from "../scripts/embed";
import { EMBEDDED_MANIFEST } from "../src/resources";

const RESOURCES = resolve(import.meta.dirname, "../src/resources.ts");
const tempRoots: string[] = [];

afterEach(async () => {
  for (const root of tempRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function tempDir(prefix = "eta-embed-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

/** A tree with a page, a stray `.env` and one in a dot directory. */
async function web(): Promise<string> {
  const dir = await tempDir("eta-web-");
  mkdirSync(join(dir, "assets"));
  mkdirSync(join(dir, ".cache"));
  writeFileSync(join(dir, "index.html"), "<title>eta</title>");
  writeFileSync(join(dir, "BUILD"), "b1");
  writeFileSync(join(dir, "assets", "app-abc.js"), "console.log(1)");
  writeFileSync(join(dir, ".env"), "SECRET=1");
  writeFileSync(join(dir, ".cache", "token"), "SECRET=2");
  return dir;
}

describe("the generated manifest", () => {
  it("names every file by its path in the tree, and leaves dotfiles out", async () => {
    const dir = await web();
    const names = filesIn(dir, "web").map(({ name }) => name);
    expect(names.sort()).toEqual([
      "web/BUILD",
      "web/assets/app-abc.js",
      "web/index.html",
    ]);
  });

  it("gives a digest that follows the content and not the order", async () => {
    const dir = await tempDir();
    writeFileSync(join(dir, "a"), "one");
    writeFileSync(join(dir, "b"), "two");
    const a = { name: "x/a", path: join(dir, "a") };
    const b = { name: "x/b", path: join(dir, "b") };
    const digest = digestOf([a, b]);
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    expect(digestOf([b, a])).toBe(digest);
    writeFileSync(join(dir, "b"), "three");
    expect(digestOf([a, b])).not.toBe(digest);
  });

  it("embeds the daemons' manifest and none of the builds", async () => {
    const out = join(await tempDir(), "embed");
    const daemons = await tempDir("eta-builds-");
    writeFileSync(join(daemons, "eta-daemon-linux-x64"), "daemon");
    writeFileSync(join(daemons, "eta-daemon-linux-x64.gz"), "packed");
    writeFileSync(join(daemons, "manifest.json"), '{"version":"v1"}');
    const cpa = join(await tempDir(), "cli-proxy-api");
    writeFileSync(cpa, "cpa");

    const page = await web();
    // What the web build writes for a file worth compressing, and a file that only ends in .gz.
    for (const name of ["app.js", "app.js.gz", "app.js.br", "data.gz"])
      writeFileSync(join(page, name), name);

    const bundle = await writeEmbedded({
      out,
      web: page,
      daemonManifest: join(daemons, "manifest.json"),
      cpa: [cpa],
    });

    const manifestText = readFileSync(bundle.manifestPath, "utf8");
    expect(bundle.manifest.files["migrations/0001-agents.sql"]).toBe(
      "migrations/0001-agents.sql",
    );
    expect(bundle.manifest.files["web/index.html"]).toBe("web/index.html");
    // The page without the gzip copies the host can make itself.
    expect(bundle.manifest.files["web/app.js"]).toBe("web/app.js");
    expect(bundle.manifest.files["web/app.js.br"]).toBe("web/app.js.br");
    expect(bundle.manifest.files["web/app.js.gz"]).toBeUndefined();
    expect(bundle.manifest.files["web/data.gz"]).toBe("web/data.gz");
    // CLIProxyAPI compressed, with what it has to unpack to.
    expect(bundle.manifest.files["cpa/cli-proxy-api"]).toBeUndefined();
    const cpaEntry = bundle.files.find(
      (file) => file.name === "cpa/cli-proxy-api.zst",
    );
    expect(cpaEntry).toBeDefined();
    expect(zstdDecompressSync(readFileSync(cpaEntry!.path)).toString()).toBe(
      "cpa",
    );
    expect(bundle.manifest.unpacked?.["cpa/cli-proxy-api.zst"]).toEqual({
      size: 3,
      sha256: createHash("sha256").update("cpa").digest("hex"),
    });
    expect(bundle.manifest.files["daemon/manifest.json"]).toBe(
      "daemon/manifest.json",
    );
    expect(manifestText).not.toContain("eta-daemon-linux-x64");
    expect(manifestText).not.toContain("/.env");
    expect(manifestText).not.toContain("/.cache/token");

    // Each worker has its own bundled entrypoint beside the host's manifest.
    expect(bundle.workers.map((worker) => worker.archivePath)).toEqual([
      "workers/extract-worker.js",
    ]);
    expect(bundle.manifest.workers).toEqual({
      extract: "workers/extract-worker.js",
    });

    // A Windows service's process loads none of the host.
    const generated = readFileSync(bundle.entry, "utf8").replaceAll("\\", "/");
    expect(generated.indexOf("windows-shell.ts")).toBeLessThan(
      generated.indexOf("src/main.ts"),
    );
  });
});

describe("a compiled executable", () => {
  /**
   * Pack an XMASPKG program that reports what `resources.ts` loads from `embedded-manifest.json`.
   * It unpacks `tool/run` and a compressed file when given a data directory.
   */
  async function compiled(): Promise<{
    outfile: string;
    xmasHome: string;
  } | null> {
    const platform = `${process.platform}-${process.arch}`;
    if (!isXmasPlatform(platform)) return null;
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
    if (sourceXmas === undefined) return null;

    const dir = await tempDir("eta-compile-");
    const xmasHome = await tempDir("eta-xmas-home-");
    const cacheDir = join(dir, "xmas-cache");
    const runtimeDir = join(cacheDir, "v0.10.0-rc.1");
    mkdirSync(runtimeDir, { recursive: true });
    copyFileSync(sourceXmas, join(runtimeDir, target.binary));

    const page = await web();
    const tool = join(dir, "run");
    writeFileSync(tool, "#!/bin/sh\necho ran\n");
    if (process.platform !== "win32") chmodSync(tool, 0o755);
    const big = "daemon build\n".repeat(200_000);
    const plain = join(dir, "build");
    writeFileSync(plain, big);
    const files = [
      ...filesIn(page, "web"),
      { name: "tool/run", path: tool },
      // Compressed as the build compresses CLIProxyAPI: the manifest says what it unpacks to.
      await compressed(plain, "tool", join(dir, "zst")),
    ];
    const manifestPath = join(dir, EMBEDDED_MANIFEST);
    writeFileSync(
      manifestPath,
      JSON.stringify(embeddedManifest(files, { tool: "cafe" })),
    );

    const entryPath = join(dir, "entry.ts");
    const bundlePath = join(dir, "main.js");
    writeFileSync(
      entryPath,
      `import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { cliArgs, embeddedFiles, resource, resourceNames, unpack } from ${JSON.stringify(RESOURCES)};
const [dataDir] = cliArgs(process.argv, fileURLToPath(import.meta.url));
process.stdout.write(JSON.stringify({
  names: resourceNames("web"),
  index: resource("web/index.html"),
  read: readFileSync(resource("web/index.html"), "utf8"),
  file: readFileSync(resource("web/BUILD"), "utf8"),
  web: Object.keys(embeddedFiles("web") ?? {}),
  run: dataDir === undefined ? undefined : await unpack(dataDir, "tool/run"),
  build: dataDir === undefined ? undefined : await unpack(dataDir, "tool/build.zst"),
}) + "\\n");
`,
    );

    await bundleForXmas({
      entrypoint: entryPath,
      outfile: bundlePath,
      minify: true,
    });

    const assets: PackEntry[] = [
      {
        name: EMBEDDED_MANIFEST,
        data: readFileSync(manifestPath),
        mode: 0o644,
      },
      ...files.map((file) => ({
        name: file.name,
        data: readFileSync(file.path),
        mode:
          process.platform !== "win32" &&
          (statSync(file.path).mode & 0o111) !== 0
            ? 0o755
            : 0o644,
      })),
    ];

    const outfile = join(
      dir,
      platform.startsWith("win32") ? "program.exe" : "program",
    );
    await packXmasBinary({
      platform,
      mainJs: readFileSync(bundlePath),
      assets,
      outfile,
      cacheDir,
    });
    return { outfile, xmasHome };
  }

  it("finds its files by their original names, and they read back", async () => {
    const built = await compiled();
    if (built === null) return;
    // Run from another directory, with nothing beside it to find.
    const run = spawnSync(built.outfile, [], {
      cwd: await tempDir(),
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: built.xmasHome,
        USERPROFILE: built.xmasHome,
      },
    });
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    const report = JSON.parse(run.stdout) as {
      names: string[];
      index: string;
      read: string;
      file: string;
      web: string[];
    };
    expect(report.names).toEqual([
      "web/BUILD",
      "web/assets/app-abc.js",
      "web/index.html",
    ]);
    expect(report.index.replaceAll("\\", "/")).toMatch(
      /\/\.xmas\/apps\/[0-9a-f]{16}\/web\/index\.html$/,
    );
    expect(report.read).toBe("<title>eta</title>");
    expect(report.file).toBe("b1");
    expect(report.web).toEqual(["BUILD", "assets/app-abc.js", "index.html"]);
  }, 60_000);

  it("unpacks whole files with several processes starting at once", async () => {
    const built = await compiled();
    if (built === null) return;
    const env = {
      ...process.env,
      HOME: built.xmasHome,
      USERPROFILE: built.xmasHome,
    };
    // Warm up XMASPKG's initial extraction before launching concurrent workers on the same cache.
    expect(spawnSync(built.outfile, [], { encoding: "utf8", env }).status).toBe(
      0,
    );

    const dataDir = await tempDir("eta-data-");
    const runs = Array.from(
      { length: 6 },
      () =>
        new Promise<{ stdout: string; stderr: string; code: number | null }>(
          (resolve, reject) => {
            const child = spawn(built.outfile, [dataDir], {
              stdio: ["ignore", "pipe", "pipe"],
              env,
            });
            let stdout = "";
            let stderr = "";
            child.stdout?.on("data", (chunk: Buffer | string) => {
              stdout +=
                typeof chunk === "string" ? chunk : chunk.toString("utf8");
            });
            child.stderr?.on("data", (chunk: Buffer | string) => {
              stderr +=
                typeof chunk === "string" ? chunk : chunk.toString("utf8");
            });
            child.on("error", reject);
            child.on("close", (code) => resolve({ stdout, stderr, code }));
          },
        ),
    );
    const reports = await Promise.all(
      runs.map(async (run) => {
        const { stdout, stderr, code } = await run;
        expect(stderr).toBe("");
        expect(code).toBe(0);
        return JSON.parse(stdout) as { run: string; build: string };
      }),
    );
    const dir = join(dataDir, "unpacked", "tool-cafe");
    for (const report of reports) {
      expect(report.run).toBe(join(dir, "run"));
      expect(report.build).toBe(join(dir, "build"));
    }
    expect(readdirSync(dir).sort()).toEqual(["build", "run"]);
    expect(readFileSync(join(dir, "build"), "utf8")).toBe(
      "daemon build\n".repeat(200_000),
    );
    // The next start finds the compressed file already unpacked and does not write it again.
    const written = statSync(join(dir, "build")).ino;
    expect(spawnSync(built.outfile, [dataDir], { env }).status).toBe(0);
    expect(statSync(join(dir, "build")).ino).toBe(written);
    if (process.platform !== "win32") {
      // Windows NTFS has no POSIX mode bits and cannot spawn extensionless #!/bin/sh scripts.
      expect(statSync(join(dir, "run")).mode & 0o777).toBe(0o755);
      expect(spawnSync(join(dir, "run"), [], { encoding: "utf8" }).stdout).toBe(
        "ran\n",
      );
    } else {
      expect(readFileSync(join(dir, "run"), "utf8")).toContain("echo ran");
    }
  }, 60_000);
});
