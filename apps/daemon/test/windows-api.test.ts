import process from "node:process";
import { describe, expect, it } from "xmas:test";
import { dlopen, FFIType } from "../src/bun-ffi";
import {
  callFailed,
  createKillJob,
  currentUser,
  isElevated,
  queryService,
  startService,
  stdinIsConsole,
  terminateJob,
  WindowsError,
} from "../src/windows-api";

describe("a failed Windows call", () => {
  it("says which call failed, on what, and the code by name", () => {
    const error = callFailed("CreateServiceW", 1072, "io.eta.host");
    expect(error.message).toBe(
      "CreateServiceW(io.eta.host) failed: 1072 ERROR_SERVICE_MARKED_FOR_DELETE",
    );
    expect(error.code).toBe(1072);
    expect(error.call).toBe("CreateServiceW");
  });

  it("says when the call failed without a code", () => {
    expect(callFailed("OpenSCManagerW", 0).message).toBe(
      "OpenSCManagerW failed: 0 (the call failed without setting an error code)",
    );
  });
});

if (process.platform === "win32") {
  describe("xmas:ffi win32", () => {
    it("opens kernel32, loads the error-code shim, and exercises Windows SCM/job APIs", () => {
      const prevRequireShim = process.env.ETA_REQUIRE_WIN32_SHIM;
      try {
        const lib = dlopen("kernel32.dll", {
          GetCurrentProcessId: { args: [], returns: FFIType.u32 },
        });
        try {
          expect(lib.symbols.GetCurrentProcessId()).toBeGreaterThan(0);
        } finally {
          lib.close();
        }

        process.env.ETA_REQUIRE_WIN32_SHIM = "1";
        expect(typeof isElevated()).toBe("boolean");

        // A call that has to fail, with the code Windows gave it, read in the shim (#367).
        let missing: unknown;
        try {
          startService("eta-nonexistent-ffi-probe");
        } catch (error) {
          missing = error;
        }
        expect(missing).toBeInstanceOf(WindowsError);
        expect((missing as WindowsError).code).toBe(1060);
        expect(queryService("eta-nonexistent-ffi-probe")).toEqual({
          installed: false,
        });

        const user = currentUser();
        expect(user.account.length).toBeGreaterThan(0);
        expect(user.sid.length).toBeGreaterThan(0);
        expect(typeof stdinIsConsole()).toBe("boolean");

        const job = createKillJob();
        terminateJob(job, 0);
      } finally {
        if (prevRequireShim === undefined) {
          delete process.env.ETA_REQUIRE_WIN32_SHIM;
        } else {
          process.env.ETA_REQUIRE_WIN32_SHIM = prevRequireShim;
        }
      }
    });
  });
}
