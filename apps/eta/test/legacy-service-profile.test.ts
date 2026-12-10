import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const mac = process.platform === "darwin";
const flags = ["--port", "0", "--no-llm", "--no-web"];

/** A real pre-selector native unit file and a private manager that only answers queries. */
async function oldInstall() {
  const root = await tempDir("eta-old-unit-");
  const home = join(root, "test account");
  const bin = join(root, "bin");
  const unit = mac
    ? join(home, "Library", "LaunchAgents", "io.eta.host.plist")
    : join(home, ".config", "systemd", "user", "io.eta.host.service");
  const executable = join(root, "installed host");
  mkdirSync(bin);
  mkdirSync(dirname(unit), { recursive: true });
  writeFileSync(executable, "previous build");
  writeFileSync(
    unit,
    mac
      ? `<plist><dict><key>Label</key><string>io.eta.host</string><key>ProgramArguments</key><array><string>${executable}</string></array></dict></plist>`
      : `[Service]\nExecStart="${executable}"\n`,
  );
  writeFileSync(join(bin, "sh"), '#!/bin/sh\nprintf %s "$HOME"\n', {
    mode: 0o755,
  });
  writeFileSync(join(bin, "tailscale"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  writeFileSync(
    join(bin, mac ? "launchctl" : "systemctl"),
    mac
      ? `#!/bin/sh
[ "$1" = print ] || { echo "$1" >> "$HOME/mutations"; exit 1; }
printf '\\tstate = running\\n\\tpid = %s\\n' "\${OTHER_PID:-$PPID}"
`
      : `#!/bin/sh
[ "$1 $2" = '--user show' ] || { echo "$*" >> "$HOME/mutations"; exit 1; }
printf 'LoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=%s\\nFragmentPath=%s\\n' "\${OTHER_PID:-$PPID}" "$UNIT"
`,
    { mode: 0o755 },
  );
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: bin,
    UNIT: unit,
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: join(root, "bun-cache"),
    ...(mac
      ? { XPC_SERVICE_NAME: "io.eta.host" }
      : { INVOCATION_ID: "synthetic" }),
  };
  return { root, home, unit, executable, env };
}

it.runIf(mac || process.platform === "linux")(
  "refuses an unpinned native unit before downloading, stopping the host or swapping its executable",
  async () => {
    const { home, executable, env } = await oldInstall();
    const dataDir = join(home, ".eta");
    const result = spawnSync(
      process.execPath,
      [
        "-e",
        `
    import { upgradeHost } from ${JSON.stringify(new URL("../src/upgrade/upgrade.ts", import.meta.url).href)};
    import { findHostService } from ${JSON.stringify(new URL("../src/upgrade/service.ts", import.meta.url).href)};
    const [dataDir, execPath] = Bun.argv.slice(1);
    await upgradeHost({dataDir,execPath,version:"1.0.0",releases:{latest:async()=>({version:"2.0.0"})},findService:()=>findHostService(dataDir,"upgrade"),log:console.log});
  `,
        dataDir,
        executable,
      ],
      { env, encoding: "utf8" },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "does not pin its default data directory. Reinstall it",
    );
    expect(existsSync(join(home, "mutations"))).toBe(false);
    expect(existsSync(dataDir)).toBe(false);
    expect(readFileSync(executable, "utf8")).toBe("previous build");
  },
);

it.runIf(mac || process.platform === "linux")(
  "protects the incoming binary after a legacy swap, without retargeting a manual env-only host",
  async () => {
    const { root, home, env } = await oldInstall();
    const other = join(root, "profile B");
    // The old updater restarted the same unit with an inherited ETA_DATA_DIR. The manager
    // records the current process as its own host. Not even a marker may land in B.
    const refused = spawnSync(process.execPath, [main, ...flags], {
      env: { ...env, ETA_DATA_DIR: other },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(refused.status, refused.stderr).toBe(1);
    expect(refused.stderr).toContain(
      "does not pin its default data directory. Reinstall it",
    );
    expect(existsSync(other)).toBe(false);
    for (const [dir, variables] of [
      [join(home, ".eta"), env],
      [other, { ...env, ETA_DATA_DIR: other, OTHER_PID: "1" }],
    ] as const) {
      // An unchanged legacy launch still opens A. A different process in the same job's
      // environment may select B: only the manager's actual host PID is restricted.
      const child = Bun.spawn([process.execPath, main, ...flags], {
        cwd: root,
        env: variables,
        stdout: "ignore",
        stderr: "inherit",
      });
      try {
        const record = join(dir, "running-host.json");
        await until(() => existsSync(record) || child.exitCode !== null);
        expect(child.exitCode).toBeNull();
        expect(JSON.parse(readFileSync(record, "utf8")).pid).toBe(child.pid);
        expect(existsSync(join(dir, "eta.sqlite"))).toBe(true);
      } finally {
        child.kill("SIGTERM");
        await child.exited;
      }
    }
    expect(existsSync(join(home, "mutations"))).toBe(false);
  },
  45_000,
);

it.runIf(process.platform === "win32")(
  "an old SCM shell cannot pass a foreign ambient root to the new host",
  async () => {
    const root = await tempDir("eta-legacy-scm-");
    const other = join(root, "other instance");
    const result = spawnSync(process.execPath, [main, ...flags], {
      env: {
        ...process.env,
        HOME: root,
        USERPROFILE: root,
        ETA_DATA_DIR: other,
        ETA_STOP_PIPE: String.raw`\\.\pipe\eta-stop-0123456789abcdef0123456789abcdef`,
      },
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("does not pin its default data directory");
    expect(existsSync(other)).toBe(false);
  },
);
