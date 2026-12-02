/** What the log says of a host that did not stop by itself, from real processes. */
import type { LogEntry } from "@eta/client-contracts";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { openDiagnostics } from "../src/diagnostics/store";
import { tempDir } from "./support/host";

const fixture = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

/** What is logged under `dataDir`, oldest first. */
function logged(dataDir: string): LogEntry[] {
  const store = openDiagnostics(dataDir);
  const { entries } = store.logs({});
  store.close();
  return entries.reverse();
}

it("an unhandled rejection is logged, and still ends the process as a failure", async () => {
  const dataDir = await tempDir("eta-rejecting-");
  const child = spawn(
    process.execPath,
    [fixture("fixtures/rejecting-host.ts"), dataDir],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  children.push(child);
  let stderr = "";
  child.stderr.on("data", (chunk: unknown) => (stderr += String(chunk)));
  const [code] = (await once(child, "exit")) as [number | null];
  expect(code).toBe(1);
  expect(stderr).toContain("nobody waited");
  expect(stderr).toContain("the real reason");
  const entries = logged(dataDir);
  expect(entries).toMatchObject([
    {
      level: "error",
      message: "uncaught: nobody waited",
      attributes: { origin: "unhandledRejection" },
    },
  ]);
  expect(entries[0]!.detail).toContain("rejecting-host");
  expect(entries[0]!.detail).toContain("Caused by: Error: the real reason");
}, 60_000);
