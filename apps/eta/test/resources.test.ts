/**
 * The host's own files, from the checkout and from a table: `resource()` in both modes, unpacking
 * to `<dataDir>/unpacked`, and the daemon builds in a directory (`released-builds.test.ts` has a
 * released host's). A table's paths are plain files here; `embed.test.ts` compiles a real
 * executable.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildsIn } from "../src/machines/builds";
import {
  builtinPluginsDir,
  embeddedFiles,
  embedResources,
  resource,
  resourceNames,
  unpack,
  workspaceSkillsDir,
} from "../src/resources";
import { tempDir } from "./support/host";

const mode = (path: string): number => statSync(path).mode & 0o777;

afterEach(() => {
  embedResources(undefined);
});

describe("resource", () => {
  it("is the checkout's file when run from source", async () => {
    const name = "migrations/0001-agents.sql";
    expect(resourceNames("migrations")).toContain(name);
    expect(readFileSync(resource(name), "utf8")).toContain("CREATE TABLE");
    const emptyDataDir = await tempDir("eta-empty-data-");
    const pluginsDir = await builtinPluginsDir(emptyDataDir);
    expect(
      existsSync(
        join(
          pluginsDir,
          "eta-platform",
          "skills",
          "artifact-report",
          "SKILL.md",
        ),
      ),
    ).toBe(true);
    expect(existsSync(join(emptyDataDir, "unpacked"))).toBe(false);
    expect(() => resource("nothing.txt")).toThrow(/no resource/);
  });

  it("unpacks builtin-plugins into <dataDir>/unpacked/builtin-plugins-<digest> when embedded", async () => {
    const carried = await tempDir("eta-builtin-carried-");
    const dataDir = await tempDir("eta-builtin-data-");
    const manifestSrc = join(carried, "plugin.json");
    const skillSrc = join(carried, "SKILL.md");
    writeFileSync(manifestSrc, '{"name":"eta-platform"}');
    writeFileSync(skillSrc, "---\nname: artifact-report\n---\nReport.");
    embedResources({
      files: {
        "builtin-plugins/eta-platform/plugin.json": manifestSrc,
        "builtin-plugins/eta-platform/skills/artifact-report/SKILL.md":
          skillSrc,
      },
      digests: { "builtin-plugins": "deadbeef12345678" },
    });
    const root = await builtinPluginsDir(dataDir);
    expect(root).toBe(
      join(dataDir, "unpacked", "builtin-plugins-deadbeef12345678"),
    );
    expect(
      readFileSync(join(root, "eta-platform", "plugin.json"), "utf8"),
    ).toBe('{"name":"eta-platform"}');
    expect(
      readFileSync(
        join(root, "eta-platform", "skills", "artifact-report", "SKILL.md"),
        "utf8",
      ),
    ).toContain("artifact-report");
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
      expect(Bun.spawnSync([target]).stdout.toString()).toBe("ok\n");
    }
  });

  it("leaves a file that is already there alone", async () => {
    const { dataDir, target } = await tool();
    await unpack(dataDir, "tool/run");
    const before = statSync(target).mtimeMs;
    await Bun.sleep(5);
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

    await Bun.sleep(5);
    writeFileSync(join(dir, "manifest.json"), manifest("v2"));
    expect(builds.version()).toBe("v2");

    await rm(join(dir, "manifest.json"));
    expect(builds.version()).toBeUndefined();
  });
});

describe("workspaceSkillsDir", () => {
  it("returns undefined when an embedded table omits workspace-skills", async () => {
    const dir = await tempDir("eta-carried-");
    const dataDir = await tempDir("eta-data-");
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>eta</title>");
    embedResources({
      files: { "web/index.html": join(dir, "index.html") },
      digests: {},
    });
    expect(await workspaceSkillsDir(dataDir)).toBeUndefined();
  });

  it("unpacks embedded workspace-skills and returns the unpacked root", async () => {
    const dir = await tempDir("eta-carried-");
    const dataDir = await tempDir("eta-data-");
    writeFileSync(
      join(dir, "SKILL.md"),
      "---\nname: develop-in-layerfs\n---\n",
    );
    embedResources({
      files: {
        "workspace-skills/layerfs/develop-in-layerfs/SKILL.md": join(
          dir,
          "SKILL.md",
        ),
      },
      digests: { "workspace-skills": "testws0001" },
    });
    const root = await workspaceSkillsDir(dataDir);
    const expectedRoot = join(
      dataDir,
      "unpacked",
      "workspace-skills-testws0001",
    );
    expect(root).toBe(expectedRoot);
    expect(
      readFileSync(
        join(expectedRoot, "layerfs", "develop-in-layerfs", "SKILL.md"),
        "utf8",
      ),
    ).toContain("name: develop-in-layerfs");
  });
});
