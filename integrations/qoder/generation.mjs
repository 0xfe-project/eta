import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { qoderNetworkEnv, qoderProfileEnv } from "./network.mjs";
import { failure } from "./qoder-wire.mjs";

const runner = fileURLToPath(new URL("./qoder-worker.mjs", import.meta.url));
const MAX_STDERR = 128 * 1024;

export function assertQoderPlatform(platform = process.platform) {
  if (platform === "win32")
    throw new Error(
      "The Qoder bridge requires POSIX process groups; Windows is not supported.",
    );
}

function terminate({ pid }) {
  // Keep the original process-group ID, not a runtime handle's post-exit PID sentinel.
  if (!Number.isSafeInteger(pid) || pid <= 1) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (err) {
    if (err.code === "ESRCH") return;
    if (err.code === "EPERM" && process.platform === "darwin") {
      // Darwin can deny a signal to a group whose last member is exiting.
      try {
        process.kill(-pid, 0);
      } catch (probe) {
        if (probe.code === "ESRCH") return;
      }
    }
    throw err;
  }
}

/** A bridge owns its workers. A worker is leased to one turn at a time; HTTP limits parallel leases. */
export function createGeneration({
  command = "qoder",
  env = process.env,
  timeoutMs = 120_000,
  tmpRoot = tmpdir(),
  workerFile = runner,
} = {}) {
  assertQoderPlatform();
  const workers = new Set();
  const network = qoderNetworkEnv(env);
  const profile = qoderProfileEnv(env);
  let closed = false;

  function stop(worker) {
    if (!worker.stopping) {
      worker.stopping = true;
      try {
        terminate(worker);
      } catch {
        return Promise.reject(failure("QODER_FAILED"));
      }
    }
    return worker.cleaned;
  }

  function open() {
    const cwd = mkdtempSync(join(tmpRoot, "eta-qoder-"));
    let child;
    try {
      child = fork(workerFile, [command], {
        cwd,
        execPath: process.execPath,
        execArgv: [],
        detached: true,
        serialization: "json",
        stdio: ["ignore", "ignore", "pipe", "ipc"],
        env: {
          HOME: env.HOME ?? process.env.HOME,
          PATH: env.PATH ?? process.env.PATH,
          TMPDIR: cwd,
          ...profile,
          NO_COLOR: "1",
          TERM: "dumb",
          ...network,
        },
      });
    } catch {
      rmSync(cwd, { recursive: true, force: true });
      throw failure("QODER_UNAVAILABLE");
    }
    const worker = {
      child,
      pid: child.pid,
      pending: null,
      retiring: false,
      stopping: false,
      stderr: 0,
    };
    workers.add(worker);
    worker.cleaned = new Promise((resolve) =>
      child.once("close", resolve),
    ).then(async () => {
      try {
        if (!worker.stopping) terminate(worker);
      } finally {
        try {
          await rm(cwd, { recursive: true, force: true });
        } finally {
          workers.delete(worker);
        }
      }
    });
    const lost = (code = "QODER_FAILED") => {
      if (worker.pending) worker.pending.finish(undefined, failure(code), true);
      else void stop(worker).catch(() => {});
    };
    child.on("error", () => lost("QODER_UNAVAILABLE"));
    child.once("exit", () => lost());
    child.once("disconnect", () => lost());
    child.stderr.on("error", () => lost());
    child.stderr.on("data", (chunk) => {
      worker.stderr += chunk.length;
      if (worker.stderr > MAX_STDERR) lost();
    });
    child.on("message", (reply) => {
      if (worker.stopping) return;
      const req = worker.pending;
      if (
        !req ||
        reply?.id !== req.id ||
        Object.hasOwn(reply, "result") === Object.hasOwn(reply, "error")
      ) {
        lost();
        return;
      }
      req.finish(
        reply.result,
        reply.error === undefined ? undefined : failure(reply.error),
        reply.retire === true,
      );
    });
    return worker;
  }

  async function complete({ model, messages, tools = [], maxTokens, signal }) {
    if (closed || signal?.aborted) throw failure("ABORTED");
    const input = { model, messages, tools, maxTokens }; // Untrusted HTTP input cannot supply a path, proxy or SDK option.
    // The HTTP ingress already enforces a 16 MiB wire limit; the SDK worker bounds provider output.
    const worker =
      [...workers].find((w) => !w.pending && !w.retiring && !w.stopping) ??
      open();
    const id = crypto.randomUUID();
    worker.stderr = 0;
    return new Promise((resolve, reject) => {
      const abort = () => finish(undefined, failure("ABORTED"), true);
      const timer = setTimeout(
        () => finish(undefined, failure("QODER_TIMEOUT"), true),
        timeoutMs,
      );
      function finish(result, error, retire) {
        if (worker.pending?.id !== id) return;
        worker.pending = null;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        const settle = () => (error ? reject(error) : resolve(result));
        if (retire || worker.retiring || closed) {
          stop(worker).then(settle, () => reject(failure()));
        } else settle();
      }
      worker.pending = { id, finish };
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      try {
        worker.child.send({ id, input }, (err) => {
          if (err) finish(undefined, failure("QODER_UNAVAILABLE"), true);
        });
      } catch {
        finish(undefined, failure("QODER_UNAVAILABLE"), true);
      }
    });
  }

  function reset() {
    for (const worker of workers) {
      worker.retiring = true;
      if (!worker.pending) void stop(worker).catch(() => {});
    }
  }

  async function close() {
    closed = true;
    await Promise.all(
      [...workers].map((worker) => {
        worker.pending?.finish(undefined, failure("ABORTED"), true);
        return stop(worker);
      }),
    );
  }
  return { complete, reset, close };
}
