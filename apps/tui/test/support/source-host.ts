import type { ProcessEnv } from "node:process";
import type { HostProgram } from "../../src/connection/types";
import { resolve } from "node:path";
import process from "node:process";

/** The host run from source by this runtime: what a temporary host is in these tests. */
export const SOURCE_HOST: HostProgram = {
  command: process.execPath,
  args: [
    resolve(import.meta.dirname, "../../../eta/src/main.ts"),
    "--no-llm",
    "--no-web",
  ],
};

/**
 * An environment for a host child process whose `~/.eta` lands in `home`, and whose
 * `upgrade.check` asks a closed port instead of GitHub.
 */
export function childEnv(home: string): ProcessEnv {
  return {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    ETA_RELEASES_URL: "http://127.0.0.1:9/releases",
    ETA_TOKEN: "",
  };
}
