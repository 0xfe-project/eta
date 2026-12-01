export interface WorkerData {
  indexPath: string;
  mainPath: string;
  idleMs: number;
  stop: SharedArrayBuffer;
}

export type WorkerRequest =
  | { type: "sync"; full: boolean; rebuild?: true }
  | { type: "stop" };

export type WorkerReport =
  | { type: "done" }
  | { type: "idle" }
  | { type: "failed"; message: string; suspect?: true };

export interface ThreadEvents {
  message: (report: WorkerReport) => void;
  error: (error: Error) => void;
  exit: (code: number) => void;
}

export interface SearchThread {
  on: <E extends keyof ThreadEvents>(
    event: E,
    listener: ThreadEvents[E],
  ) => unknown;
  postMessage: (request: WorkerRequest) => void;
  terminate: () => void;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
