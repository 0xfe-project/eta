import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** The repository root, from this file's directory. */
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** Both builds know the default host, but only a selector-aware build can find or start B. */
const standInHost = String.raw`
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
const home = process.env.HOME;
const args = process.argv.slice(2);
appendFileSync(join(home, "calls"), JSON.stringify(args) + "\n");
const selected = args[0] === "--data-dir";
if (selected && process.env.LEGACY_HOST) process.exit(2);
if (selected) args.splice(0, 2);
if (args[0] === "running") {
  const port = selected ? 45002 : 45001;
  console.log(process.env.ALREADY_RUNNING ? JSON.stringify({ address: "http://127.0.0.1:" + port }) : null);
  process.exit(0);
}
const lines = Object.entries(process.env).map(([k, v]) => k + "=" + v).join("\n");
writeFileSync(join(home, ".host-environment"), lines);
renameSync(join(home, ".host-environment"), join(home, "host-environment.txt"));
console.log(JSON.stringify({port: selected ? 45002 : 45001}));
const parent = process.ppid;
setInterval(() => {
  try { process.kill(parent, 0); } catch { process.exit(0); }
}, 100).unref();
setTimeout(() => process.exit(0), 30_000);
`;

const started = (record: string): Map<string, string> =>
  new Map(
    record
      .split("\n")
      .filter((line) => line.includes("="))
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1),
      ]),
  );

let stubDir: string | undefined;
let stubExe: string | undefined;

beforeAll(async () => {
  if (process.platform !== "win32") return;
  stubDir = await mkdtemp(join(tmpdir(), "eta-bootstrap-stub-"));
  const src = join(stubDir, "stand-in-host.ts");
  stubExe = join(stubDir, "eta-host.exe");
  await writeFile(src, standInHost);
  const built = Bun.spawnSync(
    [process.execPath, "build", "--compile", src, "--outfile", stubExe],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (built.exitCode !== 0) {
    throw new Error(
      `failed to compile Windows stand-in host: ${built.stderr.toString()}`,
    );
  }
}, 60_000);

async function removeWithRetry(dir: string): Promise<void> {
  const retryable = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        process.platform !== "win32" ||
        !code ||
        !retryable.has(code) ||
        attempt >= 30
      ) {
        throw error;
      }
      await Bun.sleep(100);
    }
  }
}

afterAll(async () => {
  if (stubDir) {
    await removeWithRetry(stubDir);
  }
});

async function launch({
  names,
}: {
  names?: Record<string, string>;
} = {}): Promise<{
  home: string;
  environment: () => Promise<Map<string, string> | undefined>;
  account: () => Promise<string>;
  exited: Promise<number>;
  calls: () => Promise<string[][]>;
  stop: () => Promise<void>;
}> {
  const home = await mkdtemp(join(tmpdir(), "eta-bootstrap-"));
  const dir = join(home, ".eta", "desktop", "host");
  await mkdir(dir, { recursive: true });
  if (process.platform === "win32") {
    await copyFile(stubExe!, join(dir, "eta-host.exe"));
  } else {
    const host = join(dir, "eta-host");
    await writeFile(`${host}.ts`, standInHost);
    await writeFile(
      host,
      `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' "$0.ts" "$@"\n`,
    );
    await chmod(host, 0o755);
  }
  // Kept, not discarded: when the host never records its environment, these say why.
  const said = join(home, "bootstrap.out");
  const complained = join(home, "bootstrap.err");

  // What launchd hands an app opened from the Dock: only HOME. `names` is the other case — an app
  // that was started with a user environment, complete or with a hole in it.
  const { PATH, SystemRoot, TEMP, TMP } = process.env;
  const winEnv: Record<string, string | undefined> =
    process.platform === "win32"
      ? { USERPROFILE: home, SystemRoot, TEMP, TMP }
      : {};
  const child = Bun.spawn(
    [process.execPath, join(root, "scripts", "nsh-host-bootstrap.ts"), "0.1.0"],
    {
      cwd: root,
      env: { HOME: home, PATH, ...winEnv, ...names },
      stdin: "ignore",
      stdout: Bun.file(said),
      stderr: Bun.file(complained),
    },
  );

  return {
    home,
    exited: child.exited,
    calls: async () =>
      (await readFile(join(home, "calls"), "utf8"))
        .trimEnd()
        .split("\n")
        .map((line) => JSON.parse(line) as string[]),
    environment: async () => {
      const path = join(home, "host-environment.txt");
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const text = await readFile(path, "utf8").catch(() => undefined);
        if (text !== undefined) return started(text);
        if (child.exitCode !== null) break;
        await Bun.sleep(50);
      }
      return undefined;
    },
    /** What the launcher said, for the message of a test that timed out waiting on it. */
    account: async () => {
      const out = await readFile(said, "utf8").catch(() => "");
      const err = await readFile(complained, "utf8").catch(() => "");
      return `stdout: ${out.trim() || "(nothing)"}\nstderr: ${err.trim() || "(nothing)"}`;
    },
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await child.exited;
      await removeWithRetry(home);
    },
  };
}

describe("the launcher the packaged app runs", () => {
  const relative = join("Library", "Application Support", "Eta", "Jo's team");
  const selected = ["--data-dir", resolve(root, relative)];
  it.each(["running", "stopped"])(
    "refuses a legacy host while A is %s instead of opening or starting A",
    async (state) => {
      const launcher = await launch({
        names: {
          ETA_DATA_DIR: relative,
          LEGACY_HOST: "1",
          ...(state === "running" ? { ALREADY_RUNNING: "1" } : {}),
        },
      });
      try {
        expect(await launcher.exited).toBe(1);
        expect(await launcher.account()).toContain("supports --data-dir");
        expect(await launcher.calls()).toEqual([
          [...selected, "running", "--connection"],
        ]);
      } finally {
        await launcher.stop();
      }
    },
  );

  it.each([true, false])(
    "opens the running host for an explicit selector: %s",
    async (explicit) => {
      const launcher = await launch({
        names: {
          ALREADY_RUNNING: "1",
          ...(explicit ? { ETA_DATA_DIR: relative } : { LEGACY_HOST: "1" }),
        },
      });
      try {
        expect(await launcher.exited).toBe(0);
        expect(await launcher.account()).toContain(
          `http://127.0.0.1:${explicit ? "45002" : "45001"}`,
        );
        expect(await launcher.calls()).toEqual([
          [...(explicit ? selected : []), "running", "--connection"],
        ]);
      } finally {
        await launcher.stop();
      }
    },
  );

  it("starts a stopped B with its absolute selector despite changing the host's cwd", async () => {
    const launcher = await launch({ names: { ETA_DATA_DIR: relative } });
    try {
      expect((await launcher.environment())?.get("ETA_DATA_DIR")).toBe(
        selected[1],
      );
      expect(await launcher.calls()).toEqual([
        [...selected, "running", "--connection"],
        [...selected, "--host", "127.0.0.1", "--port", "0"],
      ]);
    } finally {
      await launcher.stop();
    }
  }, 60_000);

  it("starts the host with the user names macOS left out", async () => {
    const launcher = await launch();
    try {
      const env = await launcher.environment();
      expect(
        env,
        `the host was never started — ${await launcher.account()}`,
      ).toBeDefined();
      // HOME reaches the host untouched: it is where the host keeps ~/.eta.
      expect(env?.get("HOME")).toBe(launcher.home);
      if (process.platform !== "darwin") {
        expect(env?.get("USER")).toBeUndefined();
        expect(env?.get("LOGNAME")).toBeUndefined();
        return;
      }
      const account = Bun.spawnSync(["/usr/bin/id", "-un"]).stdout.toString();
      expect(env?.get("USER")).toBe(account.trim());
      expect(env?.get("LOGNAME")).toBe(account.trim());
      expect(
        env?.get("PATH")?.startsWith(join(launcher.home, ".local", "bin")),
      ).toBe(true);
    } finally {
      await launcher.stop();
    }
  }, 60_000);

  it("passes the names the app already has through unchanged", async () => {
    const launcher = await launch({
      names: { USER: "someone-else", LOGNAME: "someone-else" },
    });
    try {
      const env = await launcher.environment();
      expect(
        env,
        `the host was never started — ${await launcher.account()}`,
      ).toBeDefined();
      expect(env?.get("USER")).toBe("someone-else");
      expect(env?.get("LOGNAME")).toBe("someone-else");
      expect(env?.get("HOME")).toBe(launcher.home);
    } finally {
      await launcher.stop();
    }
  }, 60_000);

  it("fills a name that is there but empty, and leaves the other alone", async () => {
    const launcher = await launch({
      names: { USER: "", LOGNAME: "someone-else" },
    });
    try {
      const env = await launcher.environment();
      expect(
        env,
        `the host was never started — ${await launcher.account()}`,
      ).toBeDefined();
      expect(env?.get("LOGNAME")).toBe("someone-else");
      if (process.platform !== "darwin") {
        // Nothing invented where the platform never loses the name.
        expect(env?.get("USER") ?? "").toBe("");
        return;
      }
      const account = Bun.spawnSync(["/usr/bin/id", "-un"]).stdout.toString();
      expect(env?.get("USER")).toBe(account.trim());
    } finally {
      await launcher.stop();
    }
  }, 60_000);
});
