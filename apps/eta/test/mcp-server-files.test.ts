/**
 * The settings page's file calls (`mcp.servers` / `saveServer` / `deleteServer`): what lands in
 * `~/.eta/mcp.json` and a project's `.mcp.json`, and what is refused. The files are real files in
 * a temp home; the project's path is whatever the test's `projectDirectory` resolves.
 */
import type { McpFileScope } from "@eta/client-contracts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpFileError } from "@eta/mcp";
import { Database } from "bun:sqlite";
import { describe, expect, it, vi } from "vitest";
import { McpService } from "../src/mcp/service";
import { loadSecretKey } from "../src/secret";
import { tempDir } from "./support/host";

const GLOBAL: McpFileScope = { kind: "global" };
const project = (projectId = "p1"): McpFileScope => ({
  kind: "project",
  projectId,
});

async function service(options?: {
  projectDirectory?: (projectId: string) => { path: string } | undefined;
}) {
  const dataDir = await tempDir("eta-mcp-files-");
  const home = join(dataDir, "home");
  mkdirSync(home);
  const changed = vi.fn();
  const mcp = new McpService({
    db: new Database(":memory:"),
    key: loadSecretKey(dataDir),
    dataDir,
    home,
    agents: () => [{ id: "a1", name: "Agent One" }],
    changed,
    warn: () => {},
    ...options,
  });
  return { mcp, changed, home, dataDir };
}

describe("mcp.servers", () => {
  it("reads nothing from a file that is not there yet", async () => {
    const { mcp, home } = await service();
    expect(mcp.fileServers(GLOBAL)).toEqual({
      path: join(home, ".eta", "mcp.json"),
      servers: [],
    });
  });

  it("reads a project's file where the host resolves it", async () => {
    const { mcp } = await service({
      projectDirectory: (projectId) =>
        projectId === "p1" ? { path: "/tmp/eta-project" } : undefined,
    });
    const view = mcp.fileServers(project());
    expect(view.path).toBe("/tmp/eta-project/.mcp.json");
  });

  it("refuses a project that is not on this machine", async () => {
    const { mcp } = await service({
      projectDirectory: () => undefined,
    });
    expect(() => mcp.fileServers(project("p-other"))).toThrow(
      "no such project on this machine",
    );
    const none = await service();
    expect(() => none.mcp.fileServers(project())).toThrow(
      "no such project on this machine",
    );
  });
});

describe("mcp.saveServer", () => {
  it("writes the entry the way a hand-written file would read, and says it changed", async () => {
    const { mcp, changed, home } = await service();
    const saved = mcp.saveServer(GLOBAL, {
      name: "demo",
      command: "npx",
      args: ["-y", "demo"],
      env: { KEY: "value" },
    });
    expect(saved.path).toBe(join(home, ".eta", "mcp.json"));
    expect(changed).toHaveBeenCalled();
    expect(JSON.parse(readFileSync(saved.path, "utf8"))).toEqual({
      mcpServers: {
        demo: { command: "npx", args: ["-y", "demo"], env: { KEY: "value" } },
      },
    });
    expect(
      mcp
        .fileServers(GLOBAL)
        .servers.map(({ name, ...entry }) => ({ name, ...entry })),
    ).toEqual([
      {
        name: "demo",
        command: "npx",
        args: ["-y", "demo"],
        env: { KEY: "value" },
      },
    ]);
  });

  it("keeps what the entry does not name, and renames with previousName", async () => {
    const { mcp, home } = await service();
    // A hand-written entry with fields the form does not know.
    const path = join(home, ".eta", "mcp.json");
    mkdirSync(join(home, ".eta"), { recursive: true });
    writeFileSync(
      path,
      JSON.stringify({
        mcpServers: {
          demo: {
            command: "npx",
            args: ["old"],
            lifecycle: "keep-alive",
            someFutureField: 1,
          },
        },
      }),
    );
    mcp.saveServer(
      GLOBAL,
      { name: "demo", command: "node", args: ["demo.js"] },
      "demo",
    );
    expect(mcp.fileServers(GLOBAL).servers).toEqual([
      {
        name: "demo",
        command: "node",
        args: ["demo.js"],
        lifecycle: "keep-alive",
      },
    ]);
    // The field the reader ignores is still in the file: nothing was dropped to save.
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.mcpServers.demo.someFutureField).toBe(1);
    expect(onDisk.mcpServers.demo.args).toEqual(["demo.js"]);
  });

  it("writes a project scope beside its project", async () => {
    const { mcp, home } = await service({
      projectDirectory: (projectId) =>
        projectId === "p1" ? { path: "/tmp/eta-project" } : undefined,
    });
    const saved = mcp.saveServer(project(), {
      name: "local",
      command: "npx",
      args: ["x"],
    });
    expect(saved.path).toBe("/tmp/eta-project/.mcp.json");
    expect(JSON.parse(readFileSync(saved.path, "utf8"))).toEqual({
      mcpServers: { local: { command: "npx", args: ["x"] } },
    });
    // The user's file is untouched by a project save.
    expect(() =>
      readFileSync(join(home, ".eta", "mcp.json"), "utf8"),
    ).toThrow();
  });

  it("refuses an entry that does not hold up, and writes nothing", async () => {
    const { mcp, home } = await service();
    expect(() => mcp.saveServer(GLOBAL, { name: "demo" })).toThrow(
      'needs a "url" or a "command"',
    );
    expect(() =>
      mcp.saveServer(GLOBAL, { name: "plugin:studio", command: "npx" }),
    ).toThrow('cannot start with "plugin:"');
    expect(() => mcp.saveServer(GLOBAL, { command: "npx" })).toThrow(
      "the name is empty",
    );
    expect(() =>
      mcp.saveServer(GLOBAL, { name: "demo", command: "npx" }, "missing"),
    ).toThrow("There is no server named");
    // Nothing landed anywhere.
    expect(() =>
      readFileSync(join(home, ".eta", "mcp.json"), "utf8"),
    ).toThrow();
  });

  it("refuses to change a file that cannot be read whole", async () => {
    const { mcp, home } = await service();
    const path = join(home, ".eta", "mcp.json");
    mkdirSync(join(home, ".eta"), { recursive: true });
    writeFileSync(path, "{ not json");
    expect(() => mcp.saveServer(GLOBAL, { name: "a", command: "npx" })).toThrow(
      McpFileError,
    );
    expect(() => mcp.deleteServer(GLOBAL, "a")).toThrow(McpFileError);
    expect(readFileSync(path, "utf8")).toBe("{ not json");
  });
});

describe("mcp.deleteServer", () => {
  it("takes the named server out and keeps the rest", async () => {
    const { mcp } = await service();
    mcp.saveServer(GLOBAL, { name: "gone", command: "npx" });
    mcp.saveServer(GLOBAL, { name: "kept", url: "https://kept.example.com" });
    const removed = mcp.deleteServer(GLOBAL, "gone");
    expect(mcp.fileServers(GLOBAL).servers.map(({ name }) => name)).toEqual([
      "kept",
    ]);
    expect(removed.path.endsWith("mcp.json")).toBe(true);
    expect(() => mcp.deleteServer(GLOBAL, "gone")).toThrow(
      "There is no server named",
    );
  });
});
