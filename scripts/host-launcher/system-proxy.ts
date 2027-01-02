/**
 * The system proxy, for the host download that happens before a host exists to read it.
 *
 * `eta-bootstrap` downloads the host with Bun's fetch, which reads HTTP(S)_PROXY from the
 * environment and knows nothing of macOS's `scutil --proxy` settings. Launched from the Dock,
 * the app has neither. Put the system proxy into this process's environment before the download:
 * the same detection the host uses (`initializeNetwork`) decides, so an environment that already
 * names a proxy wins, and a PAC-only or SOCKS-only setup stays direct.
 *
 * Only `process.env` is touched: `hostEnvironment()` took its snapshot at load, so the host this
 * process starts later still detects the system proxy itself and reports `system` as its source.
 */
import type { SystemProxy } from "../../packages/eta-server/src/network";
import process from "node:process";
import {
  initializeNetwork,
  readSystemProxy,
} from "../../packages/eta-server/src/network";

export async function applySystemProxyToDownload(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  detect: () => Promise<SystemProxy> = readSystemProxy,
): Promise<void> {
  if (platform !== "darwin") return;
  await initializeNetwork({ mode: "system" }, env, detect);
}
