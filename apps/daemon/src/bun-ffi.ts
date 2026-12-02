/**
 * Narrow runtime boundary for Windows `bun:ffi` and Windows SCM `Bun` host APIs.
 *
 * `windows-api.ts` and `windows-shell.ts` are lazy-loaded only on `win32` when managing Windows
 * services, and still depend on FFI/Worker/spawn primitives not yet present in Xmas.JS /
 * `xmas-types` (`v0.10.0-rc.1`). Pending Xmas.JS FFI support, this module resolves `bun:ffi` lazily
 * at call time via `createRequire` so non-Windows hosts can load and typecheck `apps/daemon`
 * under strict `xmas-types` without enabling global `bun-types`.
 */
import { createRequire } from "node:module";

export type Pointer = number;

export type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

/** Numeric values matching Bun's `FFIType` enum so non-Windows imports evaluate without loading `bun:ffi`. */
export const FFIType = {
  char: 0,
  i8: 1,
  u8: 2,
  i16: 3,
  u16: 4,
  i32: 5,
  u32: 6,
  i64: 7,
  isize: 7,
  u64: 8,
  usize: 8,
  f64: 9,
  f32: 10,
  bool: 11,
  ptr: 12,
  void: 13,
  cstring: 14,
} as const;

export type FFIType = (typeof FFIType)[keyof typeof FFIType];

export interface FFIFunction {
  readonly args: readonly FFIType[];
  readonly returns: FFIType;
  readonly threadsafe?: boolean;
}

type FfiArg = number | Pointer | null | TypedArray;

type FfiSymbol = ((...args: FfiArg[]) => number) & {
  ptr?: Pointer | null;
};

export interface Library<T extends Record<string, FFIFunction>> {
  readonly symbols: { [K in keyof T]: FfiSymbol };
  close(): void;
}

interface JSCallbackInstance {
  readonly ptr: Pointer;
  close(): void;
}

export interface BunSubprocess {
  readonly pid: number;
  readonly exited: Promise<number>;
  kill(signal?: number | string): void;
}

interface BunFfiRead {
  u16(ptr: Pointer, byteOffset: number): number;
  u64(ptr: Pointer, byteOffset: number): bigint;
}

interface BunFfiModule {
  dlopen<T extends Record<string, FFIFunction>>(
    path: string,
    symbols: T,
  ): Library<T>;
  cc<T extends Record<string, FFIFunction>>(options: {
    source: string;
    symbols: T;
  }): { symbols: Library<T>["symbols"] };
  JSCallback: new (
    callback: (...args: number[]) => number | void,
    definition: FFIFunction,
  ) => JSCallbackInstance;
  ptr(value: ArrayBufferView): Pointer;
  read: BunFfiRead;
  toArrayBuffer(
    ptr: Pointer,
    byteOffset: number,
    byteLength: number,
  ): ArrayBuffer;
}

interface BunSpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdin?: "ignore" | "inherit" | "pipe" | number;
  stdout?: "ignore" | "inherit" | "pipe" | number;
  stderr?: "ignore" | "inherit" | "pipe" | number;
  windowsHide?: boolean;
}

interface BunHostRuntime {
  sleepSync(ms: number): void;
  spawn(argv: string[], options: BunSpawnOptions): BunSubprocess;
}

interface BlobWorker {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(data: unknown): void;
  terminate(): void;
}

function loadBunFfi(): BunFfiModule {
  const req = createRequire(import.meta.url);
  return req("bun:ffi") as BunFfiModule;
}

function getBunRuntime(): BunHostRuntime {
  const host = (globalThis as { Bun?: BunHostRuntime }).Bun;
  if (host === undefined) {
    throw new Error(
      "Windows service management requires the Bun runtime (pending Xmas.JS FFI/service support)",
    );
  }
  return host;
}

export function dlopen<T extends Record<string, FFIFunction>>(
  path: string,
  symbols: T,
): Library<T> {
  return loadBunFfi().dlopen(path, symbols);
}

export function cc<T extends Record<string, FFIFunction>>(options: {
  source: string;
  symbols: T;
}): { symbols: Library<T>["symbols"] } {
  return loadBunFfi().cc(options);
}

export function ptr(value: ArrayBufferView): Pointer {
  return loadBunFfi().ptr(value);
}

export const read: BunFfiRead = {
  u16: (ptr, byteOffset) => loadBunFfi().read.u16(ptr, byteOffset),
  u64: (ptr, byteOffset) => loadBunFfi().read.u64(ptr, byteOffset),
};

export function toArrayBuffer(
  ptr: Pointer,
  byteOffset: number,
  byteLength: number,
): ArrayBuffer {
  return loadBunFfi().toArrayBuffer(ptr, byteOffset, byteLength);
}

export class JSCallback implements JSCallbackInstance {
  readonly ptr: Pointer;
  readonly close: () => void;

  constructor(
    callback: (...args: number[]) => number | void,
    definition: FFIFunction,
  ) {
    const Instance = loadBunFfi().JSCallback;
    const cb = new Instance(callback, definition);
    this.ptr = cb.ptr;
    this.close = () => cb.close();
  }
}

export function bunSleepSync(ms: number): void {
  getBunRuntime().sleepSync(ms);
}

export function bunSpawn(
  argv: string[],
  options: BunSpawnOptions,
): BunSubprocess {
  return getBunRuntime().spawn(argv, options);
}

export function startBlobWorker(source: string): BlobWorker {
  const urlGlobal = URL as unknown as {
    createObjectURL?: (blob: Blob) => string;
  };
  const WorkerCtor = (
    globalThis as unknown as {
      Worker?: new (url: string) => BlobWorker;
    }
  ).Worker;
  if (
    typeof urlGlobal.createObjectURL !== "function" ||
    WorkerCtor === undefined
  ) {
    throw new Error(
      "Windows SCM dispatcher requires Worker and URL.createObjectURL (pending Xmas.JS support)",
    );
  }
  const url = urlGlobal.createObjectURL(
    new Blob([source], { type: "application/typescript" }),
  );
  return new WorkerCtor(url);
}
