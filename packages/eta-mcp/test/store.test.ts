import type { McpServerEntry } from "../src/types";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseMcpServers } from "../src/config";
import {
  checkServerEntry,
  checkServerName,
  globalMcpPath,
  McpFileError,
  McpServersFile,
  projectMcpPath,
  removeServer,
  upsertServer,
} from "../src/store";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmRf(dir);
});

function rmRf(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

function tempFile(name = "mcp.json"): string {
  const dir = mkdtempSync(join(tmpdir(), "eta-mcp-store-"));
  dirs.push(dir);
  return join(dir, name);
}

function servers(file: unknown): Record<string, unknown> {
  const map = (file as { mcpServers?: unknown }).mcpServers;
  expect(map).toBeTypeOf("object");
  return map as Record<string, unknown>;
}

const commandServer: McpServerEntry = {
  command: "npx",
  args: ["-y", "server"],
  env: { KEY: "value" },
};

describe("checkServerName", () => {
  it("trims and accepts an ordinary name", () => {
    expect(checkServerName("  my-server ")).toBe("my-server");
    expect(checkServerName("中文服务器")).toBe("中文服务器");
  });

  it("refuses the empty, the too long, control characters and the plugin prefix", () => {
    expect(() => checkServerName("   ")).toThrow("the name is empty");
    expect(() => checkServerName("a".repeat(129))).toThrow("longer than 128");
    expect(() => checkServerName("bad\u0000name")).toThrow(
      "control characters",
    );
    expect(() => checkServerName("plugin:studio")).toThrow(
      'cannot start with "plugin:"',
    );
  });
});

describe("checkServerEntry", () => {
  it("takes a command entry with its args and env", () => {
    expect(
      checkServerEntry({
        command: " npx ",
        args: ["-y", "server"],
        env: { KEY: "value" },
        disabled: false,
      }),
    ).toEqual({
      command: "npx",
      args: ["-y", "server"],
      env: { KEY: "value" },
    });
  });

  it("takes an http url entry and refuses the rest of the schemes", () => {
    expect(checkServerEntry({ url: " https://example.com/mcp " })).toEqual({
      url: "https://example.com/mcp",
    });
    expect(() => checkServerEntry({ url: "ftp://example.com" })).toThrow(
      "http(s)",
    );
    expect(() => checkServerEntry({ url: "not an address" })).toThrow(
      "is not an address",
    );
  });

  it("refuses no transport, both transports, and the mistyped fields", () => {
    expect(() => checkServerEntry({})).toThrow('needs a "url" or a "command"');
    expect(() =>
      checkServerEntry({ command: "npx", url: "https://example.com" }),
    ).toThrow("not both");
    expect(() => checkServerEntry({ command: "npx", args: "no" })).toThrow(
      "args is a list of strings",
    );
    // An env on a url entry is nothing the form says: ignored, not kept.
    expect(checkServerEntry({ url: "https://x", env: { A: "1" } })).toEqual({
      url: "https://x",
    });
    expect(() =>
      checkServerEntry({ url: "https://x", disabled: "yes" }),
    ).toThrow("disabled is true or false");
    expect(() => checkServerEntry("npx")).toThrow("an MCP server is an object");
  });
});

describe("upsertServer", () => {
  it("adds to an empty file as mcpServers", () => {
    const file = upsertServer(undefined, "a", commandServer);
    expect(file).toEqual({
      mcpServers: {
        a: { command: "npx", args: ["-y", "server"], env: { KEY: "value" } },
      },
    });
    expect(Object.keys(parseMcpServers(file).servers)).toEqual(["a"]);
  });

  it("keeps the other entries and the unknown fields of the file", () => {
    const before = {
      mcpServers: { kept: { url: "https://kept" } },
      futureField: { anything: true },
    };
    const file = upsertServer(before, "a", commandServer);
    expect(file.futureField).toEqual({ anything: true });
    expect(servers(file).kept).toEqual({ url: "https://kept" });
  });

  it("changes a server in place, keeping the fields the form does not know", () => {
    const before = {
      mcpServers: {
        a: {
          command: "npx",
          args: ["old"],
          lifecycle: "keep-alive",
          includeTools: ["one"],
          someFutureField: 1,
        },
      },
    };
    const file = upsertServer(before, "a", { command: "node", args: ["new"] });
    expect(servers(file).a).toEqual({
      command: "node",
      args: ["new"],
      lifecycle: "keep-alive",
      includeTools: ["one"],
      someFutureField: 1,
    });
  });

  it("clears the form's fields when they are emptied, and disabled when unticked", () => {
    const before = {
      mcpServers: {
        a: { command: "npx", args: ["old"], env: { K: "v" }, disabled: true },
      },
    };
    const file = upsertServer(before, "a", { command: "npx" });
    expect(servers(file).a).toEqual({ command: "npx" });
  });

  it("drops the other transport's fields when the transport changes", () => {
    const fromCommand = upsertServer(
      {
        mcpServers: {
          a: {
            command: "npx",
            args: ["x"],
            env: { K: "v" },
            cwd: "/tmp",
            inheritEnv: true,
          },
        },
      },
      "a",
      { url: "https://example.com/mcp" },
    );
    expect(servers(fromCommand).a).toEqual({ url: "https://example.com/mcp" });
    const back = upsertServer(fromCommand, "a", commandServer);
    expect(servers(back).a).toEqual({
      command: "npx",
      args: ["-y", "server"],
      env: { KEY: "value" },
    });
  });

  it("keeps url-side extras (headers, auth) when the transport stays", () => {
    const before = {
      mcpServers: {
        a: {
          url: "https://old.example.com",
          headers: { Authorization: "x" },
          auth: "oauth",
        },
      },
    };
    const file = upsertServer(before, "a", { url: "https://new.example.com" });
    expect(servers(file).a).toEqual({
      url: "https://new.example.com",
      headers: { Authorization: "x" },
      auth: "oauth",
    });
  });

  it("renames, refusing a name another entry already has", () => {
    const before = {
      mcpServers: { old: commandServer, taken: { url: "https://taken" } },
    };
    const file = upsertServer(before, "new", commandServer, "old");
    expect(servers(file).new).toEqual(commandServer);
    expect(servers(file).old).toBeUndefined();
    expect(servers(file).taken).toEqual({ url: "https://taken" });
    expect(() =>
      upsertServer(
        {
          mcpServers: { taken: { url: "https://taken" }, other: commandServer },
        },
        "taken",
        commandServer,
        "other",
      ),
    ).toThrow("already has a server with that name");
    expect(() =>
      upsertServer(before, "fresh", commandServer, "missing"),
    ).toThrow("There is no server named");
  });

  it("overwrites a same-named entry when no previousName is given (add onto existing edits it)", () => {
    const before = {
      mcpServers: { a: { command: "npx", lifecycle: "keep-alive" } },
    };
    const file = upsertServer(before, "a", { url: "https://example.com" });
    // A transport change drops the command's fields; what serves either transport stays.
    expect(servers(file).a).toEqual({
      url: "https://example.com",
      lifecycle: "keep-alive",
    });
  });

  it("nests a bare map of servers so its entries stay visible", () => {
    const bare = { old: { command: "npx" } };
    const file = upsertServer(bare, "a", commandServer);
    expect(file).toEqual({
      mcpServers: { old: { command: "npx" }, a: commandServer },
    });
  });

  it("refuses a file that mixes servers and settings at the top level", () => {
    expect(() =>
      upsertServer({ version: 1, a: commandServer }, "b", commandServer),
    ).toThrow("mixes servers and settings");
    expect(() =>
      upsertServer({ mcpServers: "no" }, "a", commandServer),
    ).toThrow('the "mcpServers" field is not an object');
  });
});

describe("removeServer", () => {
  it("takes the named server out and keeps the rest", () => {
    const before = {
      mcpServers: { gone: commandServer, kept: { url: "https://kept" } },
    };
    const file = removeServer(before, " gone ");
    expect(file).toEqual({ mcpServers: { kept: { url: "https://kept" } } });
    expect(() => removeServer(before, "missing")).toThrow(
      "There is no server named",
    );
  });
});

describe("mcpServersFile", () => {
  it("reads nothing from a missing file, and saves into it", () => {
    const path = tempFile();
    const file = new McpServersFile(path);
    expect(file.read()).toBeUndefined();
    expect(file.servers()).toEqual([]);
    file.save("a", commandServer);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      mcpServers: { a: commandServer },
    });
    expect(file.servers().map(({ name }) => name)).toEqual(["a"]);
  });

  it("changes, renames and removes, then reads back", () => {
    const path = tempFile();
    const file = new McpServersFile(path);
    file.save("a", commandServer);
    file.save("a", { url: "https://example.com" }, "a");
    file.save("b", commandServer);
    file.remove("a");
    expect(file.servers().map(({ name }) => name)).toEqual(["b"]);
  });

  it("refuses to write over a file that cannot be read whole", () => {
    const path = tempFile();
    writeFileSync(path, "{ not json");
    const file = new McpServersFile(path);
    expect(() => file.save("a", commandServer)).toThrow(McpFileError);
    expect(() => file.remove("a")).toThrow(McpFileError);
    expect(() => file.servers()).toThrow(McpFileError);
    // The broken file is untouched.
    expect(readFileSync(path, "utf8")).toBe("{ not json");
    expect(() => file.save("a", commandServer)).toThrow(/Fix the file by hand/);
  });

  it("refuses a file that is not an object", () => {
    const path = tempFile();
    writeFileSync(path, "[1, 2]");
    const file = new McpServersFile(path);
    expect(() => file.save("a", commandServer)).toThrow(
      "is not an object of servers",
    );
  });

  it("reports a malformed entry through the reader, not through the save", () => {
    const path = tempFile();
    writeFileSync(
      path,
      JSON.stringify({ mcpServers: { broken: {}, good: commandServer } }),
    );
    const file = new McpServersFile(path);
    expect(file.servers().map(({ name }) => name)).toEqual(["good"]);
    // A save keeps the malformed entry as it is: fixing it is not this call's business.
    file.save("c", commandServer);
    expect(file.servers().map(({ name }) => name)).toEqual(["good", "c"]);
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.mcpServers.broken).toEqual({});
  });

  it("cleans up its unique temporary file when rename fails", () => {
    const path = tempFile();
    // Turning the target path into a directory forces renameSync to fail.
    mkdirSync(path);
    const file = new McpServersFile(path);
    expect(() => file.write({ mcpServers: { a: commandServer } })).toThrow();
    expect(
      readdirSync(dirname(path)).filter((name) => name.endsWith(".tmp")),
    ).toEqual([]);
  });
});

describe("paths", () => {
  it("puts the global file under ~/.eta and the project's beside the project", () => {
    const home = join("/home", "user");
    const project = join(home, "dev", "eta");
    expect(globalMcpPath(home)).toBe(join(home, ".eta", "mcp.json"));
    expect(projectMcpPath(project)).toBe(join(project, ".mcp.json"));
  });
});
