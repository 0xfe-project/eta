import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

/**
 * Returns whether the current environment represents CI (`process.env.CI` set
 * to a truthy value other than `""`, `"0"`, or `"false"`).
 */
export function isCiEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.CI;
  if (raw === undefined) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized !== "" && normalized !== "0" && normalized !== "false";
}

/**
 * Default `-j` worker count for `nsh test`.
 *
 * Each test file runs on its own QuickJS engine, and `nsh-testing` hardcodes a
 * 5 s `WAIT` budget for first render (`crates/nsh-testing/src/headless/mod.rs`).
 * On CI runners (2-4 cores) where Turbo runs sibling tasks concurrently, `-j 2`
 * oversubscribes CPU during cold starts and pushes first render past 5 s.
 * Run serially (`-j 1`) on CI while keeping `-j 2` on local developer machines.
 */
export function defaultClientTestJobs(
  env: NodeJS.ProcessEnv = process.env,
): number {
  return isCiEnvironment(env) ? 1 : 2;
}

/**
 * Derives the `nsh` CLI argument list for `scripts/nsh-client.ts`, injecting
 * `-j <jobs>` immediately after `test` when no job count or help flag is given.
 */
export function resolveNshClientArgs(
  rawArgs: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (rawArgs[0] !== "test") return [...rawArgs];
  const separator = rawArgs.indexOf("--");
  const flagArgs =
    separator === -1 ? rawArgs.slice(1) : rawArgs.slice(1, separator);
  if (flagArgs.includes("--help") || flagArgs.includes("-h")) {
    return [...rawArgs];
  }
  const jobsGiven = flagArgs.some(
    (arg) =>
      arg === "-j" ||
      arg === "--jobs" ||
      arg.startsWith("--jobs=") ||
      /^-j.+/.test(arg),
  );
  if (jobsGiven) return [...rawArgs];
  return [
    "test",
    "-j",
    String(defaultClientTestJobs(env)),
    ...rawArgs.slice(1),
  ];
}

export const HARMONYOS_RUNNER_LOCK_FILE = "harmonyos-runner.Cargo.lock";

/**
 * Pre-seeds `.nsh/harmonyos/runner/Cargo.lock` from the repo-tracked lockfile so
 * `nsh-platform-harmonyos` builds keep compatible transitive crate resolutions.
 */
export function seedHarmonyosRunnerCargoLock(
  clientDir: string,
): string | undefined {
  const source = join(clientDir, HARMONYOS_RUNNER_LOCK_FILE);
  if (!existsSync(source)) return undefined;
  const runnerDir = join(clientDir, ".nsh", "harmonyos", "runner");
  mkdirSync(runnerDir, { recursive: true });
  const target = join(runnerDir, "Cargo.lock");
  copyFileSync(source, target);
  return target;
}

function cargoLockStringField(line: string, key: string): string | undefined {
  if (!line.startsWith(key)) return undefined;
  const rest = line.slice(key.length).trimStart();
  if (!rest.startsWith("=")) return undefined;
  const value = rest.slice(1).trim();
  return value.startsWith('"') && value.endsWith('"') && value.length >= 2
    ? value.slice(1, -1)
    : undefined;
}

/** Returns every resolved `version` recorded for `packageName` in a Cargo.lock file. */
export function cargoLockVersionsOf(
  lockText: string,
  packageName: string,
): string[] {
  const versions: string[] = [];
  let inPackage = false;
  let name: string | undefined;
  let version: string | undefined;

  const flush = () => {
    if (name === packageName && version !== undefined) {
      versions.push(version);
    }
    name = undefined;
    version = undefined;
  };

  for (const rawLine of lockText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("[")) {
      flush();
      inPackage = line === "[[package]]";
      continue;
    }
    if (!inPackage) continue;
    const parsedName = cargoLockStringField(line, "name");
    if (parsedName !== undefined) {
      name = parsedName;
      continue;
    }
    const parsedVersion = cargoLockStringField(line, "version");
    if (parsedVersion !== undefined) {
      version = parsedVersion;
    }
  }
  flush();
  return versions;
}

/** Ensures Cargo did not resolve multiple copies of critical HarmonyOS crates. */
export function assertUniqueHarmonyosCargoCrates(
  lockText: string,
  crateNames: readonly string[] = [
    "nsh-platform-harmonyos",
    "ohos-xcomponent-binding",
    "ohos-arkui-binding",
  ],
): void {
  for (const crateName of crateNames) {
    const versions = cargoLockVersionsOf(lockText, crateName);
    if (versions.length > 1) {
      throw new Error(
        `HarmonyOS runner Cargo.lock resolved multiple versions of ${crateName}: ${versions.join(", ")}`,
      );
    }
  }
}
