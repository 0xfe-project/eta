/**
 * Which shell a person's terminal runs, and with what environment.
 *
 * A terminal is a person at a keyboard, so it gets the shell they log in with, started as a login
 * shell: their profile sets PATH and the rest the way a new terminal window would. That is not the
 * shell eta runs its own scripts with (`/bin/sh`, or Git's `sh.exe` on Windows): those are
 * scripts, and want the same shell everywhere.
 *
 * POSIX: `$SHELL`, then the account's login shell (the user database: `getent passwd`, or
 * `/etc/passwd`, on Linux; `dscl` on macOS), then zsh, bash, and `/bin/sh`. Windows: PowerShell 7 (`pwsh`),
 * Windows PowerShell, Git's `sh.exe`, then `cmd.exe`. `ETA_TERMINAL_SHELL`, a full path, comes
 * before all of them.
 */
import type { Platform } from "node:process";
import { execFileSync } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import process from "node:process";
import { localWindowsProbe, windowsShell } from "@eta/ssh";

export interface TerminalShell {
  file: string;
  args: string[];
  env: Record<string, string>;
}

/** What `findShell` looks at; a test passes its own. */
export interface ShellProbe {
  platform: Platform;
  env: Readonly<Record<string, string | undefined>>;
  /** The account's login shell, when the system says one. */
  loginShell: () => string | undefined;
  /** Can this file be run. */
  runnable: (path: string) => boolean;
  /** Git's `sh.exe`, when Git for Windows is installed. */
  gitShell: () => string | undefined;
}

const runnable = (path: string): boolean => {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform === "win32") return true;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** Whether `command` resolves to a runnable binary on `pathEnv` (or directly when given a path). */
export function commandExists(
  command: string,
  pathEnv: string = process.env.PATH ?? "",
): boolean {
  if (command === "") return false;
  if (command.includes("/") || command.includes("\\")) return runnable(command);
  const windows = process.platform === "win32";
  const exts =
    windows && !/\.[^\\/]+$/.test(command)
      ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .filter((ext) => ext !== "")
      : [];
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue;
    const direct = join(dir, command);
    if (runnable(direct)) return true;
    for (const ext of exts) {
      if (runnable(`${direct}${ext}`)) return true;
    }
  }
  return false;
}

/**
 * The account's login shell, from the user database. Not `os.userInfo().shell`: Bun answers that
 * from `$SHELL` (and `unknown` without it), which is exactly what a service does not have.
 */
export function accountShell(
  platform: Platform = process.platform,
  run: (file: string, args: string[]) => string = (file, args) =>
    execFileSync(file, args, { encoding: "utf8" }),
  passwd: () => string = () => readFileSync("/etc/passwd", "utf8"),
): string | undefined {
  if (platform === "win32") return undefined;
  const { uid, username } = userInfo();
  const fromLine = (line: string | undefined) => {
    const shell = line?.trim().split(":")[6];
    return shell !== undefined && shell !== "" ? shell : undefined;
  };
  if (platform === "darwin") {
    try {
      // `UserShell: /bin/zsh`
      const found = /UserShell:\s*(\S+)/.exec(
        run("dscl", [".", "-read", `/Users/${username}`, "UserShell"]),
      );
      if (found?.[1] !== undefined) return found[1];
    } catch {
      // No directory service answer: what the defaults give.
    }
    return undefined;
  }
  try {
    // NSS, so an account from LDAP or systemd-homed is found too.
    const shell = fromLine(run("getent", ["passwd", String(uid)]));
    if (shell !== undefined) return shell;
  } catch {
    // No getent (a minimal image): the file.
  }
  try {
    return fromLine(
      passwd()
        .split("\n")
        .find((line) => line.split(":")[2] === String(uid)),
    );
  } catch {
    return undefined;
  }
}

export const localShellProbe: ShellProbe = {
  platform: process.platform,
  env: process.env,
  loginShell: () => accountShell(),
  runnable,
  gitShell: () => {
    try {
      return windowsShell({ ...localWindowsProbe, env: process.env });
    } catch {
      return undefined;
    }
  },
};

/**
 * Variables a login on POSIX starts from; the login shell's profile does the rest. What the host
 * or the daemon was started with beyond these (its own settings, tokens a service was handed)
 * is not the person's environment and stays out.
 */
const POSIX_KEEP = new Set([
  "HOME",
  "USER",
  "LOGNAME",
  "PATH",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TMPDIR",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "DBUS_SESSION_BUS_ADDRESS",
  "SSH_AUTH_SOCK",
]);
const POSIX_KEEP_PREFIX = ["LC_", "XDG_"];

/** The shells a POSIX machine is tried for, after `$SHELL` and the login shell. */
const POSIX_FALLBACK = [
  "/bin/zsh",
  "/usr/bin/zsh",
  "/usr/local/bin/zsh",
  "/opt/homebrew/bin/zsh",
  "/bin/bash",
  "/usr/bin/bash",
  "/usr/local/bin/bash",
  "/opt/homebrew/bin/bash",
  "/bin/sh",
];

/** The first of `names` on `PATH`, Windows-style (`;`, `.exe`). */
function onWindowsPath(
  probe: ShellProbe,
  names: readonly string[],
): string | undefined {
  const path = probe.env.PATH ?? probe.env.Path ?? "";
  for (const name of names) {
    for (const dir of path.split(";")) {
      if (dir === "") continue;
      const file = `${dir.replace(/[\\/]+$/, "")}\\${name}`;
      if (probe.runnable(file)) return file;
    }
  }
  return undefined;
}

export function findShell(probe: ShellProbe = localShellProbe): TerminalShell {
  return probe.platform === "win32"
    ? windowsTerminalShell(probe)
    : posixShell(probe);
}

/** How a shell is started as a person's: by its name. */
function argsFor(file: string, windows: boolean): string[] {
  const name = (file.split(/[\\/]/).at(-1) ?? file)
    .toLowerCase()
    .replace(/\.exe$/, "");
  if (name === "pwsh" || name === "powershell") return ["-NoLogo"];
  if (name === "cmd") return [];
  // Git's sh reads `/etc/profile` with `--login`; elsewhere `-l` is the same (zsh, bash, dash,
  // fish and ksh all take it).
  return windows ? ["--login", "-i"] : ["-l"];
}

function posixShell(probe: ShellProbe): TerminalShell {
  const given = [probe.env.SHELL, probe.loginShell()].filter(
    (path): path is string =>
      typeof path === "string" &&
      isAbsolute(path) &&
      !path.endsWith("/nologin") &&
      !path.endsWith("/false"),
  );
  const chosen = probe.env.ETA_TERMINAL_SHELL;
  const file =
    (chosen !== undefined && chosen !== "" ? chosen : undefined) ??
    [...given, ...POSIX_FALLBACK].find((path) => probe.runnable(path)) ??
    "/bin/sh";
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(probe.env)) {
    if (typeof value !== "string") continue;
    if (POSIX_KEEP.has(key) || POSIX_KEEP_PREFIX.some((p) => key.startsWith(p)))
      env[key] = value;
  }
  env.SHELL = file;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.PATH ??= "/usr/local/bin:/usr/bin:/bin";
  // A login shell reads the profile, which is where PATH is made.
  return { file, args: argsFor(file, false), env };
}

function windowsTerminalShell(probe: ShellProbe): TerminalShell {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(probe.env)) {
    // The host's and the daemon's own settings are not the person's.
    if (typeof value === "string" && !/^ETA_/i.test(key)) env[key] = value;
  }
  env.TERM = "xterm-256color";
  const root = probe.env.SystemRoot ?? probe.env.windir ?? "C:\\Windows";
  const chosen = probe.env.ETA_TERMINAL_SHELL;
  const file =
    (chosen !== undefined && chosen !== "" ? chosen : undefined) ??
    onWindowsPath(probe, ["pwsh.exe"]) ??
    [`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`].find(
      (path) => probe.runnable(path),
    ) ??
    probe.gitShell() ??
    probe.env.ComSpec ??
    probe.env.COMSPEC ??
    `${root}\\System32\\cmd.exe`;
  const args = argsFor(file, true);
  if (args[0] === "--login") {
    // Git's tools first, as eta's own scripts have them. `CHERE_INVOKING`: its profile stays in
    // the directory it was started in instead of going home.
    const usrBin = file.replace(/[\\/][^\\/]+$/, "");
    const bin = `${usrBin.replace(/[\\/]usr[\\/]bin$/i, "")}\\bin`;
    const key =
      Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
    env[key] = [usrBin, bin, env[key] ?? ""].join(";");
    env.CHERE_INVOKING = "1";
  }
  return { file, args, env };
}
