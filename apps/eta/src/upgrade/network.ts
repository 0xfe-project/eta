/**
 * Proxy settings for the upgrade command and the worker it hands work to.
 *
 * They are separate processes from the host, so they cannot rely on the environment the host
 * prepared at startup. Read the same saved network config and detect the system proxy in time for
 * the release lookup and download that follow.
 */
import type { NetworkConfig } from "@eta/client-contracts";
import type { NetworkStatus, SystemProxy } from "@eta/server";
import { join } from "node:path";
import process from "node:process";
import {
  initializeNetwork,
  ProviderConfigStore,
  readSystemProxy,
} from "@eta/server";

export async function initializeUpgradeNetwork(
  dataDir: string,
  env: Record<string, string | undefined> = process.env,
  detect: () => Promise<SystemProxy> = readSystemProxy,
): Promise<NetworkStatus> {
  let network: NetworkConfig | undefined;
  try {
    const { config } = await new ProviderConfigStore({
      path: join(dataDir, "config.json"),
    }).read();
    network = config.network;
  } catch {
    // A broken config must not stop an upgrade: system detection is still a safe default.
  }
  return await initializeNetwork(network ?? { mode: "system" }, env, detect);
}
