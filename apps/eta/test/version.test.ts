/** The host as a program: CLI entrypoint smoke checks plus fast in-process flag/usage/error validation. */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { MIN_DESKTOP } from "@eta/client-contracts/desktop";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseFailure, RUN_OPTIONS, USAGE } from "../src/cli";
import { upgradeCommand } from "../src/upgrade/command";
import { VERSION_JSON } from "../src/version";
import { tempDir } from "./support/host";

const MAIN = fileURLToPath(new URL("../src/main.ts", import.meta.url));

const host = (args: string[], home: string) =>
  spawnSync(process.execPath, [MAIN, ...args], {
    encoding: "utf8",
    env: { ...process.env, HOME: home },
    timeout: 30_000,
  });

afterEach(() => {
  vi.restoreAllMocks();
});

function captureConsole() {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args) => {
    out.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args) => {
    err.push(args.map(String).join(" "));
  });
  return {
    stdout: () => out.join("\n"),
    stderr: () => err.join("\n"),
  };
}

describe("eta-host CLI entrypoint smoke", () => {
  it("--version names the build and leaves the data directory alone", async () => {
    const home = await tempDir("eta-version-");
    const run = host(["--version"], home);
    expect(run.stdout.trim()).toBe("eta-host dev");
    expect(run.status).toBe(0);
    expect(existsSync(join(home, ".eta"))).toBe(false);
  });

  it("install-service --help prints usage without installing anything", async () => {
    const home = await tempDir("eta-help-");
    const run = host(["install-service", "--help"], home);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Usage:");
    expect(existsSync(join(home, ".config"))).toBe(false);
  });

  it("--migrations lists migrations and leaves the data directory alone", async () => {
    const home = await tempDir("eta-migrations-");
    const run = host(["--migrations"], home);
    expect(run.status).toBe(0);
    expect(run.stdout.split("\n")[0]).toMatch(/^0001-/);
    expect(existsSync(join(home, ".eta"))).toBe(false);
  });
});

describe("in-process CLI options, usage, version JSON and upgrade validation", () => {
  it("exposes VERSION_JSON with the required desktop app version", () => {
    expect(JSON.parse(VERSION_JSON)).toEqual({
      version: "dev",
      commit: "",
      minDesktop: MIN_DESKTOP,
    });
  });

  it.each(["--help", "-h"])(
    "%s parses help flag and USAGE omits deprecated github flags",
    (flag) => {
      const parsed = parseArgs({
        args: [flag],
        options: RUN_OPTIONS,
        strict: true,
      });
      expect(parsed.values.help).toBe(true);
      expect(USAGE).toContain("eta-host upgrade [version]");
      expect(USAGE).toMatch(/^ {2}eta-host tui /m);
      expect(USAGE).toContain("--tunnel");
      expect(USAGE).toContain("--tunnel-token");
      expect(USAGE).not.toContain("github");
    },
  );

  it.each([["--github"], ["--no-github"]])(
    "%s is still accepted alongside --version for backwards compatibility",
    (flag) => {
      const parsed = parseArgs({
        args: [flag, "--version"],
        options: RUN_OPTIONS,
        strict: true,
      });
      expect(parsed.values.version).toBe(true);
    },
  );

  it.each([
    [["--nope"], "Unknown option '--nope'"],
    [["nope"], "Unexpected argument 'nope'"],
    [["--port"], "--port"],
  ])(
    "formats run option error %j cleanly without ERR_PARSE_ARGS",
    (args, message) => {
      let thrown: unknown;
      try {
        parseArgs({
          args,
          options: RUN_OPTIONS,
          allowPositionals: false,
          strict: true,
        });
      } catch (error) {
        thrown = error;
      }
      const formatted = parseFailure(thrown);
      expect(formatted).toContain(message);
      expect(formatted).not.toContain("ERR_PARSE_ARGS");
      expect(formatted).not.toContain("    at ");
    },
  );

  it("upgrade --help explains backups and release configuration", async () => {
    const logs = captureConsole();
    const code = await upgradeCommand(["--help"]);
    expect(code).toBe(0);
    expect(logs.stdout()).toContain("~/.eta/backups");
    expect(logs.stdout()).toContain("--force");
    expect(logs.stdout()).toContain("--repo");
    expect(logs.stdout()).toContain("this build follows: 0xfe-project/eta");
    expect(logs.stdout()).toContain("ETA_RELEASES_TOKEN");
  });

  it.each(["nothing", "https://me:s3cret@ghe.corp/api/v3/repos/o/r"])(
    "upgrade refuses --repo %s before making network requests",
    async (repo) => {
      const logs = captureConsole();
      const code = await upgradeCommand(["--repo", repo, "--check"]);
      expect(code).toBe(2);
      expect(logs.stderr()).toContain("--repo");
      expect(logs.stderr()).not.toContain("s3cret");
    },
  );

  it.each([
    [["--nope"], "Unknown option '--nope'"],
    [["1", "2"], "one version at a time"],
    [["latest"], "not a version: latest"],
    [["--wait", "soon"], "--wait: not a number"],
  ])(
    "upgrade rejects %j with usage on stderr and exit 2",
    async (args, error) => {
      const logs = captureConsole();
      const code = await upgradeCommand(args);
      expect(code).toBe(2);
      expect(logs.stdout()).toBe("");
      expect(logs.stderr()).toContain(error);
      expect(logs.stderr()).toContain("Usage:");
      expect(logs.stderr()).not.toContain("ERR_PARSE_ARGS");
      expect(logs.stderr()).not.toContain("    at ");
    },
  );

  it("does not upgrade a host that runs from source", async () => {
    const logs = captureConsole();
    const code = await upgradeCommand([]);
    expect(code).toBe(1);
    expect(logs.stderr()).toContain("runs from source");
  });
});
