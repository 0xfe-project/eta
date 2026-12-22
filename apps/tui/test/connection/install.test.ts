/**
 * Installing the resident host, with a script in place of `eta-host`: the real
 * `install-service` would install a service on this machine.
 */
import { describe, expect, it } from "vitest";
import { installService } from "../../src/connection/install";
import { fakeInstaller } from "../support/fake-programs";
import { closedPort, testHost } from "../support/host";

function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return { ...process.env, ...values };
}

describe("installService", () => {
  it("fails in the running step when the command outlasts its time, keeping what it printed", async () => {
    const program = await fakeInstaller();
    const started = Date.now();
    const result = await installService({
      program,
      env: env({ FAKE_SLEEP_MS: "60000", FAKE_OUT: "still going" }),
      localUrl: `http://127.0.0.1:${await closedPort()}`,
      runMs: 1_500,
      upMs: 5_000,
      probeTimeoutMs: 1_500,
    });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result).toMatchObject({ ok: false, step: "running" });
    expect(result.output).toContain("still going");
  });

  it("succeeds when the service comes up partway through the wait", async () => {
    const program = await fakeInstaller();
    const port = await closedPort();
    const late = new Promise((resolve) => setTimeout(resolve, 1_200)).then(() =>
      testHost({ port }),
    );
    const result = await installService({
      program,
      env: env({}),
      localUrl: `http://127.0.0.1:${port}`,
      runMs: 30_000,
      // Starting the host is slow when every package's tests run at once.
      upMs: 30_000,
      probeTimeoutMs: 500,
    });
    await late;
    expect(result.ok).toBe(true);
  }, 60_000);
});

describe("what install-service printed", () => {
  it("reads as a terminal shows it, with no control sequence left", async () => {
    const program = await fakeInstaller();
    const result = await installService({
      program,
      env: env({
        FAKE_OUT: "10%\r\u001B[32m100%\u001B[0m\u001B]52;c;eA==\u0007!\u202E",
        FAKE_EXIT: "1",
      }),
      localUrl: `http://127.0.0.1:${await closedPort()}`,
      runMs: 30_000,
      upMs: 1_000,
      probeTimeoutMs: 500,
    });
    expect(result.output).toContain("\n100%!\uFFFD");
    for (const control of ["\u001B", "\u0007", "\u202E"])
      expect(result.output).not.toContain(control);
  });
});
