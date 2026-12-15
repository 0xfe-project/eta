/** The backup thread: does the one job it was started with, and says what came of it. */
import type { BackupJob } from "./backups";
import { parentPort, workerData } from "node:worker_threads";
import { doBackupJob } from "./backups";

const port = parentPort;
if (port === null) throw new Error("the backups run as a worker thread");
try {
  port.postMessage({ result: doBackupJob(workerData as BackupJob) });
} catch (error) {
  port.postMessage({
    error: error instanceof Error ? error.message : String(error),
  });
}
