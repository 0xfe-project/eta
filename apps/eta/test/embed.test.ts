/**
 * The generated manifest, and what it comes to in a real `XMASPKG` executable: paths resolved
 * through `embedded-manifest.json`, files that can be read, and an unpack that holds with several
 * processes on one data directory.
 */
import { Buffer } from "node:buffer";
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
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  bundleForXmas,
  isXmasPlatform,
  packXmasBinary,
  XMAS_CACHE_KEY,
  XMAS_TARGETS,
  type PackEntry,
} from "../../../scripts/xmas-pack";
import {
  embeddedManifest,
  filesIn,
  compressed,
  digestOf,
  writeEmbedded,
} from "../scripts/embed";
import { EMBEDDED_MANIFEST } from "../src/resources";
import { startTestServer } from "./support/http-server";

const RESOURCES = resolve(import.meta.dirname, "../src/resources.ts");
const WEB_COMMAND = resolve(import.meta.dirname, "../src/web/command.ts");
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
      "workers/search-worker.js",
    ]);
    expect(bundle.manifest.workers).toEqual({
      extract: "workers/extract-worker.js",
      search: "workers/search-worker.js",
    });

    // A Windows service's process loads none of the host.
    const generated = readFileSync(bundle.entry, "utf8").replaceAll("\\", "/");
    expect(generated.indexOf("windows-shell.ts")).toBeLessThan(
      generated.indexOf("src/main.ts"),
    );
  });
});

describe("a compiled executable", () => {
  async function runBinary(
    file: string,
    args: readonly string[],
    env: Record<string, string | undefined>,
    cwd?: string,
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    return new Promise((resolveRun, rejectRun) => {
      const child = spawn(file, [...args], {
        ...(cwd === undefined ? {} : { cwd }),
        stdio: ["ignore", "pipe", "pipe"],
        env,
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
  }

  async function preparePackDir(prefix: string): Promise<{
    platform: keyof typeof XMAS_TARGETS;
    target: (typeof XMAS_TARGETS)[keyof typeof XMAS_TARGETS];
    dir: string;
    xmasHome: string;
    cacheDir: string;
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
      XMAS_CACHE_KEY,
      target.binary,
    );
    const sourceXmas =
      runningXmas ?? (existsSync(defaultCached) ? defaultCached : undefined);
    if (sourceXmas === undefined) return null;

    const dir = await tempDir(prefix);
    const xmasHome = await tempDir("eta-xmas-home-");
    const cacheDir = join(dir, "xmas-cache");
    const runtimeDir = join(cacheDir, XMAS_CACHE_KEY);
    mkdirSync(runtimeDir, { recursive: true });
    copyFileSync(sourceXmas, join(runtimeDir, target.binary));
    return { platform, target, dir, xmasHome, cacheDir };
  }

  /**
   * Pack an XMASPKG program that reports what `resources.ts` loads from `embedded-manifest.json`.
   * It unpacks `tool/run` and a compressed file when given a data directory.
   */
  async function compiled(): Promise<{
    outfile: string;
    xmasHome: string;
  } | null> {
    const setup = await preparePackDir("eta-compile-");
    if (setup === null) return null;
    const { platform, dir, xmasHome, cacheDir } = setup;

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
    const runs = Array.from({ length: 6 }, () =>
      runBinary(built.outfile, [dataDir], env),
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

  it("packs web-fetch so a compiled executable fetches, follows redirects, extracts HTML, and enforces SSRF guards", async () => {
    const setup = await preparePackDir("eta-web-fetch-bin-");
    if (setup === null) return;
    const { platform, dir, xmasHome, cacheDir } = setup;

    const entryPath = join(dir, "entry.ts");
    const bundlePath = join(dir, "main.js");
    writeFileSync(
      entryPath,
      `import process from "node:process";
import { fileURLToPath } from "node:url";
import { cliArgs } from ${JSON.stringify(RESOURCES)};
import { webFetchCommand } from ${JSON.stringify(WEB_COMMAND)};
const [command, ...rest] = cliArgs(process.argv, fileURLToPath(import.meta.url));
if (command !== "web-fetch") {
  console.error("unexpected command");
  process.exit(2);
}
process.exit(await webFetchCommand(rest));
`,
    );

    await bundleForXmas({
      entrypoint: entryPath,
      outfile: bundlePath,
      external: [
        "darwin",
        "win32",
        "linux",
        "freebsd",
        "openbsd",
        "netbsd",
      ].map((os) => `@searxng-js/${os}-*`),
      minify: true,
    });

    const extractWorkerSource = join(
      dirname(createRequire(import.meta.url).resolve("@searxng-js/sex-page")),
      "extract-worker.js",
    );
    const workerBundlePath = join(dir, "extract-worker.js");
    await bundleForXmas({
      entrypoint: extractWorkerSource,
      outfile: workerBundlePath,
      minify: true,
    });

    const outfile = join(
      dir,
      platform.startsWith("win32") ? "web-fetch-host.exe" : "web-fetch-host",
    );
    await packXmasBinary({
      platform,
      mainJs: readFileSync(bundlePath),
      assets: [
        {
          name: EMBEDDED_MANIFEST,
          data: Buffer.from(
            JSON.stringify({
              files: {},
              workers: { extract: "workers/extract-worker.js" },
            }),
          ),
          mode: 0o644,
        },
        {
          name: "workers/extract-worker.js",
          data: readFileSync(workerBundlePath),
          mode: 0o644,
        },
      ],
      outfile,
      cacheDir,
    });

    const sentence =
      "The harbour master counted the boats at dawn and wrote the numbers in a ledger.";
    const articleHtml = `<!doctype html><html><head><title>Harbour notes</title></head><body>
<nav><a href="/">Home</a> <a href="/about">About</a></nav>
<main><article><h1>Harbour notes</h1>
<p>${sentence}</p>
<p>Each boat was tied with a rope of a different colour, and the ledger was kept under the window.</p>
</article></main>
<footer>Footer text that only the whole page has</footer></body></html>`;

    let siteUrl = "";
    const site = await startTestServer((request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/moved") {
        return Response.redirect(`${siteUrl}/article`, 302);
      }
      if (pathname === "/article") {
        return new Response(articleHtml, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response("not found", { status: 404 });
    });
    siteUrl = `http://127.0.0.1:${site.port}`;

    try {
      const env = {
        ...process.env,
        HOME: xmasHome,
        USERPROFILE: xmasHome,
      };
      const ok = await runBinary(
        outfile,
        ["web-fetch", `${siteUrl}/moved`],
        env,
      );
      expect(ok.code).toBe(0);
      expect(ok.stdout).toContain("Title: Harbour notes");
      expect(ok.stdout).toContain(`URL: ${siteUrl}/article`);
      expect(ok.stdout).toContain(sentence);
      expect(ok.stdout).not.toContain(
        "Footer text that only the whole page has",
      );

      const blocked = await runBinary(
        outfile,
        ["web-fetch", "http://10.0.0.1/"],
        env,
      );
      expect(blocked.code).toBe(1);
      expect(blocked.stderr).toContain("PRIVATE_NETWORK_BLOCKED:");
    } finally {
      await site.stop(true);
    }
  }, 60_000);
});
