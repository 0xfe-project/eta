/**
 * The settings page's file calls (`mcp.servers` / `saveServer` / `deleteServer`): what lands in
 * `~/.eta/mcp.json` and a project's `.mcp.json`, and what is refused. The files are real files in
 * a temp home; the project's path is whatever the test's `projectDirectory` resolves.
 */
import type { McpFileScope } from "@eta/client-contracts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpHost } from "@eta/daemon";
import { McpFileError } from "@eta/mcp";
import { Database } from "bun:sqlite";
import { describe, expect, it, vi } from "vitest";
import { McpService } from "../src/mcp/service";
import { loadSecretKey } from "../src/secret";
import { until } from "./support/client";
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
    const projectDir = await tempDir("eta-mcp-files-project-");
    const { mcp } = await service({
      projectDirectory: (projectId) =>
        projectId === "p1" ? { path: projectDir } : undefined,
    });
    const view = mcp.fileServers(project());
    expect(view.path).toBe(join(projectDir, ".mcp.json"));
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
    const projectDir = await tempDir("eta-mcp-files-project-");
    const { mcp, home } = await service({
      projectDirectory: (projectId) =>
        projectId === "p1" ? { path: projectDir } : undefined,
    });
    const saved = mcp.saveServer(project(), {
      name: "local",
      command: "npx",
      args: ["x"],
    });
    expect(saved.path).toBe(join(projectDir, ".mcp.json"));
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

it("loads the first saved MCP server in an existing Captain session without reconnecting", async () => {
  const cwd = await tempDir("eta-mcp-live-");
  const { mcp, home } = await service({
    projectDirectory: () => ({ path: cwd }),
  });
  const open = (dir: string) =>
    mcp.host.sessionMcp({
      id: dir,
      createdAt: 0,
      cwd: dir,
      agentId: "a1",
    } as never);
  const captain = open(cwd);
  const other = open(home);
  try {
    expect(captain.sink.servers()).toEqual([]);
    const entry = {
      name: "ones",
      command: "bun",
      args: [
        fileURLToPath(
          new URL(
            "../../../packages/eta-mcp/test/fixtures/stdio-server.ts",
            import.meta.url,
          ),
        ),
      ],
      env: {
        FAKE_MCP: JSON.stringify({
          tools: [{ name: "get_issue", description: "Read issue" }],
        }),
      },
    };
    mcp.saveServer(GLOBAL, entry);
    await until(() => captain.sink.search("get_issue").length > 0);
    expect(captain.sink.search("get_issue")).toMatchObject([
      { server: "ones", tool: { name: "get_issue" } },
    ]);
    expect(await captain.sink.load("ones")).toMatchObject([
      { name: "get_issue" },
    ]);
    mcp.saveServer(project(), { ...entry, name: "local" });
    mcp.deleteServer(GLOBAL, "ones");
    expect(captain.sink.servers().map((s) => s.name)).toEqual(["local"]);
    expect(other.sink.servers()).toEqual([]);
  } finally {
    captain.dispose?.();
    other.dispose?.();
    await mcp.close();
  }
});

describe("a saved server, in a new session", () => {
  it("starts the command the form wrote and answers a tools list; the project's file overrides the global one", async () => {
    const projectDir = await tempDir("eta-mcp-files-project-");
    const { mcp, home, dataDir } = await service({
      projectDirectory: (projectId) =>
        projectId === "p1" ? { path: projectDir } : undefined,
    });
    // A real stdio MCP server, reached the way a `command` entry reaches one.
    const server = fileURLToPath(
      new URL(
        "../../../packages/eta-mcp/test/fixtures/stdio-server.ts",
        import.meta.url,
      ),
    );
    const starts = join(projectDir, "starts.log");
    const entry = (toolName: string) => ({
      command: "bun",
      args: [server],
      env: {
        FAKE_MCP: JSON.stringify({
          tools: [{ name: toolName, description: `${toolName} tool` }],
        }),
        FAKE_MCP_STARTS: starts,
      },
    });
    mcp.saveServer(GLOBAL, { name: "shared", ...entry("global-tool") });
    mcp.saveServer(project(), { name: "shared", ...entry("project-tool") });

    const host = new McpHost({
      dataDir,
      home,
      warn: () => undefined,
      manager: { resolvers: false, checkIntervalMs: 0 },
    });
    try {
      // The status page's view (no session directory): the user's file's entry.
      expect(host.inspect("a1").definition("shared")).toMatchObject({
        source: "~/.eta/mcp.json",
        command: "bun",
      });
      // A session in the project's directory reads both files; the project's wins.
      const wiring = host.sessionMcp({
        id: "s1",
        createdAt: 0,
        cwd: projectDir,
        agentId: "a1",
      } as never);
      expect(wiring).toBeDefined();
      const [{ scope }] = host.scopes();
      expect(scope!.definition("shared")).toMatchObject({
        source: ".mcp.json",
      });
      const outcome = await scope!.connect("shared");
      expect(outcome.ok).toBe(true);
      expect(scope!.tools("shared")?.map((t) => t.name)).toEqual([
        "project-tool",
      ]);
      wiring!.dispose?.();
    } finally {
      await host.close();
    }
    // Lazy: nothing started until the session connected, and it started once.
    expect(
      readFileSync(starts, "utf8").split("\n").filter(Boolean),
    ).toHaveLength(1);
  });
});
