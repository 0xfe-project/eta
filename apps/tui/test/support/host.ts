/**
 * Real hosts for the connection tests: an in-process host on a free loopback port in a temp
 * directory, and the command line that runs the host from source as a child process.
 */
import type { Host, HostOptions } from "@eta/app/src/host";
import type { AddressInfo } from "node:net";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { startHost } from "@eta/app/src/host";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { afterEach } from "xmas:test";
import { tempDir } from "./temp";

export { childEnv, SOURCE_HOST } from "./source-host";

const hosts = new Set<Host>();

afterEach(async () => {
  for (const host of [...hosts]) await closeHost(host);
});

export interface TestHostOptions {
  /** Puts the host behind the token gate with this token. */
  token?: string;
  /** Reuse a port and data directory, to restart "the same" host. */
  port?: number;
  dataDir?: string;
  /** What `upgrade.check` answers as the host's build; the default makes no network request. */
  version?: string;
  /** Anything else for `startHost`. */
  overrides?: Partial<HostOptions>;
}

/** A loopback address nothing answers on: where a connector without a fake logs in. */
export const UNREACHABLE = "http://127.0.0.1:9";

/**
 * The gateway's options with every connector that logs in to a provider on the internet pointed
 * at `UNREACHABLE`, unless the test gave it a fake. No gateway stays no gateway.
 */
export function offlineGateway(llm: HostOptions["llm"]): HostOptions["llm"] {
  if (llm === undefined || llm === false) return llm;
  const given = llm === true ? {} : llm;
  return {
    ...given,
    endpoints: {
      codexIssuer: UNREACHABLE,
      gemini: UNREACHABLE,
      ...given.endpoints,
    },
  };
}

export async function testHost(options: TestHostOptions = {}): Promise<Host> {
  const dataDir = options.dataDir ?? (await tempDir("eta-tui-host-"));
  let tokenFile: string | undefined;
  if (options.token !== undefined) {
    tokenFile = join(dataDir, "test-token");
    await writeFile(tokenFile, options.token);
  }
  const version = options.version ?? "dev";
  const host = await startHost({
    dataDir,
    port: options.port ?? 0,
    // Scripted models: the subject is the connection, and a real provider needs the network.
    models: fakeModels([
      assistantMessage({ content: [{ type: "text", text: "fake answer" }] }),
    ]) as never,
    home: dataDir,
    network: false,
    runtimes: false,
    // `upgrade.check` asks GitHub for the latest release unless told otherwise.
    upgrade: {
      version,
      releases: { latest: async () => ({ version }) as never },
      findToken: async () => ({}) as never,
      findService: async () => undefined,
    },
    ...(tokenFile === undefined ? {} : { tokenFile }),
    ...options.overrides,
    llm: offlineGateway(options.overrides?.llm),
  });
  hosts.add(host);
  return host;
}

export async function closeHost(host: Host): Promise<void> {
  if (!hosts.delete(host)) return;
  await host.close();
}

export function baseUrl(host: Host): string {
  return `http://127.0.0.1:${host.port}`;
}

/** A loopback port nothing listens on: bound once, then released. */
export async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
