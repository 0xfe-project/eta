import type { RunningHost } from "../apps/eta/src/running";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { DownloadError, downloadHost } from "../packages/releases/src/install";
import { hostEnvironment } from "./host-launcher/host-env";
import { hostHome, recordedHost } from "./host-launcher/installed";
import { LocalHost, startServiceServer } from "./host-launcher/service";
import { which } from "./which";

const executable = process.platform === "win32" ? "eta-host.exe" : "eta-host";
const home = homedir();
const serviceFile = join(
  process.env.XDG_DATA_HOME ?? join(home, ".local", "share"),
  "eta",
  "host",
  executable,
);
const dir = hostHome(home);
const installed = join(dir, executable);
// One environment for the whole launch: the control calls and the host itself see the same values,
// names included. Built once, at load — the names cannot change while this process runs.
const env = hostEnvironment();

const output = (frame: object) =>
  process.stdout.write(`${JSON.stringify(frame)}\n`);

async function control(program: string, ...args: string[]): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(program, args, {
      env,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let timedOut = false;
    // Poll a deadline with a short interval (do NOT replace with a single `setTimeout`):
    // in Xmas.JS v0.10.0-rc.3, `clearTimeout(setTimeout(..., 12_000))` clears the callback
    // without releasing the event loop (`timer.unref` is absent; `timeout 6` -> exit 124),
    // which stalls fast paths like `openRunning()` for the full 12s.
    const deadline = Date.now() + 12_000;
    const timer = setInterval(() => {
      if (Date.now() < deadline) return;
      clearInterval(timer);
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {
        // Child may already have exited before close was drained.
      }
    }, 50);
    child.stdout.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    child.once("error", (error) => {
      clearInterval(timer);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearInterval(timer);
      if (timedOut) {
        reject(new Error(`${executable} ${args[0]} timed out.`));
        return;
      }
      if (code !== 0 || signal !== null) {
        reject(new Error(`${executable} ${args[0]} failed.`));
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
  });
}

async function openRunning(program: string): Promise<boolean> {
  const running = JSON.parse(
    await control(program, "running", "--connection"),
  ) as (RunningHost & { token?: string }) | null;
  if (!running) return false;
  const token =
    running.token ??
    (running.tokenFile
      ? (await readFile(running.tokenFile, "utf8")).trim()
      : undefined);
  output({ address: running.address, token });
  return true;
}

async function main() {
  const version = process.argv[2] ?? "0.1.0";
  let program =
    [serviceFile, installed].find(existsSync) ??
    which(executable, env.PATH ?? "");
  if (!program) {
    const existing = await recordedHost(join(home, ".eta"));
    if (existing) {
      output(existing);
      return;
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    output({ phase: "download" });
    program = await downloadHost({
      dir,
      name: executable,
      appVersion: version,
      env,
      onProgress: (progress) => output({ phase: "download", ...progress }),
      tryBuild: (path) => control(path, "--version"),
    });
  }
  if (await openRunning(program)) return;
  output({ phase: "start" });
  const runtime = await mkdtemp(join(tmpdir(), "eta-nsh-host-"));
  const host = new LocalHost({
    command: [program, "--host", "127.0.0.1"],
    cwd: home,
    env,
    summary: join(runtime, "host.json"),
    onMigrating: () => output({ phase: "migrating" }),
  });
  const service = await startServiceServer({
    host,
    program,
    dir: runtime,
    env,
  });
  Object.assign(env, service.env);

  let stop: () => void = () => {};
  const stopping = new Promise<void>((resolve) => {
    stop = resolve;
  });
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let watch: ReturnType<typeof setInterval> | undefined;
  try {
    await host.spawn();
    output({ address: `http://127.0.0.1:${await host.ready()}` });
    watch = setInterval(() => {
      if (host.state().crashed && !service.busy()) stop();
    }, 500);
    await stopping;
  } finally {
    clearInterval(watch);
    await service.finishJob();
    await host.stop();
    service.close();
    await rm(runtime, { recursive: true, force: true });
  }
}

await main().catch((cause: unknown) => {
  output({
    failure: cause instanceof DownloadError ? cause.failure.kind : "start",
    detail: cause instanceof Error ? cause.message : String(cause),
  });
  process.exitCode = 1;
});
