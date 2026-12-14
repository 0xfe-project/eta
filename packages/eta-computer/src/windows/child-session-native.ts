import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PACKAGE_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

export const NATIVE_CHILD_SESSION_HOST_FILENAME = "eta-child-session-host.exe";

export interface NativeChildSessionProbeResult {
  ok: boolean;
  ready: boolean;
  edition?: string | undefined;
  isHomeEdition?: boolean | undefined;
  elevated?: boolean | undefined;
  termService?: string | undefined;
  childSessionsEnabled: boolean;
  wtsProbeError?: number | undefined;
  activeChildSessionId?: number | null | undefined;
  rdpControlAvailable: boolean;
  rdpClsid?: string | undefined;
  rdpError?: string | undefined;
  binaryPath: string;
}

export interface NativeChildSessionEnableResult {
  ok: boolean;
  alreadyEnabled?: boolean | undefined;
  code?: string | undefined;
  edition?: string | undefined;
  win32Error?: number | undefined;
  error?: string | undefined;
}

export interface NativeChildSessionSelfTestResult {
  ok: boolean;
  rdpActiveXOk: boolean;
  rdpClsid?: string | undefined;
  rdpError?: string | undefined;
  rejectedClipboardRedirect: boolean;
  rejectedManualSyncOff: boolean;
  wicPngOk: boolean;
  wicPngBytes?: number | undefined;
  wicError?: string | undefined;
  namedPipeAgentIpcOk: boolean;
  agentCaptureMethod?: string | undefined;
}

export interface NativeChildSessionHostReply {
  ok?: boolean | undefined;
  code?: string | undefined;
  error?: string | undefined;
  win32Error?: number | undefined;
  disconnectReason?: number | undefined;
  edition?: string | undefined;
  connected?: boolean | undefined;
  childSessionId?: number | undefined;
  agentConnected?: boolean | undefined;
  captureBackend?: string | undefined;
  captureMethod?: string | undefined;
  clsid?: string | undefined;
  pid?: number | undefined;
  hwnd?: string | undefined;
  title?: string | undefined;
  mimeType?: "image/png" | undefined;
  pngBase64?: string | undefined;
  text?: string | undefined;
  found?: boolean | undefined;
  dialog?:
    | {
        hwnd: string;
        pid: number;
        title: string;
        className: string;
        mode?: "save" | "open_single" | undefined;
      }
    | undefined;
  completed?: boolean | undefined;
  overwriteConfirmed?: boolean | undefined;
  ended?: boolean | undefined;
  viewport?:
    | {
        width: number;
        height: number;
        scaleFactor?: number | undefined;
      }
    | undefined;
}

/**
 * Resolves the compiled native C++ Child Session host executable (`eta-child-session-host.exe`).
 *
 * Lookup order:
 * 1. Explicit `explicitPath` argument (if provided and exists).
 * 2. `ETA_CHILD_SESSION_HOST_BIN` environment variable.
 * 3. Package build output `packages/eta-computer/out/native/eta-child-session-host.exe`.
 * 4. Sibling binary beside the running executable (for compiled host/daemon bundles).
 */
export function resolveChildSessionHostBinary(
  explicitPath?: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const candidates: string[] = [];
  if (explicitPath?.trim()) {
    candidates.push(explicitPath.trim());
  }
  const envPath = env.ETA_CHILD_SESSION_HOST_BIN?.trim();
  if (envPath) {
    candidates.push(envPath);
  }
  candidates.push(
    path.join(
      PACKAGE_ROOT,
      "out",
      "native",
      NATIVE_CHILD_SESSION_HOST_FILENAME,
    ),
    path.join(
      path.dirname(process.execPath),
      NATIVE_CHILD_SESSION_HOST_FILENAME,
    ),
  );

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function parseJsonLine<T>(stdout: string): T | undefined {
  const trimmed = stdout.trim();
  if (!trimmed) return undefined;
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const lastLine = lines.at(-1);
  if (!lastLine) return undefined;
  try {
    return JSON.parse(lastLine) as T;
  } catch {
    return undefined;
  }
}

/**
 * Runs `eta-child-session-host.exe --probe` synchronously to query live WTS Child Sessions
 * readiness, Windows edition, TermService state, and `mstscax.dll` ActiveX COM availability.
 */
export function probeNativeChildSessionHost(
  binaryPath?: string,
): NativeChildSessionProbeResult | undefined {
  if (process.platform !== "win32") return undefined;
  const exe = resolveChildSessionHostBinary(binaryPath);
  if (!exe) return undefined;

  try {
    const stdout = execFileSync(exe, ["--probe"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
      windowsHide: true,
    });
    const parsed =
      parseJsonLine<Omit<NativeChildSessionProbeResult, "binaryPath">>(stdout);
    if (!parsed || typeof parsed.ok !== "boolean") return undefined;
    return {
      ...parsed,
      binaryPath: exe,
    };
  } catch {
    return undefined;
  }
}

/**
 * Runs `eta-child-session-host.exe --enable` asynchronously (`WTSEnableChildSessions(TRUE)`).
 */
export async function enableNativeChildSessions(
  binaryPath?: string,
): Promise<NativeChildSessionEnableResult> {
  if (process.platform !== "win32") {
    return {
      ok: false,
      code: "child_session_unavailable",
      error: "Windows Child Sessions are only supported on win32",
    };
  }
  const exe = resolveChildSessionHostBinary(binaryPath);
  if (!exe) {
    return {
      ok: false,
      code: "child_session_unavailable",
      error:
        "Native Child Session host binary (eta-child-session-host.exe) is not built; run `bun run --cwd packages/eta-computer build:native`",
    };
  }

  try {
    const { stdout } = await execFileAsync(exe, ["--enable"], {
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true,
    });
    const parsed = parseJsonLine<NativeChildSessionEnableResult>(stdout);
    return (
      parsed ?? {
        ok: false,
        code: "child_session_unavailable",
        error: "Invalid JSON output from eta-child-session-host --enable",
      }
    );
  } catch (err) {
    const stdout =
      typeof err === "object" && err !== null && "stdout" in err
        ? String((err as { stdout?: unknown }).stdout ?? "")
        : "";
    const parsed = parseJsonLine<NativeChildSessionEnableResult>(stdout);
    if (parsed) return parsed;
    return {
      ok: false,
      code: "child_session_unavailable",
      error:
        err instanceof Error
          ? err.message
          : "Failed to execute eta-child-session-host --enable",
    };
  }
}

/**
 * Runs `eta-child-session-host.exe --self-test` asynchronously to verify live COM ActiveX
 * (`MsRdpClient9NotSafeForScripting`), clipboard invariant enforcement, WIC PNG encoding, and
 * Named Pipe IPC with `--session-agent`.
 */
export async function runNativeChildSessionSelfTest(
  binaryPath?: string,
): Promise<NativeChildSessionSelfTestResult> {
  const exe = resolveChildSessionHostBinary(binaryPath);
  if (!exe) {
    throw new Error(
      "Native Child Session host binary (eta-child-session-host.exe) not found",
    );
  }
  try {
    const { stdout } = await execFileAsync(exe, ["--self-test"], {
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
    });
    const parsed = parseJsonLine<NativeChildSessionSelfTestResult>(stdout);
    if (!parsed) {
      throw new Error(
        `Invalid JSON from eta-child-session-host --self-test: ${stdout}`,
      );
    }
    return parsed;
  } catch (err) {
    const stdout =
      typeof err === "object" && err !== null && "stdout" in err
        ? String((err as { stdout?: unknown }).stdout ?? "")
        : "";
    const parsed = parseJsonLine<NativeChildSessionSelfTestResult>(stdout);
    if (parsed) return parsed;
    throw err;
  }
}

/**
 * Long-lived JSON-Lines IPC client for `eta-child-session-host.exe --host`.
 * Serializes commands sequentially over UTF-8 stdin/stdout.
 */
export class NativeChildSessionHostClient {
  readonly binaryPath: string;
  private readonly child: ChildProcessWithoutNullStreams;
  private stdoutBuf = "";
  private closed = false;
  private pending:
    | {
        resolve: (reply: NativeChildSessionHostReply) => void;
        reject: (err: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(binaryPath: string) {
    this.binaryPath = binaryPath;
    this.child = spawn(binaryPath, ["--host"], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.stdoutBuf += chunk;
      this.drainLines();
    });

    this.child.on("error", (err) => {
      this.failPending(err);
    });
    this.child.on("exit", (code, signal) => {
      this.closed = true;
      this.failPending(
        new Error(
          `eta-child-session-host exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
        ),
      );
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private drainLines(): void {
    while (true) {
      const nl = this.stdoutBuf.indexOf("\n");
      if (nl < 0) return;
      const rawLine = this.stdoutBuf.slice(0, nl).trim();
      this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
      if (!rawLine) continue;

      const waiter = this.pending;
      if (!waiter) continue;
      this.pending = undefined;
      clearTimeout(waiter.timer);

      try {
        waiter.resolve(JSON.parse(rawLine) as NativeChildSessionHostReply);
      } catch (err) {
        waiter.reject(
          new Error(
            `Failed to parse native child-session reply: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
      }
    }
  }

  private failPending(err: Error): void {
    const waiter = this.pending;
    if (!waiter) return;
    this.pending = undefined;
    clearTimeout(waiter.timer);
    waiter.reject(err);
  }

  async call(
    payload: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<NativeChildSessionHostReply> {
    const run = async (): Promise<NativeChildSessionHostReply> => {
      if (this.closed) {
        throw new Error("Native child-session host process is closed");
      }
      return await new Promise<NativeChildSessionHostReply>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            if (this.pending?.resolve === resolve) {
              this.pending = undefined;
            }
            reject(
              new Error(
                `Timed out waiting for native child-session op "${String(payload.op ?? "unknown")}" after ${String(timeoutMs)}ms`,
              ),
            );
          }, timeoutMs);

          this.pending = { resolve, reject, timer };
          const line = `${JSON.stringify(payload)}\n`;
          this.child.stdin.write(line, "utf8", (writeErr) => {
            if (writeErr) {
              this.failPending(writeErr);
            }
          });
        },
      );
    };

    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return await next;
  }

  async close(disconnect = true): Promise<void> {
    if (this.closed) return;
    try {
      await this.call({ op: "exit", disconnect }, 5000);
    } catch {
      // Ignore shutdown race if process already exited.
    }
    this.closed = true;
    try {
      this.child.stdin.end();
    } catch {
      // Ignore
    }
    // Wait briefly for graceful process exit (never kills apps inside the child session).
    await new Promise<void>((resolve) => {
      if (this.child.exitCode !== null) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          this.child.kill();
        } catch {
          // Ignore
        }
        resolve();
      }, 1500);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
