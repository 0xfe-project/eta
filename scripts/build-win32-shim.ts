/**
 * Build the Windows error-code shim (`apps/daemon/native/last-error.c`) into
 * `apps/daemon/native/last-error-x64.dll`, the DLL `apps/daemon/src/windows-api.ts` opens.
 *
 *   bun scripts/build-win32-shim.ts           rebuild the committed DLL
 *   bun scripts/build-win32-shim.ts --check   rebuild it elsewhere and fail unless the bytes match
 *
 * The DLL is committed, so neither a build nor a running host needs a C compiler. It is cross-built
 * by `zig cc` at the version in `apps/daemon/native/zig-version` (ZIG names another `zig`), which
 * this refuses to run without: another zig is another LLVM, and other bytes. The build is
 * reproducible: no C runtime, no imports (GetLastError and SetLastError are handed in at run time),
 * no debug info, and lld writes a hash of the contents where a PE file keeps its timestamp. CI runs
 * `--check`, so the source and the DLL cannot drift apart.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

const native = resolve(import.meta.dirname, "..", "apps", "daemon", "native");
const source = join(native, "last-error.c");
const DLL = "last-error-x64.dll";

/** What goes into the DLL besides the source: change it, and the committed DLL with it. */
const FLAGS = [
  "-target",
  "x86_64-windows-gnu",
  "-shared",
  "-O2",
  // No C runtime: the shim calls nothing but the function pointers it is given.
  "-nostdlib",
  "-Wl,--entry=DllMainCRTStartup",
  "-fno-sanitize=all",
  "-fno-stack-protector",
  // No debug info and no PDB, whose path would end up in the DLL.
  "-g0",
  "-s",
];

function zig(args: readonly string[], cwd: string): string {
  const command = process.env.ZIG?.trim() || "zig";
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(
      `${command} ${args.join(" ")} failed (is zig installed?):\n${result.stderr ?? ""}${result.stdout ?? ""}`,
    );
  return result.stdout.trim();
}

function build(into: string): string {
  const pinned = readFileSync(join(native, "zig-version"), "utf8").trim();
  const found = zig(["version"], into);
  if (found !== pinned)
    throw new Error(
      `zig ${found} is not the pinned ${pinned} (apps/daemon/native/zig-version): set ZIG to zig ${pinned}`,
    );
  // The DLL names itself in its export table, so it is always built under its own name.
  zig(["cc", ...FLAGS, "-o", DLL, source], into);
  return join(into, DLL);
}

const check = process.argv.includes("--check");
const scratch = mkdtempSync(join(tmpdir(), "eta-win32-shim-"));
try {
  const built = build(scratch);
  const committed = join(native, DLL);
  if (check) {
    const want = readFileSync(built);
    let have: Buffer | undefined;
    try {
      have = readFileSync(committed);
    } catch {
      // Missing: reported below.
    }
    if (have === undefined || !want.equals(have)) {
      console.error(
        `${committed} is not what ${source} builds to: run bun scripts/build-win32-shim.ts and commit the DLL`,
      );
      process.exit(1);
    }
    console.log(`${DLL} matches its source`);
  } else {
    mkdirSync(native, { recursive: true });
    copyFileSync(built, committed);
    console.log(`built ${committed}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
