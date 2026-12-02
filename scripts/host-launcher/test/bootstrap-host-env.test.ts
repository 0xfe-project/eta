import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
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
import { dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "xmas:test";

/** The repository root, from this file's directory. */
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** A host that records the environment it was started with, then says it is ready. */
const standInHost = `#!/bin/sh
case "$*" in
  *running*) echo null; exit 0 ;;
esac
echo $$ > "$HOME/host.pid"
# Written beside the name and moved into place: the test polls for that name, so it must never see
# a half-written file.
env > "$HOME/.host-environment"
mv "$HOME/.host-environment" "$HOME/host-environment.txt"
echo '{"port":45999}'
exec sleep 30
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
  await writeFile(
    src,
    `import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

if (process.argv.slice(2).some((arg) => arg.includes("running"))) {
  process.stdout.write("null\\n");
  process.exit(0);
}

const home = process.env.HOME ?? "";
const tmp = join(home, ".host-environment");
const finalPath = join(home, "host-environment.txt");
const lines = Object.entries(process.env)
  .map(([key, value]) => \`\${key}=\${value ?? ""}\`)
  .join("\\n");
writeFileSync(tmp, \`\${lines}\\n\`);
renameSync(tmp, finalPath);
process.stdout.write('{"port":45999}\\n');

const parent = process.ppid;
const watch = setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch {
    clearInterval(watch);
    process.exit(0);
  }
}, 100);
watch.unref();
setTimeout(() => process.exit(0), 30_000);
`,
  );
  const built = spawnSync(
    process.execPath,
    ["build", "--compile", src, "--outfile", stubExe],
    { encoding: "utf8" },
  );
  if (built.status !== 0) {
    throw new Error(`failed to compile Windows stand-in host: ${built.stderr}`);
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
      await sleep(100);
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
  stop: () => Promise<void>;
}> {
  const home = await mkdtemp(join(tmpdir(), "eta-bootstrap-"));
  const dir = join(home, ".eta", "desktop", "host");
  await mkdir(dir, { recursive: true });
  if (process.platform === "win32") {
    await copyFile(stubExe!, join(dir, "eta-host.exe"));
  } else {
    const host = join(dir, "eta-host");
    await writeFile(host, standInHost);
    await chmod(host, 0o755);
  }

  // What launchd hands an app opened from the Dock: only HOME. `names` is the other case — an app
  // that was started with a user environment, complete or with a hole in it.
  const { PATH, SystemRoot, TEMP, TMP, TMPDIR } = process.env;
  const childEnv: Record<string, string> = { HOME: home };
  if (PATH !== undefined) childEnv.PATH = PATH;
  if (TMPDIR !== undefined) childEnv.TMPDIR = TMPDIR;
  if (process.platform === "win32") {
    childEnv.USERPROFILE = home;
    if (SystemRoot !== undefined) childEnv.SystemRoot = SystemRoot;
    if (TEMP !== undefined) childEnv.TEMP = TEMP;
    if (TMP !== undefined) childEnv.TMP = TMP;
  }
  for (const [key, value] of Object.entries(names ?? {})) {
    childEnv[key] = value;
  }

  const bootstrapPath = join(root, "scripts", "nsh-host-bootstrap.ts");
  const child =
    process.platform === "win32"
      ? spawn(process.execPath, [bootstrapPath, "0.1.0"], {
          cwd: root,
          env: childEnv,
          stdio: ["ignore", "pipe", "pipe"],
        })
      : spawn(
          "/usr/bin/env",
          [
            "-i",
            ...Object.entries(childEnv).map(
              ([key, value]) => `${key}=${value}`,
            ),
            process.execPath,
            bootstrapPath,
            "0.1.0",
          ],
          {
            cwd: root,
            stdio: ["ignore", "pipe", "pipe"],
          },
        );

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer | string) => {
    stdoutChunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  });
  child.stderr.on("data", (chunk: Buffer | string) => {
    stderrChunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  });
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });

  return {
    home,
    environment: async () => {
      const path = join(home, "host-environment.txt");
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const text = await readFile(path, "utf8").catch(() => undefined);
        if (text !== undefined) return started(text);
        await sleep(50);
      }
      return undefined;
    },
    /** What the launcher said, for the message of a test that timed out waiting on it. */
    account: async () => {
      const out = Buffer.concat(stdoutChunks).toString("utf8");
      const err = Buffer.concat(stderrChunks).toString("utf8");
      return `stdout: ${out.trim() || "(nothing)"}\nstderr: ${err.trim() || "(nothing)"}`;
    },
    stop: async () => {
      child.kill();
      await exited;
      if (process.platform !== "win32") {
        const pidText = await readFile(join(home, "host.pid"), "utf8").catch(
          () => "",
        );
        const hostPid = Number(pidText.trim());
        if (Number.isInteger(hostPid) && hostPid > 0) {
          try {
            spawnSync("kill", ["-TERM", String(hostPid)]);
          } catch {
            // Stand-in may have exited on its own.
          }
        }
      }
      await removeWithRetry(home);
    },
  };
}

describe("the launcher the packaged app runs", () => {
  it("starts the host with the user names macOS left out", async () => {
    const launcher = await launch();
    try {
      const env = await launcher.environment();
      if (env === undefined) {
        throw new Error(
          `the host was never started — ${await launcher.account()}`,
        );
      }
      // HOME reaches the host untouched: it is where the host keeps ~/.eta.
      expect(env.get("HOME")).toBe(launcher.home);
      if (process.platform !== "darwin") {
        expect(env.get("USER")).toBeUndefined();
        expect(env.get("LOGNAME")).toBeUndefined();
        return;
      }
      const account = spawnSync("/usr/bin/id", ["-un"], {
        encoding: "utf8",
      }).stdout;
      expect(env.get("USER")).toBe(account.trim());
      expect(env.get("LOGNAME")).toBe(account.trim());
      expect(
        env.get("PATH")?.startsWith(join(launcher.home, ".local", "bin")),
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
      if (env === undefined) {
        throw new Error(
          `the host was never started — ${await launcher.account()}`,
        );
      }
      expect(env.get("USER")).toBe("someone-else");
      expect(env.get("LOGNAME")).toBe("someone-else");
      expect(env.get("HOME")).toBe(launcher.home);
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
      if (env === undefined) {
        throw new Error(
          `the host was never started — ${await launcher.account()}`,
        );
      }
      expect(env.get("LOGNAME")).toBe("someone-else");
      if (process.platform !== "darwin") {
        // Nothing invented where the platform never loses the name.
        expect(env.get("USER") ?? "").toBe("");
        return;
      }
      const account = spawnSync("/usr/bin/id", ["-un"], {
        encoding: "utf8",
      }).stdout;
      expect(env.get("USER")).toBe(account.trim());
    } finally {
      await launcher.stop();
    }
  }, 60_000);
});
