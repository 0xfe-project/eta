/**
 * The gateway inside the host: CPA (started when there is something for it to serve), the
 * account and catalog reader over it, and the model layer's view of it.
 *
 * The host's model layer calls CPA's `/v1` directly, with CPA's key; nothing outside this process
 * knows that key.
 */
import type { CpaClient, CpaConfig } from "@cpajs/cpa-lite/client";
import type { Connector, ConnectorContext } from "./connectors";
import type { GatewayModels } from "./models";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { Codex } from "./codex";
import { Cpa } from "./cpa";
import { Gateway } from "./gateway";
import { Gemini } from "./gemini";
import { XAI } from "./xai";

export interface LlmOptions {
  /** Merged over CPA's generated config: how a test points an upstream at a fake server. */
  cpaExtra?: CpaConfig | undefined;
  /** Where the connectors log in and check keys; tests point them at fakes. */
  endpoints?: { codexIssuer?: string; gemini?: string } | undefined;
}

export interface LlmRuntime {
  readonly gateway: Gateway;
  /** Stop CPA. */
  close: () => Promise<void>;
}

/**
 * Open the gateway under the data directory and point the model layer at it.
 *
 * CPA starts now only when it has something to serve: a credential file, an API key in its
 * config (or in the Go gateway's `providers.json`, or in the test overrides). Otherwise it waits
 * for the first login or key: until then the gateway reads as having no accounts, and nothing
 * that only reads starts it. Resolves with nothing when CPA should start now and cannot; the
 * reason goes to `warn`.
 */
export async function openLlm(
  options: LlmOptions & {
    dataDir: string;
    models: GatewayModels;
    warn: (message: string) => void;
  },
): Promise<LlmRuntime | undefined> {
  const { warn, models } = options;
  const stateDir = join(options.dataDir, "llm");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  let cpa: Cpa | undefined;
  let starting: Promise<Cpa> | undefined;
  let closed = false;
  const client = (): CpaClient => {
    if (cpa === undefined) throw new Error("the gateway has not been started");
    return cpa.client;
  };
  const context: ConnectorContext = { cpa: client, warn };
  const connectors: Connector[] = [
    new Codex(context, options.endpoints?.codexIssuer),
    new XAI(context),
    new Gemini(context, options.endpoints?.gemini),
  ];
  const gateway = new Gateway({
    cpa: () => cpa?.client,
    start: async () => {
      await start();
    },
    connectors,
    catalogPath: join(stateDir, "models.json"),
  });
  async function attach(): Promise<void> {
    if (cpa === undefined) return;
    models.attach({ baseUrl: cpa.baseUrl, key: cpa.accessKey });
    // Sessions that resume at startup name models of this provider, so the catalog is in
    // before the host serves anything.
    try {
      await models.update(await gateway.models());
    } catch (error) {
      warn(`[eta] llm: could not read the model catalog: ${String(error)}`);
    }
  }
  /** Start CPA once; callers at the same time share the start, and a failed one is tried again. */
  function start(): Promise<Cpa> {
    if (cpa !== undefined) return Promise.resolve(cpa);
    starting ??= (async () => {
      try {
        const started = await Cpa.start({
          dataDir: options.dataDir,
          stateDir,
          extra: options.cpaExtra,
          warn,
        });
        if (closed) {
          await started.stop();
          throw new Error("the gateway was closed");
        }
        cpa = started;
        await attach();
        // A CPA started again listens somewhere else.
        started.onRestarted(() => void attach());
        return started;
      } finally {
        starting = undefined;
      }
    })();
    return starting;
  }
  if (hasSources(stateDir, options.cpaExtra)) {
    try {
      await start();
    } catch (error) {
      warn(`[eta] llm: the gateway did not start: ${String(error)}`);
      return undefined;
    }
  }

  return {
    gateway,
    close: async () => {
      closed = true;
      await starting?.catch(() => {});
      await cpa?.stop();
    },
  };
}

/**
 * Whether CPA has anything to serve: a credential file under `auths/`, a key under `api-keys` in
 * its config, a Google AI Studio key in the Go gateway's `providers.json` it has not moved yet,
 * or keys in the test overrides. Read from the files, without starting CPA.
 */
function hasSources(stateDir: string, extra?: CpaConfig | undefined): boolean {
  const anyKeys = (keys: unknown): boolean =>
    typeof keys === "object" &&
    keys !== null &&
    Object.values(keys).some(
      (groups) =>
        Array.isArray(groups) &&
        groups.some(
          (group: unknown) =>
            typeof group === "object" &&
            group !== null &&
            Array.isArray((group as { keys?: unknown }).keys) &&
            (group as { keys: unknown[] }).keys.length > 0,
        ),
    );
  if (anyKeys(extra?.["api-keys"])) return true;
  try {
    if (
      readdirSync(join(stateDir, "auths")).some((name) =>
        name.endsWith(".json"),
      )
    )
      return true;
  } catch {
    // No credential files.
  }
  try {
    const config = parseYaml(
      readFileSync(join(stateDir, "config.yaml"), "utf8"),
    ) as { "api-keys"?: unknown } | null;
    if (anyKeys(config?.["api-keys"])) return true;
  } catch {
    // No config, or none CPA wrote.
  }
  try {
    const legacy = JSON.parse(
      readFileSync(join(stateDir, "providers.json"), "utf8"),
    ) as { gemini?: unknown };
    if (Array.isArray(legacy.gemini) && legacy.gemini.length > 0) return true;
  } catch {
    // None left from the Go gateway.
  }
  return false;
}
