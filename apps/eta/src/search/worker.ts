import type { WorkerData, WorkerRequest } from "./protocol";
import * as threads from "node:worker_threads";
import { systemClock } from "./clock";
import { SyncLoop } from "./sync-loop";
import { SearchIndexWriter } from "./writer";

// xmas-types declares neither `workerData` nor a usable `parentPort`; node's module has both.
const { workerData, parentPort } = threads as unknown as {
  workerData: WorkerData;
  parentPort: {
    postMessage: (report: unknown) => void;
    close: () => void;
    on: (event: "message", listener: (request: WorkerRequest) => void) => void;
  } | null;
};
const data: WorkerData = workerData;
const port = parentPort;
if (port === null) throw new Error("the search index runs as a worker thread");
const stop = new Int32Array(data.stop);

const loop = new SyncLoop({
  open: (rebuild) =>
    new SearchIndexWriter(data.indexPath, data.mainPath, { rebuild }),
  afterBatch: () => {
    (globalThis as { Bun?: { gc: (sync: boolean) => void } }).Bun?.gc(true);
  },
  stopRequested: () => Atomics.load(stop, 0) === 1,
  report: (report) => port.postMessage(report),
  exit: () => port.close(),
  idleMs: data.idleMs,
  clock: systemClock,
});

port.on("message", (request: WorkerRequest) => loop.handle(request));
