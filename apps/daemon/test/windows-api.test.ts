import process from "node:process";
import { describe, expect, it } from "xmas:test";
import { dlopen, FFIType, JSCallback, startBlobWorker } from "../src/bun-ffi";
import {
  callFailed,
  createKillJob,
  currentUser,
  isElevated,
  queryService,
  stdinIsConsole,
  terminateJob,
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
  const errorText = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);

  const probe = <T>(
    label: string,
    fn: () => T,
  ): { label: string; ok: boolean; detail: string } => {
    try {
      const value = fn();
      return {
        label,
        ok: true,
        detail: JSON.stringify(value) ?? String(value),
      };
    } catch (error) {
      return { label, ok: false, detail: errorText(error) };
    }
  };

  describe("xmas:ffi win32 probe", () => {
    it("reports which windows-api and windows-shell calls succeed or fail under xmas:ffi", () => {
      const results: { label: string; ok: boolean; detail: string }[] = [];
      const prevRequireShim = process.env.ETA_REQUIRE_WIN32_SHIM;
      try {
        results.push(
          probe("dlopen kernel32 GetCurrentProcessId", () => {
            const lib = dlopen("kernel32.dll", {
              GetCurrentProcessId: { args: [], returns: FFIType.u32 },
            });
            try {
              return lib.symbols.GetCurrentProcessId();
            } finally {
              lib.close();
            }
          }),
        );

        process.env.ETA_REQUIRE_WIN32_SHIM = "1";
        let shimRequiredError = "";
        try {
          isElevated();
          results.push({
            label: "isElevated (ETA_REQUIRE_WIN32_SHIM=1)",
            ok: true,
            detail: "returned without throwing",
          });
        } catch (error) {
          shimRequiredError = errorText(error);
          results.push({
            label: "isElevated (ETA_REQUIRE_WIN32_SHIM=1)",
            ok: false,
            detail: shimRequiredError,
          });
        }
        expect(shimRequiredError).toMatch(
          /the Windows error-code shim did not compile.*ETA_REQUIRE_WIN32_SHIM=1/,
        );

        process.env.ETA_REQUIRE_WIN32_SHIM = "0";
        results.push(probe("isElevated (shim off)", () => isElevated()));
        results.push(probe("currentUser (shim off)", () => currentUser()));
        results.push(
          probe("queryService nonexistent (shim off)", () =>
            queryService("eta-nonexistent-ffi-probe"),
          ),
        );
        results.push(probe("stdinIsConsole", () => stdinIsConsole()));
        results.push(
          probe("createKillJob + terminateJob", () => {
            const job = createKillJob();
            terminateJob(job, 0);
            return { job };
          }),
        );

        let threadsafeError = "";
        try {
          const cb = new JSCallback(() => {}, {
            args: [FFIType.u32, FFIType.ptr],
            returns: FFIType.void,
            threadsafe: true,
          });
          cb.close();
          results.push({
            label: "JSCallback threadsafe=true",
            ok: true,
            detail: "constructed",
          });
        } catch (error) {
          threadsafeError = errorText(error);
          results.push({
            label: "JSCallback threadsafe=true",
            ok: false,
            detail: threadsafeError,
          });
        }
        expect(threadsafeError).not.toBe("");

        let workerError = "";
        try {
          const w = startBlobWorker("self.onmessage = () => {}");
          w.terminate();
          results.push({
            label: "startBlobWorker",
            ok: true,
            detail: "started",
          });
        } catch (error) {
          workerError = errorText(error);
          results.push({
            label: "startBlobWorker",
            ok: false,
            detail: workerError,
          });
        }
        expect(workerError).not.toBe("");
      } finally {
        if (prevRequireShim === undefined) {
          delete process.env.ETA_REQUIRE_WIN32_SHIM;
        } else {
          process.env.ETA_REQUIRE_WIN32_SHIM = prevRequireShim;
        }
      }
      console.log("[xmas:ffi win32 probe]", JSON.stringify(results, null, 2));
    });
  });
}
