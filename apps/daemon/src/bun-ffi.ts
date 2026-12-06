/**
 * Narrow runtime boundary for Windows FFI (`xmas:ffi` on Xmas.JS `v0.10.0-rc.14` libc build,
 * falling back to `bun:ffi` under Bun) and Windows SCM host APIs.
 *
 * `windows-api.ts` and `windows-shell.ts` are lazy-loaded only on `win32` when managing Windows
 * services. `xmas:ffi` provides `dlopen`, `JSCallback`, `ptr`, `read`, and `toArrayBuffer`; since
 * `xmas:ffi` has no `cc()`, the native code these calls need is a prebuilt DLL (`win32-shim.ts`).
 */
import { createRequire } from "node:module";
import process from "node:process";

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

interface BunFfiRead {
  u16(ptr: Pointer, byteOffset: number): number;
  u64(ptr: Pointer, byteOffset: number): bigint;
}

interface BunFfiModule {
  dlopen<T extends Record<string, FFIFunction>>(
    path: string,
    symbols: T,
  ): Library<T>;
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

const isXmas =
  typeof (process.versions as Record<string, string | undefined>).xmas ===
  "string";
let xmasFfi: BunFfiModule | undefined;
let xmasFfiError: unknown;

if (isXmas) {
  try {
    const spec: string = "xmas:ffi";
    xmasFfi = (await import(spec)) as unknown as BunFfiModule;
  } catch (error) {
    xmasFfiError = error;
  }
}

function loadBunFfi(): BunFfiModule {
  if (isXmas) {
    if (xmasFfi !== undefined) return xmasFfi;
    throw xmasFfiError instanceof Error
      ? xmasFfiError
      : new Error(String(xmasFfiError ?? "xmas:ffi is unavailable"));
  }
  const req = createRequire(import.meta.url);
  return req("bun:ffi") as BunFfiModule;
}

export function dlopen<T extends Record<string, FFIFunction>>(
  path: string,
  symbols: T,
): Library<T> {
  return loadBunFfi().dlopen(path, symbols);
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

export function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // Busy-wait fallback if SharedArrayBuffer/Atomics.wait is unavailable.
    }
  }
}
