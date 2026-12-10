/**
 * Exclusive OS-level lock on a host's `dataDir`, held for the lifetime of the process.
 *
 * Prevents a second `eta-host` from opening `eta.sqlite`, running stale-run crash recovery, or
 * mutating `logs.sqlite` while another host already owns the same directory. Because the lock is
 * held by the kernel on an open file descriptor/handle, both clean exits and `SIGKILL` release it
 * immediately without leaving a stuck stale lock behind.
 */
import { Buffer } from "node:buffer";
import {
  closeSync,
  constants,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { dlopen, FFIType, ptr, read } from "bun:ffi";

const LOCK_FILE = "host.lock";
const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;

const load = <T>(open: () => T): (() => T) => {
  let opened: T | undefined;
  return () => (opened ??= open());
};

const posixLock = load(() => {
  if (process.platform === "darwin") {
    const lib = dlopen("libSystem.B.dylib", {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      __error: { args: [], returns: FFIType.ptr },
    });
    return {
      flock: lib.symbols.flock,
      errno: () => {
        const p = lib.symbols.__error();
        return p === null ? 0 : read.i32(p, 0);
      },
      wouldBlock: 35,
    };
  }
  const lib = dlopen("libc.so.6", {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
    __errno_location: { args: [], returns: FFIType.ptr },
  });
  return {
    flock: lib.symbols.flock,
    errno: () => {
      const p = lib.symbols.__errno_location();
      return p === null ? 0 : read.i32(p, 0);
    },
    wouldBlock: 11,
  };
});

const win32Lock = load(() => {
  const lib = dlopen("kernel32.dll", {
    CreateFileW: {
      args: [
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
        FFIType.u32,
        FFIType.u32,
        FFIType.ptr,
      ],
      returns: FFIType.ptr,
    },
    WriteFile: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    SetEndOfFile: { args: [FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
    GetLastError: { args: [], returns: FFIType.u32 },
  });
  return lib.symbols;
});

function readLockPid(lockPath: string): number | undefined {
  try {
    const raw = readFileSync(lockPath, "utf8").trim();
    if (!/^\d+$/.test(raw)) return undefined;
    const pid = Number(raw);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
  } catch {
    return undefined;
  }
}

export class DataDirLockedError extends Error {
  readonly dataDir: string;
  readonly pid: number | undefined;

  constructor(dataDir: string, pid: number | undefined) {
    const holder =
      pid === undefined
        ? "another eta-host process"
        : `another eta-host (pid ${pid})`;
    super(
      `data directory "${dataDir}" is already locked by ${holder}; use a separate --data-dir / ETA_DATA_DIR (or HOME) to run an isolated instance`,
    );
    this.name = "DataDirLockedError";
    this.dataDir = dataDir;
    this.pid = pid;
  }
}

export interface DataDirLock {
  readonly path: string;
  release: () => void;
}

function acquireWin32(dataDir: string, lockPath: string): DataDirLock {
  const k32 = win32Lock();
  const wide = Buffer.from(`${lockPath}\0`, "utf16le");
  const GENERIC_RW = 0xc000_0000;
  const FILE_SHARE_READ = 0x0000_0001;
  const OPEN_ALWAYS = 4;
  const FILE_ATTRIBUTE_NORMAL = 0x0000_0080;
  const ERROR_SHARING_VIOLATION = 32;
  const handle = k32.CreateFileW(
    ptr(wide),
    GENERIC_RW,
    FILE_SHARE_READ,
    null,
    OPEN_ALWAYS,
    FILE_ATTRIBUTE_NORMAL,
    null,
  );
  if (handle === null || BigInt.asIntN(64, BigInt(handle)) === -1n) {
    // eslint-disable-next-line unicorn/throw-new-error -- Win32 GetLastError() is not an Error constructor
    const err = k32.GetLastError();
    if (err === ERROR_SHARING_VIOLATION) {
      throw new DataDirLockedError(dataDir, readLockPid(lockPath));
    }
    throw new Error(
      `failed to lock data directory "${dataDir}" (win32 error ${err})`,
    );
  }
  const content = Buffer.from(`${process.pid}\n`, "utf8");
  const written = new Uint32Array(1);
  k32.WriteFile(handle, ptr(content), content.length, ptr(written), null);
  k32.SetEndOfFile(handle);
  let released = false;
  return {
    path: lockPath,
    release: () => {
      if (released) return;
      released = true;
      k32.CloseHandle(handle);
    },
  };
}

function acquirePosix(dataDir: string, lockPath: string): DataDirLock {
  const { flock, errno, wouldBlock } = posixLock();
  const fd = openSync(lockPath, constants.O_RDWR | constants.O_CREAT, 0o600);
  if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    const code = errno();
    closeSync(fd);
    if (code === wouldBlock) {
      throw new DataDirLockedError(dataDir, readLockPid(lockPath));
    }
    throw new Error(
      `failed to lock data directory "${dataDir}" (errno ${code})`,
    );
  }
  ftruncateSync(fd, 0);
  const content = Buffer.from(`${process.pid}\n`, "utf8");
  writeSync(fd, content, 0, content.length, 0);
  let released = false;
  return {
    path: lockPath,
    release: () => {
      if (released) return;
      released = true;
      try {
        flock(fd, LOCK_UN);
      } catch {
        // Best-effort unlock before closing; closing releases the lock anyway.
      }
      closeSync(fd);
    },
  };
}

/**
 * Acquire an exclusive OS-level lock on `dataDir`.
 *
 * Throws `DataDirLockedError` immediately if another live `eta-host` process holds the lock.
 */
export function acquireDataDirLock(dataDir: string): DataDirLock {
  mkdirSync(dataDir, { recursive: true });
  const lockPath = join(dataDir, LOCK_FILE);
  return process.platform === "win32"
    ? acquireWin32(dataDir, lockPath)
    : acquirePosix(dataDir, lockPath);
}
