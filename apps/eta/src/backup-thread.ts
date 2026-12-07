/**
 * The work that reads or writes a whole database file, on a thread of its own: making a backup,
 * reading one again, checking the database. Each takes as long as the disk does, minutes for a
 * large database on a slow one, and on the host's thread nothing else would run meanwhile: every
 * client would lose its connection. One at a time, in the order asked.
 */
import type { BackupJob, BackupJobResult } from "./backups";
import { Worker } from "node:worker_threads";
import { workerUrl } from "./resources";

function start<Job extends BackupJob>(job: Job): Promise<BackupJobResult<Job>> {
  return new Promise((resolve, reject) => {
    const entry = workerUrl("backup");
    const thread = new Worker(
      entry === undefined
        ? new URL("./backup-worker.ts", import.meta.url)
        : new URL(entry),
      { workerData: job },
    );
    // A host that stops does not wait for it: what it was writing is not a backup yet.
    thread.unref();
    thread.once(
      "message",
      (said: { result: BackupJobResult<Job> } | { error: string }) => {
        if ("error" in said) reject(new Error(said.error));
        else resolve(said.result);
        void thread.terminate();
      },
    );
    thread.once("error", reject);
    thread.once("exit", (code) =>
      reject(new Error(`the backup thread ended (${String(code)})`)),
    );
  });
}

let last: Promise<unknown> = Promise.resolve();

/** Do `job` off the host's thread; rejects with what it threw. */
export function inBackupThread<Job extends BackupJob>(
  job: Job,
): Promise<BackupJobResult<Job>> {
  const done = last.then(() => start(job));
  last = done.catch(() => undefined);
  return done;
}
