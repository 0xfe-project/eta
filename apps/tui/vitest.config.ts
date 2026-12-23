import process from "node:process";
import { defineConfig } from "vitest/config";
import { forceRerunTriggers } from "../../vitest.shared.ts";

export default defineConfig({
  test: {
    forceRerunTriggers,
    // These tests start real hosts and spawn processes; `bun run check` runs every package's
    // tests at once, and on a loaded machine the default 5s cuts off tests that are only slow.
    testTimeout: 120_000,
    // Cleaning up after a host can wait for Windows to let go of the files it held; under the
    // same load the default 10s cuts off an afterEach that is only slow.
    hookTimeout: process.platform === "win32" ? 60_000 : 30_000,
    env: { SSH_TTY: "vitest", NO_COLOR: "" },
  },
});
