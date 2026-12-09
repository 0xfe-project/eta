import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultDataDir, resolveDataDir } from "../src/data-dir";
import { hostProgram } from "../src/program";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

describe("instance-bound commands", () => {
  it("quotes native Windows drive and UNC selectors, including the default", () => {
    const home = "C:\\Users\\Jo Ann";
    const options = {
      platform: "win32" as const,
      main: "B:/~BUN/root/eta-host.exe",
      execPath: "C:\\Program Files\\Eta\\eta-host.exe",
    };
    const base = "& 'C:\\Program Files\\Eta\\eta-host.exe' '--data-dir'";
    expect(
      hostProgram({ ...options, dataDir: defaultDataDir(home, "win32") }),
    ).toBe(`${base} '${home}\\.eta'`);
    for (const cwd of ["D:\\App Data", "\\\\server\\team share\\profiles"]) {
      const dataDir = resolveDataDir("group\\..\\Jo's team", "win32", cwd);
      expect(dataDir).toBe(`${cwd}\\Jo's team`);
      expect(hostProgram({ ...options, dataDir })).toBe(
        `${base} '${cwd}\\Jo''s team'`,
      );
    }
  });

  it.runIf(process.platform === "darwin")(
    "pins the approved root in the installed launchd definition",
    () => {
      const root = mkdtempSync(join(tmpdir(), "eta-service-"));
      try {
        const home = join(root, "Test User");
        const bin = join(root, "bin");
        const dataDir = defaultDataDir(home);
        mkdirSync(home);
        mkdirSync(bin);
        // This fixture is both the synthetic account database and the *only* launchctl on PATH.
        writeFileSync(join(bin, "sh"), '#!/bin/sh\nprintf %s "$HOME"\n', {
          mode: 0o755,
        });
        writeFileSync(
          join(bin, "launchctl"),
          '#!/bin/sh\n[ "$1" != print ]\n',
          { mode: 0o755 },
        );
        const run = spawnSync(
          process.execPath,
          [main, "--data-dir", dataDir, "install-service"],
          {
            env: { HOME: home, PATH: bin, ETA_DATA_DIR: join(root, "other") },
            encoding: "utf8",
          },
        );
        expect(run.status, run.stderr).toBe(0);
        const definition = readFileSync(
          join(home, "Library", "LaunchAgents", "io.eta.host.plist"),
          "utf8",
        );
        expect(definition).toContain(
          `<string>--data-dir</string><string>${dataDir}</string>`,
        );
        const service = new URL("../src/upgrade/service.ts", import.meta.url)
          .href;
        const pinned = spawnSync(
          process.execPath,
          [
            "-e",
            `
          import { findHostService } from ${JSON.stringify(service)};
          console.log((await findHostService(Bun.argv[1], "upgrade"))?.program);
        `,
            dataDir,
          ],
          { env: { HOME: home, PATH: bin }, encoding: "utf8" },
        );
        expect(pinned.status, pinned.stderr).toBe(0);
        expect(pinned.stdout.trim()).toBe(process.execPath);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("pasting the default host's reset in a shell targeting another profile still resets only the default", () => {
    const root = mkdtempSync(join(tmpdir(), "eta-program-"));
    try {
      const home = join(root, "Jo's home");
      const dataDir = defaultDataDir(home);
      const other = join(root, "other profile");
      for (const dir of [dataDir, other]) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.json"), JSON.stringify(dir));
      }
      const command = `${hostProgram({ main, dataDir })} reset --yes`;
      const win = process.platform === "win32";
      const result = spawnSync(
        win ? "powershell" : "sh",
        win ? ["-NoProfile", "-Command", command] : ["-c", command],
        {
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            ETA_DATA_DIR: other,
          },
          encoding: "utf8",
        },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(existsSync(join(dataDir, "config.json"))).toBe(false);
      expect(readFileSync(join(other, "config.json"), "utf8")).toBe(
        JSON.stringify(other),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it.runIf(process.platform === "win32")(
    "service ownership follows the account profile, not a domain network home",
    () => {
      const dataDir = defaultDataDir(homedir());
      const script = `import {ownsHostUnit} from ${JSON.stringify(new URL("../src/upgrade/service.ts", import.meta.url).href)}; console.log(JSON.stringify(Bun.argv.slice(1).map(ownsHostUnit)));`;
      const checked = spawnSync(
        process.execPath,
        ["-e", script, dataDir, "Z:\\network\\.eta"],
        {
          env: { ...process.env, HOMEDRIVE: "Z:", HOMEPATH: "\\network" },
          encoding: "utf8",
        },
      );
      expect(checked.status, checked.stderr).toBe(0);
      expect(JSON.parse(checked.stdout)).toEqual([true, false]);
    },
  );
});
