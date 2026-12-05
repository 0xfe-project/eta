import type { ChildProcess } from "node:child_process";
import type { FailureCode } from "./qoder-wire.ts";
import type {
  Completion,
  GenerationInput,
  GenerationRequest,
  ToolCall,
} from "./types.ts";
import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { qoderNetworkEnv, qoderProfileEnv } from "./network.ts";
import { failure } from "./qoder-wire.ts";
import { isRecord } from "./types.ts";

const runner = fileURLToPath(new URL("./qoder-worker.ts", import.meta.url));
const MAX_STDERR = 128 * 1024;

export interface GenerationOptions {
  command?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  tmpRoot?: string;
  workerFile?: string;
}

export interface Generation {
  complete: (request: GenerationRequest) => Promise<Completion>;
  reset: () => void;
  close: () => Promise<void>;
}

interface WorkerRequest {
  id: string;
  input: GenerationInput;
}
export type WorkerReply = { id: string; retire?: boolean } & (
  | { result: Completion; error?: never }
  | { error: FailureCode; result?: never }
);

interface Worker {
  child: ChildProcess;
  pid: number | undefined;
  pending: {
    id: string;
    finish: (outcome: Completion | Error, retire: boolean) => void;
  } | null;
  retiring: boolean;
  stopping: boolean;
  stderr: number;
  cleaned: Promise<void>;
}

function isToolCall(call: unknown): call is ToolCall {
  return (
    isRecord(call) &&
    typeof call.id === "string" &&
    call.type === "function" &&
    isRecord(call.function) &&
    typeof call.function.name === "string" &&
    typeof call.function.arguments === "string"
  );
}

function isCompletion(value: unknown): value is Completion {
  return (
    isRecord(value) &&
    (value.content === null || typeof value.content === "string") &&
    (value.finish_reason === "stop" ||
      value.finish_reason === "length" ||
      value.finish_reason === "tool_calls") &&
    (value.tool_calls === undefined ||
      (Array.isArray(value.tool_calls) &&
        value.tool_calls.every(isToolCall))) &&
    (value.usage === undefined ||
      (isRecord(value.usage) &&
        typeof value.usage.prompt_tokens === "number" &&
        typeof value.usage.completion_tokens === "number" &&
        typeof value.usage.total_tokens === "number"))
  );
}

export function assertQoderPlatform(platform = process.platform) {
  if (platform === "win32")
    throw new Error(
      "The Qoder bridge requires POSIX process groups; Windows is not supported.",
    );
}

function terminate({ pid }: Worker) {
  // Keep the original process-group ID, not a runtime handle's post-exit PID sentinel.
  if (pid === undefined || !Number.isSafeInteger(pid) || pid <= 1) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch (err) {
    if (!isRecord(err)) throw err;
    if (err.code === "ESRCH") return;
    if (err.code === "EPERM" && process.platform === "darwin") {
      // Darwin can deny a signal to a group whose last member is exiting.
      try {
        process.kill(-pid, 0);
      } catch (probe) {
        if (isRecord(probe) && probe.code === "ESRCH") return;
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
}: GenerationOptions = {}): Generation {
  assertQoderPlatform();
  const workers = new Set<Worker>();
  const network = qoderNetworkEnv(env);
  const profile = qoderProfileEnv(env);
  let closed = false;

  function stop(worker: Worker) {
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
    let child: ChildProcess;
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
    const exited = Promise.withResolvers<void>();
    child.once("close", () => exited.resolve());
    const worker: Worker = {
      child,
      pid: child.pid,
      pending: null,
      retiring: false,
      stopping: false,
      stderr: 0,
      cleaned: exited.promise.then(cleanup),
    };
    workers.add(worker);
    async function cleanup() {
      try {
        if (!worker.stopping) terminate(worker);
      } finally {
        try {
          await rm(cwd, { recursive: true, force: true });
        } finally {
          workers.delete(worker);
        }
      }
    }
    const lost = (code: FailureCode = "QODER_FAILED") => {
      if (worker.pending) worker.pending.finish(failure(code), true);
      else void stop(worker).catch(() => {});
    };
    child.on("error", () => lost("QODER_UNAVAILABLE"));
    child.once("exit", () => lost());
    child.once("disconnect", () => lost());
    child.stderr?.on("error", () => lost());
    child.stderr?.on("data", (chunk: Uint8Array) => {
      worker.stderr += chunk.length;
      if (worker.stderr > MAX_STDERR) lost();
    });
    child.on("message", (reply: unknown) => {
      if (worker.stopping) return;
      const req = worker.pending;
      if (
        !req ||
        !isRecord(reply) ||
        reply.id !== req.id ||
        Object.hasOwn(reply, "result") === Object.hasOwn(reply, "error")
      ) {
        lost();
        return;
      }
      const retire = reply.retire === true;
      if (Object.hasOwn(reply, "error"))
        req.finish(failure(reply.error), retire);
      else if (isCompletion(reply.result)) req.finish(reply.result, retire);
      else lost();
    });
    return worker;
  }

  async function complete({
    model,
    messages,
    tools = [],
    maxTokens,
    signal,
  }: GenerationRequest): Promise<Completion> {
    if (closed || signal?.aborted) throw failure("ABORTED");
    const input = { model, messages, tools, maxTokens }; // Untrusted HTTP input cannot supply a path, proxy or SDK option.
    // The HTTP ingress already enforces a 16 MiB wire limit; the SDK worker bounds provider output.
    const worker =
      [...workers].find((w) => !w.pending && !w.retiring && !w.stopping) ??
      open();
    const id = crypto.randomUUID();
    worker.stderr = 0;
    const { promise, resolve, reject } = Promise.withResolvers<Completion>();
    const abort = () => finish(failure("ABORTED"), true);
    const timer = setTimeout(
      () => finish(failure("QODER_TIMEOUT"), true),
      timeoutMs,
    );
    function finish(outcome: Completion | Error, retire: boolean) {
      if (worker.pending?.id !== id) return;
      worker.pending = null;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      const settle = () =>
        outcome instanceof Error ? reject(outcome) : resolve(outcome);
      if (retire || worker.retiring || closed) {
        stop(worker).then(settle, () => reject(failure()));
      } else settle();
    }
    worker.pending = { id, finish };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else {
      try {
        worker.child.send({ id, input } satisfies WorkerRequest, (err) => {
          if (err) finish(failure("QODER_UNAVAILABLE"), true);
        });
      } catch {
        finish(failure("QODER_UNAVAILABLE"), true);
      }
    }
    return promise;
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
        worker.pending?.finish(failure("ABORTED"), true);
        return stop(worker);
      }),
    );
  }
  return { complete, reset, close };
}
