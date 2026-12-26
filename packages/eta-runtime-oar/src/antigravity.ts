import type {
  AvailableInstallation,
  ListModelsResult,
  ModelLister,
} from "@botiverse/oar";
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

// agy 1.6.4 honors this on both "models" and ACP workers. Leave real SSH sessions and
// explicit storage choices alone. Never send a synthetic SSH environment to tools.
const fileEnv = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true" };

/** Only metadata, including enough to notice a replaced or removed login inside the catalog TTL. */
async function antigravityFile(): Promise<string | undefined> {
  const {
    GEMINI_HOME,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE,
    SSH_CONNECTION,
    SSH_CLIENT,
    SSH_TTY,
  } = process.env;
  if (
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE ||
    SSH_CONNECTION ||
    SSH_CLIENT ||
    SSH_TTY
  )
    return undefined;
  const dir = join(
    GEMINI_HOME || join(homedir(), ".gemini"),
    "antigravity-cli",
  );
  for (const name of [
    "antigravity-oauth-token-unified",
    "antigravity-oauth-token",
  ]) {
    const path = join(dir, name);
    const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (
      file?.isFile() &&
      file.size > 0 &&
      (!process.getuid || file.uid === process.getuid())
    ) {
      return `${path}:${file.ino}:${file.mtimeMs}:${file.size}`;
    }
  }
}

/** OAR 0.155 also tags ACP errors that merely mention "auth" as unauthenticated. */
function checked(result: ListModelsResult): ListModelsResult {
  if (
    result.kind === "unauthenticated" &&
    result.detail !== undefined &&
    !/^(?:authentication required|please sign in|not logged in|unauthenticated)[.!]?$/i.test(
      result.detail.trim(),
    )
  ) {
    throw new Error(result.detail);
  }
  return result;
}

export async function antigravityFallback(
  list: ModelLister,
  installation: AvailableInstallation,
  native: ListModelsResult,
  deadline: number,
) {
  checked(native);
  const file = await antigravityFile();
  // If metadata becomes inaccessible, re-probe natively. A continued filesystem
  // error on fallback is reported on this runtime's row by the catalog.
  const current = () =>
    antigravityFile().then(
      (next) => file === next,
      () => false,
    );
  if (file === undefined) return { current };
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("Antigravity model listing timed out");
  const listed = checked(
    await list(installation, { timeoutMs: remaining, env: fileEnv }),
  );
  if (listed.kind === "unsupported") throw new Error(listed.reason);
  return { listed, current, env: listed.kind === "ok" ? fileEnv : undefined };
}
