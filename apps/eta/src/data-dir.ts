import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

/**
 * Resolve the host data directory: `--data-dir` flag > `ETA_DATA_DIR` env var > `~/.eta`.
 */
export function resolveDataDir(
  cliDataDir?: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const flag = cliDataDir?.trim();
  if (flag !== undefined && flag !== "") return resolve(flag);
  const envDir = env.ETA_DATA_DIR?.trim();
  if (envDir !== undefined && envDir !== "") return resolve(envDir);
  return join(homedir(), ".eta");
}
