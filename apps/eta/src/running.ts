/**
 * Which host already serves this data directory: what `eta-host running` prints, so the desktop app
 * opens that one instead of starting a second over the same database.
 *
 * Two ways to know. A host says so itself: once listening it writes `<dataDir>/running-host.json`
 * (its pid, where it listens, its token file) and takes it away when it stops. A host from before
 * that, or one whose record a crash left behind, is not believed on its word: the pid has to be
 * alive and `/up` has to answer. Then the service the computer's own manager runs (systemd,
 * launchd, a Windows service or task), which an older build did not record, asked where its flags
 * say it listens. That service keeps its data in the account's own home, so it is only looked for
 * there: a host started with another home has a data directory of its own.
 */
import type { ServiceStatus } from "@eta/daemon";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { isLoopback } from "./access";
import { RUN_OPTIONS } from "./cli";
import { resolveDataDir } from "./data-dir";
import { accountHome } from "./program";
import { askUp, installedManager, sameFile, upUrl } from "./upgrade/service";

/** What a running host writes about itself. */
export interface RunningRecord {
  pid: number;
  /** The address it listens on, a tailnet address already resolved. */
  hostname: string;
  port: number;
  /** Where its token is, when it asks for one. */
  tokenFile: string | null;
  /** The active managed tunnel's external HTTPS URL, when present. */
  tunnelUrl?: string | null;
  version: string;
}

/** A host to open, as `eta-host running` says it. */
export interface RunningHost {
  /** The origin a page on this computer reaches it at. */
  address: string;
  /** The file its token is in, when it asks for one. */
  tokenFile: string | null;
  /** The active managed tunnel's external HTTPS URL, when present. */
  tunnelUrl?: string;
  /** How it was found. */
  from: "record" | "service";
}

const recordPath = (dataDir: string): string =>
  join(dataDir, "running-host.json");

/** Write the record; what is returned takes it away again, if it is still this process's. */
export function recordRunning(
  dataDir: string,
  record: RunningRecord,
): () => void {
  const path = recordPath(dataDir);
  writeFileSync(path, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  return () => {
    if (readRecord(dataDir)?.pid === record.pid) rmSync(path, { force: true });
  };
}

function readRecord(dataDir: string): RunningRecord | undefined {
  try {
    const record = JSON.parse(
      readFileSync(recordPath(dataDir), "utf8"),
    ) as RunningRecord;
    return typeof record.pid === "number" && typeof record.port === "number"
      ? record
      : undefined;
  } catch {
    return undefined;
  }
}

/** Where a page on this computer reaches a host listening on `hostname`. */
export function localOrigin(hostname: string, port: number): string {
  let host = hostname;
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  if (host.includes(":")) host = `[${host}]`;
  return `http://${host}:${String(port)}`;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A computer's service, in the parts this needs. */
interface InstalledHost {
  argv: string[];
  status: () => Promise<ServiceStatus>;
}

export interface FindOptions {
  dataDir: string;
  /** The rest is here for a test. */
  pid?: number;
  isAlive?: (pid: number) => boolean;
  up?: (url: string) => Promise<boolean>;
  installed?: () => Promise<InstalledHost | undefined>;
  /** The data directory in the account's own home; undefined when nothing says where that is. */
  accountDataDir?: () => string | undefined;
}

function accountDataDir(): string | undefined {
  const home = accountHome(process.platform);
  return home === undefined ? undefined : join(home, ".eta");
}

async function computerService(): Promise<InstalledHost | undefined> {
  const installed = await installedManager();
  return installed === undefined
    ? undefined
    : { argv: installed.argv, status: installed.manager.status };
}

/** The host serving `dataDir` that is not this process; undefined when there is none. */
export async function findRunningHost(
  options: FindOptions,
): Promise<RunningHost | undefined> {
  const { dataDir } = options;
  const self = options.pid ?? process.pid;
  const isAlive = options.isAlive ?? alive;
  const up = options.up ?? askUp;

  const record = readRecord(dataDir);
  if (record !== undefined && record.pid !== self && isAlive(record.pid)) {
    const address = localOrigin(record.hostname, record.port);
    if (await up(`${address}/up`))
      return {
        address,
        tokenFile: record.tokenFile,
        ...(typeof record.tunnelUrl === "string" && record.tunnelUrl !== ""
          ? { tunnelUrl: record.tunnelUrl }
          : {}),
        from: "record",
      };
  }

  // Only where the account's home is known to be another is the service not looked for.
  const own = (options.accountDataDir ?? accountDataDir)();
  if (
    own !== undefined &&
    resolve(own) !== resolve(dataDir) &&
    !sameFile(own, dataDir)
  )
    return undefined;

  // No service manager here, or none that answers: that is no service.
  const service = await (options.installed ?? computerService)().catch(
    () => undefined,
  );
  if (service === undefined) return undefined;
  const status = await service.status().catch(() => undefined);
  if (status?.running !== true || status.pid === self) return undefined;
  const args = service.argv.slice(1);
  let url: string;
  try {
    url = await upUrl(args);
  } catch {
    return undefined;
  }
  if (!(await up(url))) return undefined;
  const { values } = parseArgs({
    args,
    options: RUN_OPTIONS,
    strict: false,
    allowPositionals: true,
  });
  if (typeof values["data-dir"] === "string") {
    const serviceDataDir = resolveDataDir(values["data-dir"]);
    if (
      resolve(serviceDataDir) !== resolve(dataDir) &&
      !sameFile(serviceDataDir, dataDir)
    )
      return undefined;
  }
  // A loopback host gates itself too while Tailscale HTTPS is on (`--tailscale-serve`, or the
  // setting the app saved) or when a managed tunnel is configured, and its argv does not say so:
  // the token file it would use is there.
  const tunnelOn =
    values.tunnel === true ||
    (typeof values["tunnel-token"] === "string" &&
      values["tunnel-token"].trim() !== "");
  const defaultTokenFile = join(dataDir, "access-token");
  const tokenFile =
    typeof values["token-file"] === "string"
      ? values["token-file"]
      : !tunnelOn &&
          isLoopback(String(values.host)) &&
          values["tailscale-serve"] !== true &&
          !existsSync(defaultTokenFile)
        ? null
        : defaultTokenFile;
  return {
    address: url.slice(0, -"/up".length),
    tokenFile,
    from: "service",
  };
}
