/**
 * The generated table, and what it comes to in a real `bun build --compile` executable: hashed
 * names resolved through the table, files that can be read, and an unpack that holds with several
 * processes on one data directory.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { describe, expect, it } from "vitest";
import {
  compressed,
  digestOf,
  embeddedModule,
  filesIn,
  writeEmbedded,
} from "../scripts/embed";
import { tempDir } from "./support/host";

const RESOURCES = resolve(import.meta.dirname, "../src/resources.ts");
const TUI = resolve(import.meta.dirname, "../../tui");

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

describe("the generated table", () => {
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

    const [entry, ...workers] = await writeEmbedded({
      out,
      web: page,
      daemonManifest: join(daemons, "manifest.json"),
      cpa: [cpa],
    });

    const text = readFileSync(join(out, "embedded.ts"), "utf8");
    expect(text).toContain('"migrations/0001-agents.sql"');
    expect(text).toContain('"builtin-plugins/eta-platform/plugin.json"');
    expect(text).toContain(
      '"builtin-plugins/eta-platform/skills/artifact-report/SKILL.md"',
    );
    expect(text).toContain(
      '"workspace-skills/layerfs/develop-in-layerfs/SKILL.md"',
    );
    expect(text).toMatch(/"builtin-plugins":"[0-9a-f]{16}"/);
    expect(text).toMatch(/"workspace-skills":"[0-9a-f]{16}"/);
    expect(text).toContain('"web/index.html"');
    // The page without the gzip copies the host can make itself.
    expect(text).toContain('"web/app.js"');
    expect(text).toContain('"web/app.js.br"');
    expect(text).not.toContain('"web/app.js.gz"');
    expect(text).toContain('"web/data.gz"');
    // CLIProxyAPI compressed, with what it has to unpack to.
    expect(text).not.toContain('"cpa/cli-proxy-api"');
    const packed = /import (file\d+) from "([^"]+)" with \{ type: "file" \};/g;
    const paths = Object.fromEntries(
      [...text.matchAll(packed)].map((match) => [match[1], match[2]]),
    );
    const variable = /"cpa\/cli-proxy-api\.zst": (file\d+),/.exec(text)?.[1];
    expect(
      Bun.zstdDecompressSync(
        readFileSync(JSON.parse(`"${paths[variable ?? ""]}"`) as string),
      ).toString(),
    ).toBe("cpa");
    expect(text).toContain(
      `"cpa/cli-proxy-api.zst":{"size":3,"sha256":"${createHash("sha256").update("cpa").digest("hex")}"}`,
    );
    expect(text).toContain('"daemon/manifest.json"');
    expect(text).not.toContain("eta-daemon-linux-x64");
    expect(text).not.toContain("/.env");
    expect(text).not.toContain("/.cache/token");

    // Each worker an entry beside the host's, which the table finds relative to the host.
    expect(workers.map((path) => path.split(/[\\/]/).at(-1))).toEqual([
      "search-worker.ts",
      "backup-worker.ts",
      "pulse-worker.ts",
    ]);
    expect(text).toContain(
      '"search": new URL("./search-worker.ts", import.meta.url).href',
    );
    const searchEntry = readFileSync(workers[0]!, "utf8").replaceAll(
      "\\\\",
      "/",
    );
    expect(searchEntry).toContain("src/search/worker.ts");

    // The table before the host: this order is what makes it visible to the host's modules.
    const generated = readFileSync(entry!, "utf8").replaceAll("\\\\", "/");
    expect(generated.indexOf("embedded.ts")).toBeLessThan(
      generated.indexOf("src/main.ts"),
    );
    // A Windows service's process loads none of the host.
    expect(generated.indexOf("windows-shell.ts")).toBeLessThan(
      generated.indexOf("src/main.ts"),
    );
  });
});

describe("the generated entry, run from source", () => {
  /** Generate the entries once; `run` then runs the host's, in a home of its own. */
  async function generated() {
    // The interface's feature registry is not in git, and this package's tasks do not write it.
    const gen = Bun.spawnSync([process.execPath, "scripts/gen-extensions.ts"], {
      cwd: TUI,
    });
    expect(gen.exitCode).toBe(0);
    const dir = await tempDir("eta-entry-");
    const home = await tempDir("eta-home-");
    const daemons = await tempDir("eta-builds-");
    writeFileSync(join(daemons, "manifest.json"), '{"version":"v1"}');
    const cpa = join(dir, "cli-proxy-api");
    writeFileSync(cpa, "cpa");
    const [entry] = await writeEmbedded({
      out: join(dir, "embed"),
      web: await web(),
      daemonManifest: join(daemons, "manifest.json"),
      cpa: [cpa],
    });
    const log = join(dir, "loaded");
    const record = join(dir, "record.ts");
    writeFileSync(
      record,
      `import { plugin } from "bun";
import { appendFileSync } from "node:fs";
plugin({
  name: "record",
  setup(build) {
    build.onLoad(
      { filter: /[\\\\/]apps[\\\\/](eta|tui)[\\\\/]src[\\\\/].*[.]ts$/ },
      async ({ path }) => {
        appendFileSync(${JSON.stringify(log)}, path + "\\n");
        return { contents: await Bun.file(path).text(), loader: "ts" };
      },
    );
  },
});
`,
    );
    const command = (args: string[]) => [
      process.execPath,
      "--preload",
      record,
      entry!,
      ...args,
    ];
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: join(home, "AppData"),
      XDG_CONFIG_HOME: join(home, "xdg"),
      LANG: "C",
    };
    delete env.LC_ALL;
    delete env.LC_MESSAGES;
    delete env.ETA_HOST_BIN;
    delete env.ETA_TUI_CONFIG;

    /** The output of a run, and the sources of the host and the interface it loaded. */
    const run = (args: string[]) => {
      writeFileSync(log, "");
      const child = Bun.spawnSync(command(args), {
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const loaded = readFileSync(log, "utf8")
        .replaceAll("\\", "/")
        .split("\n")
        .flatMap(
          (path) => /\/apps\/((?:eta|tui)\/src\/.+)$/.exec(path)?.[1] ?? [],
        );
      return {
        status: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
        loaded,
      };
    };
    return { dir, env, command, run };
  }

  it("opens the terminal interface for tui, and loads none of the host", async () => {
    const { run } = await generated();
    const version = run(["tui", "--version"]);
    expect(version.stderr).toBe("");
    expect(version.stdout).toBe("eta dev\n");
    expect(version.status).toBe(0);
    expect(version.loaded).toContain("tui/src/launch.ts");
    // `resources.ts` takes the table of embedded files in every process.
    expect(version.loaded.filter((path) => path.startsWith("eta/"))).toEqual([
      "eta/src/resources.ts",
    ]);

    expect(run(["tui", "--help"]).stdout).toContain("Usage: eta-host tui [");

    const refused = run(["tui", "--frobnicate"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain(
      "eta-host tui: unknown argument --frobnicate",
    );
  }, 120_000);

  it("has the interface start the program it is part of as eta-host", async () => {
    const { dir, env, command } = await generated();
    // The program is Bun here, so what the interface runs as `eta-host running` is this file.
    const cwd = join(dir, "cwd");
    mkdirSync(cwd);
    const asked = join(cwd, "asked");
    writeFileSync(
      join(cwd, "running"),
      `require("node:fs").writeFileSync(${JSON.stringify(asked)}, "");\n`,
    );
    let screen = "";
    const child = Bun.spawn(command(["tui"]), {
      cwd,
      env,
      terminal: {
        cols: 100,
        rows: 30,
        data: (_terminal, data) => {
          screen += new TextDecoder().decode(data);
        },
      },
    });
    try {
      for (let i = 0; i < 600 && !existsSync(asked); i += 1)
        await Bun.sleep(100);
      expect(existsSync(asked), screen).toBe(true);
    } finally {
      child.kill();
      await child.exited;
    }
  }, 120_000);

  it("runs the host otherwise, and loads none of the terminal interface", async () => {
    const { run } = await generated();
    const help = run(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("eta-host tui ");
    expect(help.loaded).toContain("eta/src/main.ts");
    expect(help.loaded.filter((path) => path.startsWith("tui/"))).toEqual([]);
  }, 120_000);
});

describe("a compiled executable", () => {
  /**
   * Compile a program that reports what `resources.ts` says from inside the executable. It unpacks
   * `tool/run` and a compressed file when given a data directory.
   */
  async function compiled(): Promise<string> {
    const dir = await tempDir("eta-compile-");
    const page = await web();
    const tool = join(dir, "run");
    writeFileSync(tool, "#!/bin/sh\necho ran\n");
    const big = "daemon build\n".repeat(200_000);
    const plain = join(dir, "build");
    writeFileSync(plain, big);
    const builtinSkill = join(
      dir,
      "builtin-plugins",
      "eta-platform",
      "skills",
      "artifact-report",
      "SKILL.md",
    );
    const builtinManifest = join(
      dir,
      "builtin-plugins",
      "eta-platform",
      "plugin.json",
    );
    mkdirSync(
      join(dir, "builtin-plugins", "eta-platform", "skills", "artifact-report"),
      {
        recursive: true,
      },
    );
    writeFileSync(builtinManifest, '{"name":"eta-platform"}');
    writeFileSync(builtinSkill, "---\nname: artifact-report\n---\nReport.");
    const builtinFiles = filesIn(
      join(dir, "builtin-plugins"),
      "builtin-plugins",
    );
    const files = [
      ...filesIn(page, "web"),
      ...builtinFiles,
      { name: "tool/run", path: tool },
      // Compressed as the build compresses CLIProxyAPI: the table says what it unpacks to.
      await compressed(plain, "tool", join(dir, "zst")),
    ];
    writeFileSync(
      join(dir, "embedded.ts"),
      embeddedModule(
        files,
        { tool: "cafe", "builtin-plugins": digestOf(builtinFiles) },
        RESOURCES,
      ),
    );
    writeFileSync(
      join(dir, "entry.ts"),
      `import "./embedded.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { builtinPluginsDir, embeddedFiles, resource, resourceNames, unpack } from ${JSON.stringify(RESOURCES)};
const dataDir = process.argv[2];
const builtinRoot = dataDir === undefined ? undefined : await builtinPluginsDir(dataDir);
console.log(JSON.stringify({
  names: resourceNames("web"),
  index: resource("web/index.html"),
  read: readFileSync(resource("web/index.html"), "utf8"),
  file: await Bun.file(resource("web/BUILD")).text(),
  web: Object.keys(embeddedFiles("web") ?? {}),
  run: dataDir === undefined ? undefined : await unpack(dataDir, "tool/run"),
  build: dataDir === undefined ? undefined : await unpack(dataDir, "tool/build.zst"),
  builtinRoot,
  builtinManifest: builtinRoot === undefined ? undefined : readFileSync(join(builtinRoot, "eta-platform", "plugin.json"), "utf8"),
  builtinSkill: builtinRoot === undefined ? undefined : readFileSync(join(builtinRoot, "eta-platform", "skills", "artifact-report", "SKILL.md"), "utf8"),
}));
`,
    );
    const outfile = join(dir, "program");
    const build = Bun.spawnSync(
      [
        process.execPath,
        "build",
        "--compile",
        "--target=bun",
        join(dir, "entry.ts"),
        "--outfile",
        outfile,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(build.stderr.toString()).toBe("");
    expect(build.exitCode).toBe(0);
    return outfile;
  }

  it("finds its files by their original names, and they read back", async () => {
    const program = await compiled();
    // Run from another directory, with nothing beside it to find.
    const run = Bun.spawnSync([program], { cwd: await tempDir() });
    const report = JSON.parse(run.stdout.toString()) as {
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
    expect(report.index).toMatch(
      process.platform === "win32"
        ? /^[A-Z]:\/~BUN\/root\/index-[^/]+\.html$/i
        : /^\/\$bunfs\/root\/index-[^/]+\.html$/,
    );
    expect(report.read).toBe("<title>eta</title>");
    expect(report.file).toBe("b1");
    expect(report.web).toEqual(["BUILD", "assets/app-abc.js", "index.html"]);
  }, 60_000);

  it("unpacks whole files with several processes starting at once", async () => {
    const program = await compiled();
    const dataDir = await tempDir("eta-data-");
    const runs = Array.from({ length: 6 }, () =>
      Bun.spawn([program, dataDir], { stdout: "pipe", stderr: "pipe" }),
    );
    const reports = await Promise.all(
      runs.map(async (run) => {
        const [stdout, stderr, code] = await Promise.all([
          new Response(run.stdout).text(),
          new Response(run.stderr).text(),
          run.exited,
        ]);
        expect(stderr).toBe("");
        expect(code).toBe(0);
        return JSON.parse(stdout) as {
          run: string;
          build: string;
          builtinRoot: string;
          builtinManifest: string;
          builtinSkill: string;
        };
      }),
    );
    const dir = join(dataDir, "unpacked", "tool-cafe");
    for (const report of reports) {
      expect(report.run).toBe(join(dir, "run"));
      expect(report.build).toBe(join(dir, "build"));
      expect(report.builtinRoot).toMatch(
        /unpacked[\\/]builtin-plugins-[0-9a-f]{16}$/,
      );
      expect(report.builtinManifest).toBe('{"name":"eta-platform"}');
      expect(report.builtinSkill).toContain("artifact-report");
    }
    expect(readdirSync(dir).sort()).toEqual(["build", "run"]);
    expect(readFileSync(join(dir, "build"), "utf8")).toBe(
      "daemon build\n".repeat(200_000),
    );
    // The next start finds the compressed file already unpacked and does not write it again.
    const written = statSync(join(dir, "build")).ino;
    expect(Bun.spawnSync([program, dataDir]).exitCode).toBe(0);
    expect(statSync(join(dir, "build")).ino).toBe(written);
    if (process.platform !== "win32") {
      // Windows NTFS has no POSIX executable bit and cannot spawn extensionless #!/bin/sh scripts.
      expect(statSync(join(dir, "run")).mode & 0o777).toBe(0o755);
      expect(Bun.spawnSync([join(dir, "run")]).stdout.toString()).toBe("ran\n");
    } else {
      expect(readFileSync(join(dir, "run"), "utf8")).toContain("echo ran");
    }
  }, 60_000);
});
