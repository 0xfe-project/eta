import { createRequire } from "node:module";
import process from "node:process";

const SYNCHRONIZE = 0x0010_0000;
const NO_SUCH_PROCESS = 87;
const SIGNALLED = 0;

const signalled = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

function askingWindows(): (pid: number) => boolean {
  const { dlopen, FFIType } = createRequire(import.meta.url)(
    "bun:ffi",
  ) as typeof import("bun:ffi");
  const { symbols } = dlopen("kernel32.dll", {
    OpenProcess: {
      args: [FFIType.u32, FFIType.i32, FFIType.u32],
      returns: FFIType.ptr,
    },
    WaitForSingleObject: {
      args: [FFIType.ptr, FFIType.u32],
      returns: FFIType.u32,
    },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
    GetLastError: { args: [], returns: FFIType.u32 },
  });
  const { GetLastError: lastFailure } = symbols;
  return (pid) => {
    const handle = symbols.OpenProcess(SYNCHRONIZE, 0, pid);
    if (!handle) return lastFailure() !== NO_SUCH_PROCESS;
    const state = symbols.WaitForSingleObject(handle, 0);
    symbols.CloseHandle(handle);
    return state !== SIGNALLED;
  };
}

function chosen(): (pid: number) => boolean {
  if (process.platform !== "win32") return signalled;
  try {
    return askingWindows();
  } catch {
    return signalled;
  }
}

let ask: ((pid: number) => boolean) | undefined;

export const processExists = (pid: number): boolean => {
  ask ??= chosen();
  return ask(pid);
};
