/**
 * One-shot commands in a project directory.
 *
 * A run is not a session tool and not an artifact: a person asks for it, the
 * command runs on the project's machine, and its output is published to
 * `projects.runs.<runId>` until a short while after it ends. The local machine
 * pushes each chunk as it arrives; a daemon's link returns the whole streams
 * at the end and `LinkTransport` delivers those through the same `onChunk`, so
 * both machines publish one shape.
 */
import type { ProjectRunOutput, ProjectRunStatus } from "@eta/client-contracts";
import type { WireService } from "@eta/server";
import type { SshTransport } from "@eta/ssh";
import { Buffer } from "node:buffer";
import { LINK_LIMITS } from "@eta/client-contracts";
import { shellQuote } from "@eta/ssh";

/** Bounds for a command run. The timeout ceiling is the link's own. */
export const RUN_LIMITS = {
  /** Commands running at once. Past this, a new one is refused. */
  maxRunning: 8,
  /** Finished runs kept in memory. Older ones are dropped first. */
  maxRetained: 32,
  /** Output kept per run, in bytes. The rest is dropped and marked. */
  outputBytes: 1024 * 1024,
  /** When the caller sets no deadline. */
  defaultTimeoutMs: 60_000,
  /** How long a finished run's target stays up for a late subscriber. */
  retainMs: 30_000,
} as const;

const emptyOutput = (): ProjectRunOutput => ({ chunks: [], truncated: false });

/** A call's `timeoutMs`, or the default. Out of range is the caller's error. */
export function runTimeout(value: number | undefined): number {
  if (value === undefined) return RUN_LIMITS.defaultTimeoutMs;
  if (value < 1 || value > LINK_LIMITS.runTimeoutMs) {
    throw new Error(
      `projects.run: timeoutMs must be from 1 to ${LINK_LIMITS.runTimeoutMs}`,
    );
  }
  return value;
}

function commandScript(path: string, command: string): string {
  return `cd ${shellQuote(path)} && ${command}`;
}

function revision(value: unknown): string {
  return Bun.hash(JSON.stringify(value)).toString(36);
}

function usedBytes(output: ProjectRunOutput): number {
  let total = 0;
  for (const chunk of output.chunks) total += Buffer.byteLength(chunk.text);
  return total;
}

/** Keep `room` bytes of `buf` without splitting a UTF-8 sequence. */
function clip(buf: Buffer, room: number): string {
  let end = room;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return buf.subarray(0, end).toString("utf8");
}

/**
 * Append one chunk, coalescing with the previous one on the same stream, and
 * stop at the cap. The same object comes back when nothing was added, so a
 * caller can skip publishing.
 */
function appendChunk(
  output: ProjectRunOutput,
  stream: "stdout" | "stderr",
  text: string,
): ProjectRunOutput {
  if (text === "" || output.truncated) return output;
  const room = RUN_LIMITS.outputBytes - usedBytes(output);
  if (room <= 0) return { chunks: output.chunks, truncated: true };
  const buf = Buffer.from(text);
  const kept = buf.length <= room ? text : clip(buf, room);
  if (kept === "") return { chunks: output.chunks, truncated: true };
  const chunks = output.chunks.slice();
  const last = chunks[chunks.length - 1];
  if (last !== undefined && last.stream === stream)
    chunks[chunks.length - 1] = { stream, text: last.text + kept };
  else chunks.push({ stream, text: kept });
  return {
    chunks,
    truncated: output.truncated || Buffer.byteLength(kept) < buf.length,
  };
}

interface LiveRun {
  output: ProjectRunOutput;
  status: ProjectRunStatus;
  controller: AbortController;
  off: () => void;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Further chunks are ignored: the command has already been settled. */
  settled: boolean;
}

export interface StartRun {
  transport: SshTransport;
  path: string;
  command: string;
  timeoutMs: number;
}

/**
 * The runs currently in memory. Created with the projects plugin and disposed
 * with it, which stops anything still going.
 */
export class ProjectRuns {
  readonly #wire: WireService;
  readonly #runs = new Map<string, LiveRun>();
  #disposed = false;

  constructor(wire: WireService) {
    this.#wire = wire;
  }

  start(input: StartRun): { runId: string } {
    if (this.#disposed) throw new Error("runs are closed");
    this.#evictFinished();
    if (this.#running() >= RUN_LIMITS.maxRunning)
      throw new Error("too many commands are running");
    const runId = crypto.randomUUID();
    const target = `projects.runs.${runId}`;
    const run: LiveRun = {
      output: emptyOutput(),
      status: { running: true, code: null, timedOut: false, aborted: false },
      controller: new AbortController(),
      off: () => undefined,
      timer: undefined,
      settled: false,
    };
    run.off = this.#wire.stateOf(target, {
      project: () => ({
        sections: { output: run.output, status: run.status },
        revisions: {
          output: revision(run.output),
          status: revision(run.status),
        },
      }),
    });
    this.#runs.set(runId, run);
    this.#wire.pushNow(target);
    void this.#execute(runId, run, input);
    return { runId };
  }

  /** Abort a run that is still going. False when there is nothing to stop. */
  stop(runId: string): { stopped: boolean } {
    const run = this.#runs.get(runId);
    if (run === undefined || !run.status.running) return { stopped: false };
    run.controller.abort();
    return { stopped: true };
  }

  dispose(): void {
    this.#disposed = true;
    for (const run of this.#runs.values()) {
      if (run.timer !== undefined) clearTimeout(run.timer);
      if (run.status.running) run.controller.abort();
      run.off();
    }
    this.#runs.clear();
  }

  #running(): number {
    let count = 0;
    for (const run of this.#runs.values()) if (run.status.running) count += 1;
    return count;
  }

  /** Drop the oldest finished runs until there is room for one more. */
  #evictFinished(): void {
    while (this.#runs.size >= RUN_LIMITS.maxRetained) {
      const oldest = [...this.#runs.entries()].find(
        ([, run]) => !run.status.running,
      );
      if (oldest === undefined) return;
      this.#drop(oldest[0]);
    }
  }

  #drop(runId: string): void {
    const run = this.#runs.get(runId);
    if (run === undefined) return;
    if (run.timer !== undefined) clearTimeout(run.timer);
    run.off();
    this.#runs.delete(runId);
  }

  #retain(runId: string, run: LiveRun): void {
    const timer = setTimeout(() => this.#drop(runId), RUN_LIMITS.retainMs);
    timer.unref();
    run.timer = timer;
  }

  #finish(runId: string, run: LiveRun, status: ProjectRunStatus): void {
    if (this.#disposed || run.settled) return;
    run.settled = true;
    run.status = status;
    this.#wire.pushNow(`projects.runs.${runId}`);
    this.#retain(runId, run);
  }

  async #execute(runId: string, run: LiveRun, input: StartRun): Promise<void> {
    const target = `projects.runs.${runId}`;
    try {
      const result = await input.transport.run(
        commandScript(input.path, input.command),
        {
          timeoutMs: input.timeoutMs,
          signal: run.controller.signal,
          onChunk: (event) => {
            if (run.settled || this.#disposed) return;
            const next = appendChunk(run.output, event.stream, event.chunk);
            if (next === run.output) return;
            run.output = next;
            this.#wire.push(target);
          },
        },
      );
      this.#finish(runId, run, {
        running: false,
        code: result.code,
        timedOut: result.timedOut === true,
        aborted: result.aborted === true,
      });
    } catch (error) {
      if (!run.settled && !this.#disposed) {
        const message = error instanceof Error ? error.message : String(error);
        run.output = appendChunk(run.output, "stderr", message);
      }
      this.#finish(runId, run, {
        running: false,
        code: run.controller.signal.aborted ? 143 : 127,
        timedOut: false,
        aborted: run.controller.signal.aborted,
      });
    }
  }
}
