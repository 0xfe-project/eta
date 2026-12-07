/** The pulse's second thread: it counts half seconds, which it can only do while the process runs. */
import { workerData } from "node:worker_threads";
import { BEAT_MS } from "./pulse";

const beats = new Int32Array(workerData as SharedArrayBuffer);
setInterval(() => Atomics.add(beats, 0, 1), BEAT_MS);
