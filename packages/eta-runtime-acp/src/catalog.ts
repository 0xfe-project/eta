/**
 * Which ACP agents this machine has, and what each can be set to.
 *
 * The list is the config file's. For each agent, looking costs a process: start the command, say
 * `initialize`, open a session in an empty directory to read its config options (its models and
 * reasoning levels), and let it go. So an answer is kept five minutes, and dropped when the
 * agent's configuration changes. A session that opens for real tells what it saw too.
 */
import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import type {
  AcpAgentConfig,
  AcpAgentView,
  AcpTestResult,
  AgentRuntimeInfo,
  AgentRuntimeModel,
} from "@eta/client-contracts";
import type { RuntimeCapabilities } from "@eta/server";
import type { AcpConfigFile } from "./config";
import type { AcpChoices, AcpModelCapabilityLookup } from "./models";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { env, pid } from "node:process";
import { acpRuntimeId } from "./config";
import { acpRuntimeCapabilities, isAuthError } from "./delegate";
import {
  choicesOf,
  effortValuesOf,
  mergeLearnedModels,
  modelsOf,
} from "./models";
import { AcpProcess, AcpStartError, messageOf, methods } from "./process";

/** What an agent's view says before anything answered: its command is there, nothing more. */
export const NOT_CHECKED = "Checking…";
const SIGN_IN = "Sign in from a terminal on this machine first.";

interface Probe {
  status: AcpAgentView["status"];
  version?: string;
  detail?: string;
  agentName?: string;
  authMethods?: string[];
  models: AgentRuntimeModel[];
  capabilities?: RuntimeCapabilities;
}

interface Entry {
  /** The configuration the answer is about: another one is another question. */
  key: string;
  probe: Probe;
  at: number;
}

export interface AcpCatalogOptions {
  config: AcpConfigFile;
  /** How long an answer is good for. Default five minutes. */
  ttlMs?: number;
  /** How long an agent may take to answer each step. Default twenty seconds. */
  timeoutMs?: number;
  /** Optional path to persist learned per-`(runtime, modelId)` `thought_level` options. */
  thoughtLevelsCachePath?: string;
  /** Optional capability lookup (e.g. Host-side `models.dev` cache) to skip probing non-reasoning models. */
  modelCapabilities?: AcpModelCapabilityLookup;
  warn?: (message: string) => void;
}

interface PersistedLearnedAgent {
  key: string;
  efforts: Record<string, string[]>;
  updatedAt: number;
}

interface PersistedLearnedFile {
  version: 1;
  agents: Record<string, PersistedLearnedAgent>;
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, idx) => value === b[idx]);
}

function timed<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${what} did not answer in time`)),
        ms,
      );
    }),
  ]).finally(() => clearTimeout(timer));
}

export class AcpCatalog {
  readonly #config: AcpConfigFile;
  readonly #ttlMs: number;
  readonly #timeoutMs: number;
  readonly #thoughtLevelsCachePath: string | undefined;
  readonly #modelCapabilities: AcpModelCapabilityLookup | undefined;
  readonly #warn: (message: string) => void;
  readonly #entries = new Map<string, Entry>();
  readonly #inflight = new Map<string, Promise<Entry>>();
  readonly #inflightModelProbes = new Map<
    string,
    Promise<{ model: AgentRuntimeModel | null; models: AgentRuntimeModel[] }>
  >();
  readonly #learned = new Map<string, PersistedLearnedAgent>();

  constructor(options: AcpCatalogOptions) {
    this.#config = options.config;
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    this.#timeoutMs = options.timeoutMs ?? 20_000;
    this.#thoughtLevelsCachePath = options.thoughtLevelsCachePath;
    this.#modelCapabilities = options.modelCapabilities;
    this.#warn = options.warn ?? (() => undefined);
    this.#loadLearned();
  }

  /** The models last seen for an agent; none before anything was seen. */
  models(id: string): readonly AgentRuntimeModel[] {
    return this.#entries.get(id)?.probe.models ?? [];
  }

  /** Known capabilities for an agent, falling back to conservative Tier-2 defaults before probing. */
  capabilities(id: string): RuntimeCapabilities {
    let agent: AcpAgentConfig | undefined;
    try {
      agent = this.#config.get(id);
    } catch {
      return acpRuntimeCapabilities(undefined);
    }
    const entry = this.#entries.get(id);
    if (
      agent !== undefined &&
      entry !== undefined &&
      entry.key === JSON.stringify(agent) &&
      entry.probe.capabilities !== undefined
    ) {
      return entry.probe.capabilities;
    }
    return acpRuntimeCapabilities(undefined);
  }

  /** Remember capabilities observed during an active session's `initialize` handshake. */
  learnCapabilities(id: string, capabilities: RuntimeCapabilities): void {
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      let agent: AcpAgentConfig | undefined;
      try {
        agent = this.#config.get(id);
      } catch {
        return;
      }
      if (agent === undefined) return;
      this.#entries.set(id, {
        key: JSON.stringify(agent),
        probe: { status: "available", models: [], capabilities },
        at: 0,
      });
      return;
    }
    entry.probe = { ...entry.probe, capabilities };
  }

  /** A session of this agent opened and said what it can be set to. */
  learn(id: string, choices: AcpChoices): void {
    let agent: AcpAgentConfig | undefined;
    try {
      agent = this.#config.get(id);
    } catch {
      return;
    }
    const key =
      agent === undefined ? this.#entries.get(id)?.key : JSON.stringify(agent);
    if (key === undefined) return;
    if (choices.model !== undefined && choices.model.current !== "") {
      this.#recordLearned(id, key, [
        [choices.model.current, effortValuesOf(choices)],
      ]);
    }
    const observed = this.#learnedFor(id, key);
    const entry = this.#entries.get(id);
    if (entry === undefined) {
      this.#entries.set(id, {
        key,
        probe: {
          status: "available",
          models: mergeLearnedModels([], choices, {
            observed,
            modelCapabilities: this.#modelCapabilities,
          }),
        },
        // Old already: the next listing asks properly, for the version and the rest.
        at: 0,
      });
      return;
    }
    entry.probe = {
      ...entry.probe,
      status: "available",
      models: mergeLearnedModels(entry.probe.models, choices, {
        observed,
        modelCapabilities: this.#modelCapabilities,
      }),
    };
    delete entry.probe.detail;
  }

  /** Forget what was seen: of one agent, or of all. */
  invalidate(id?: string): void {
    if (id === undefined) this.#entries.clear();
    else this.#entries.delete(id);
  }

  /** Remove persisted learned `thought_level` entries for a deleted or renamed agent. */
  forgetLearned(id: string): void {
    if (this.#learned.delete(id)) this.#persistLearned();
  }

  /**
   * Lazily probe a single model's exact ACP `thought_level` options.
   *
   * Returns cached values immediately when already known for the current agent configuration;
   * otherwise opens a single scratch session, switches only to `modelId`, restores the initial
   * model inside `finally` (skipping only if the peer process disconnected), and persists the
   * learned result.
   */
  async probeModel(
    id: string,
    modelId: string,
  ): Promise<{ model: AgentRuntimeModel | null; models: AgentRuntimeModel[] }> {
    const agent = this.#config.get(id);
    if (agent === undefined) throw new Error(`There is no ACP agent ${id}.`);
    const targetModel = modelId.trim();
    if (targetModel === "") {
      return { model: null, models: [...this.models(id)] };
    }
    const key = JSON.stringify(agent);
    const learned = this.#learnedFor(id, key);
    const entry = this.#entries.get(id);
    if (learned.has(targetModel) && entry !== undefined && entry.key === key) {
      const updated = entry.probe.models.map((item) => {
        const efforts = learned.get(item.id);
        if (efforts === undefined) return item;
        return {
          id: item.id,
          name: item.name,
          default: item.default,
          efforts: [...efforts],
        };
      });
      entry.probe = { ...entry.probe, models: updated };
      return {
        model: updated.find((item) => item.id === targetModel) ?? null,
        models: [...updated],
      };
    }

    const inflightKey = `${key}\0${targetModel}`;
    const running = this.#inflightModelProbes.get(inflightKey);
    if (running !== undefined) return await running;
    const probing = this.#probeSingleModel(agent, key, targetModel).finally(
      () => {
        if (this.#inflightModelProbes.get(inflightKey) === probing)
          this.#inflightModelProbes.delete(inflightKey);
      },
    );
    this.#inflightModelProbes.set(inflightKey, probing);
    return await probing;
  }

  /** Whether some configured agent has no answer, or an old one. */
  stale(): boolean {
    return this.#config.read().some((agent) => {
      const entry = this.#entries.get(agent.id);
      return (
        entry === undefined ||
        entry.key !== JSON.stringify(agent) ||
        Date.now() - entry.at >= this.#ttlMs
      );
    });
  }

  /**
   * Every configured agent as it is known now, without asking. One nobody has looked at yet says
   * only whether its command is there, and that it has not been checked yet.
   */
  snapshot(): AcpAgentView[] {
    return this.#config.read().map((agent) => {
      const entry = this.#entries.get(agent.id);
      if (entry !== undefined && entry.key === JSON.stringify(agent))
        return viewOf(agent, entry.probe);
      return viewOf(
        agent,
        commandExists(agent)
          ? { status: "available", detail: NOT_CHECKED, models: [] }
          : { status: "missing", detail: "is not installed", models: [] },
      );
    });
  }

  /**
   * Every configured agent as a runtime, asked again where the answer is old. A file that cannot
   * be read lists none here, so the built-in runtimes still list; the settings page shows why.
   */
  async list(fresh = false): Promise<AgentRuntimeInfo[]> {
    let views: Awaited<ReturnType<AcpCatalog["views"]>>;
    try {
      views = await this.views(fresh);
    } catch (error) {
      this.#warn(
        `[eta-runtime-acp] ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
    return views.map(({ view, models }) => ({
      id: view.runtime,
      label: view.label,
      status: view.status,
      ...(view.version === undefined ? {} : { version: view.version }),
      ...(view.detail === undefined ? {} : { detail: view.detail }),
      models: [...models],
    }));
  }

  /** Every configured agent with what this machine found, for the settings screen. */
  async views(
    fresh = false,
  ): Promise<{ view: AcpAgentView; models: readonly AgentRuntimeModel[] }[]> {
    const agents = this.#config.read();
    for (const id of this.#entries.keys())
      if (!agents.some((agent) => agent.id === id)) this.#entries.delete(id);
    return await Promise.all(
      agents.map(async (agent) => {
        const { probe } = await this.#entry(agent, fresh);
        return { view: viewOf(agent, probe), models: probe.models };
      }),
    );
  }

  /** One agent's view, asked now. */
  async view(agent: AcpAgentConfig): Promise<AcpAgentView> {
    return viewOf(agent, (await this.#entry(agent, true)).probe);
  }

  /** Whether a configuration works at all: start it, `initialize`, let it go. Nothing is kept. */
  async test(agent: AcpAgentConfig): Promise<AcpTestResult> {
    const probe = await this.#probe(agent, false);
    return {
      ok: probe.status === "available",
      status: probe.status,
      ...(probe.agentName === undefined ? {} : { agentName: probe.agentName }),
      ...(probe.version === undefined ? {} : { version: probe.version }),
      ...(probe.detail === undefined ? {} : { detail: probe.detail }),
      ...(probe.authMethods === undefined
        ? {}
        : { authMethods: probe.authMethods }),
    };
  }

  async #entry(agent: AcpAgentConfig, fresh: boolean): Promise<Entry> {
    const key = JSON.stringify(agent);
    const known = this.#entries.get(agent.id);
    if (
      !fresh &&
      known !== undefined &&
      known.key === key &&
      Date.now() - known.at < this.#ttlMs
    )
      return known;
    const running = this.#inflight.get(key);
    if (running !== undefined) return await running;
    const asking = this.#probe(agent, true)
      .then((probe) => ({ key, probe, at: Date.now() }))
      .finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, asking);
    const entry = await asking;
    this.#entries.set(agent.id, entry);
    return entry;
  }

  async #probe(agent: AcpAgentConfig, withSession: boolean): Promise<Probe> {
    const scratch = mkdtempSync(join(tmpdir(), "eta-acp-probe-"));
    let process: AcpProcess | undefined;
    try {
      process = await AcpProcess.start(
        {
          command: agent.command,
          args: agent.args,
          env: agent.env,
          cwd: scratch,
        },
        {
          update: () => undefined,
          // Nothing is prompted here, so nothing should ask; if it does, the answer is no.
          permission: async () => ({ outcome: { outcome: "cancelled" } }),
        },
        { timeoutMs: this.#timeoutMs, label: `acp.${agent.id}` },
      );
      const { init } = process;
      const capabilities = acpRuntimeCapabilities(init.agentCapabilities);
      const authMethods = (init.authMethods ?? []).map((method) => method.name);
      const base = {
        capabilities,
        ...(init.agentInfo == null
          ? {}
          : {
              agentName: init.agentInfo.title ?? init.agentInfo.name,
              version: init.agentInfo.version,
            }),
        ...(authMethods.length === 0 ? {} : { authMethods }),
      };
      if (!withSession) return { status: "available", ...base, models: [] };
      try {
        const session = await timed(
          process.agent.request(methods.agent.session.new, {
            cwd: scratch,
            mcpServers: [],
          }),
          this.#timeoutMs,
          agent.command,
        );
        const key = JSON.stringify(agent);
        const choices = choicesOf(session.configOptions);
        if (choices.model !== undefined && choices.model.current !== "") {
          this.#recordLearned(agent.id, key, [
            [choices.model.current, effortValuesOf(choices)],
          ]);
        }
        const models = modelsOf(choices, {
          observed: this.#learnedFor(agent.id, key),
          modelCapabilities: this.#modelCapabilities,
        });
        if (init.agentCapabilities?.sessionCapabilities?.close != null)
          await timed(
            process.agent.request(methods.agent.session.close, {
              sessionId: session.sessionId,
            }),
            2_000,
            agent.command,
          ).catch(() => undefined);
        return {
          status: "available",
          ...base,
          models,
        };
      } catch (error) {
        if (isAuthError(error)) {
          const how = (init.authMethods ?? [])
            .map((method) => method.description ?? method.name)
            .join("; ");
          return {
            status: "unauthenticated",
            ...base,
            detail: `is not signed in${how === "" ? "" : ` (${how})`}. ${SIGN_IN}`,
            models: [],
          };
        }
        return {
          status: "error",
          ...base,
          detail: `could not open a session: ${messageOf(error)}`,
          models: [],
        };
      }
    } catch (error) {
      return {
        status:
          error instanceof AcpStartError && error.kind === "missing"
            ? "missing"
            : "error",
        detail: messageOf(error),
        models: [],
      };
    } finally {
      await process?.stop().catch(() => undefined);
      // The directory is only a place to stand: failing to remove it must not change the answer.
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch (error) {
        this.#warn(
          `[eta-runtime-acp] ${agent.id}: could not remove ${scratch}: ${messageOf(error)}`,
        );
      }
    }
  }

  /**
   * Probe a single non-default model via `session/set_config_option`, restoring the initial model
   * in `finally` whenever the peer process is still alive so external CLI defaults are never
   * silently mutated.
   */
  async #probeSingleModel(
    agent: AcpAgentConfig,
    key: string,
    targetModel: string,
  ): Promise<{ model: AgentRuntimeModel | null; models: AgentRuntimeModel[] }> {
    const scratch = mkdtempSync(join(tmpdir(), "eta-acp-model-probe-"));
    let process: AcpProcess | undefined;
    let probeSessionId: string | undefined;
    let latestUpdate: readonly SessionConfigOption[] | undefined;
    try {
      process = await AcpProcess.start(
        {
          command: agent.command,
          args: agent.args,
          env: agent.env,
          cwd: scratch,
        },
        {
          update: (notification) => {
            if (
              probeSessionId !== undefined &&
              notification.sessionId === probeSessionId &&
              notification.update.sessionUpdate === "config_option_update"
            ) {
              latestUpdate = notification.update.configOptions;
            }
          },
          permission: async () => ({ outcome: { outcome: "cancelled" } }),
        },
        { timeoutMs: this.#timeoutMs, label: `acp.${agent.id}` },
      );
      const { init } = process;
      const capabilities = acpRuntimeCapabilities(init.agentCapabilities);
      const authMethods = (init.authMethods ?? []).map((method) => method.name);
      const base = {
        capabilities,
        ...(init.agentInfo == null
          ? {}
          : {
              agentName: init.agentInfo.title ?? init.agentInfo.name,
              version: init.agentInfo.version,
            }),
        ...(authMethods.length === 0 ? {} : { authMethods }),
      };
      const session = await timed(
        process.agent.request(methods.agent.session.new, {
          cwd: scratch,
          mcpServers: [],
        }),
        this.#timeoutMs,
        agent.command,
      );
      probeSessionId = session.sessionId;
      const initial = choicesOf(session.configOptions);
      const modelChoice = initial.model;
      if (modelChoice === undefined) {
        if (init.agentCapabilities?.sessionCapabilities?.close != null) {
          await timed(
            process.agent.request(methods.agent.session.close, {
              sessionId: session.sessionId,
            }),
            2_000,
            agent.command,
          ).catch(() => undefined);
        }
        return { model: null, models: [...this.models(agent.id)] };
      }

      const initialModel = modelChoice.current;
      if (initialModel !== "") {
        this.#recordLearned(agent.id, key, [
          [initialModel, effortValuesOf(initial)],
        ]);
      }

      if (initialModel !== targetModel) {
        let configId = modelChoice.configId;
        let switchedAway = false;
        const stepCapMs = Math.min(this.#timeoutMs, 10_000);
        try {
          latestUpdate = undefined;
          // Mark before sending so a timeout/error after peer-side mutation still restores in finally.
          switchedAway = true;
          const answer = await timed(
            process.agent.request(methods.agent.session.setConfigOption, {
              sessionId: session.sessionId,
              configId,
              value: targetModel,
            }),
            stepCapMs,
            agent.command,
          );
          const options = answer.configOptions ?? latestUpdate;
          latestUpdate = undefined;
          if (options != null) {
            const updated = choicesOf(options);
            if (updated.model !== undefined) configId = updated.model.configId;
            if (
              updated.model === undefined ||
              updated.model.current === targetModel
            ) {
              this.#recordLearned(agent.id, key, [
                [targetModel, effortValuesOf(updated)],
              ]);
            }
          }
        } catch (error) {
          this.#warn(
            `[eta-runtime-acp] ${agent.id}: could not probe config options for ${targetModel}: ${messageOf(error)}`,
          );
        } finally {
          if (switchedAway && initialModel !== "" && !process.lost) {
            await timed(
              process.agent.request(methods.agent.session.setConfigOption, {
                sessionId: session.sessionId,
                configId,
                value: initialModel,
              }),
              Math.min(this.#timeoutMs, 5_000),
              agent.command,
            ).catch((restoreError: unknown) => {
              this.#warn(
                `[eta-runtime-acp] ${agent.id}: could not restore initial model ${initialModel}: ${messageOf(restoreError)}`,
              );
            });
          }
        }
      }

      if (
        !process.lost &&
        init.agentCapabilities?.sessionCapabilities?.close != null
      ) {
        await timed(
          process.agent.request(methods.agent.session.close, {
            sessionId: session.sessionId,
          }),
          2_000,
          agent.command,
        ).catch(() => undefined);
      }

      const models = modelsOf(initial, {
        observed: this.#learnedFor(agent.id, key),
        modelCapabilities: this.#modelCapabilities,
      });
      const existing = this.#entries.get(agent.id);
      const validExisting =
        existing !== undefined && existing.key === key ? existing : undefined;
      const nextProbe: Probe =
        validExisting === undefined
          ? { status: "available", ...base, models }
          : { ...validExisting.probe, status: "available", models };
      if (
        validExisting !== undefined &&
        validExisting.probe.status !== "available"
      )
        delete nextProbe.detail;
      this.#entries.set(agent.id, {
        key,
        probe: nextProbe,
        at: validExisting?.at ?? Date.now(),
      });
      return {
        model: models.find((item) => item.id === targetModel) ?? null,
        models,
      };
    } catch (error) {
      this.#warn(
        `[eta-runtime-acp] ${agent.id}: model probe failed for ${targetModel}: ${messageOf(error)}`,
      );
      const fallback = [...this.models(agent.id)];
      return {
        model: fallback.find((item) => item.id === targetModel) ?? null,
        models: fallback,
      };
    } finally {
      await process?.stop().catch(() => undefined);
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch (error) {
        this.#warn(
          `[eta-runtime-acp] ${agent.id}: could not remove ${scratch}: ${messageOf(error)}`,
        );
      }
    }
  }

  #learnedFor(id: string, key: string): Map<string, readonly string[]> {
    const stored = this.#learned.get(id);
    if (stored === undefined || stored.key !== key) return new Map();
    return new Map(Object.entries(stored.efforts));
  }

  #recordLearned(
    id: string,
    key: string,
    entries: Iterable<readonly [string, readonly string[]]>,
  ): void {
    const existing = this.#learned.get(id);
    const nextEfforts: Record<string, string[]> =
      existing !== undefined && existing.key === key
        ? { ...existing.efforts }
        : {};
    let changed = existing === undefined || existing.key !== key;
    for (const [modelId, efforts] of entries) {
      if (modelId === "") continue;
      const prior = nextEfforts[modelId];
      if (prior === undefined || !sameStringList(prior, efforts)) {
        nextEfforts[modelId] = [...efforts];
        changed = true;
      }
    }
    if (!changed) return;
    this.#learned.set(id, {
      key,
      efforts: nextEfforts,
      updatedAt: Date.now(),
    });
    this.#persistLearned();
  }

  #loadLearned(): void {
    const path = this.#thoughtLevelsCachePath;
    if (path === undefined || !existsSync(path)) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (
        raw === null ||
        typeof raw !== "object" ||
        (raw as { version?: unknown }).version !== 1
      )
        return;
      const agents = (raw as { agents?: unknown }).agents;
      if (
        agents === null ||
        typeof agents !== "object" ||
        Array.isArray(agents)
      )
        return;
      for (const [id, value] of Object.entries(
        agents as Record<string, unknown>,
      )) {
        if (value === null || typeof value !== "object" || Array.isArray(value))
          continue;
        const entry = value as {
          key?: unknown;
          efforts?: unknown;
          updatedAt?: unknown;
        };
        if (
          typeof entry.key !== "string" ||
          entry.efforts === null ||
          typeof entry.efforts !== "object" ||
          Array.isArray(entry.efforts)
        )
          continue;
        const efforts: Record<string, string[]> = {};
        for (const [modelId, list] of Object.entries(
          entry.efforts as Record<string, unknown>,
        )) {
          if (
            Array.isArray(list) &&
            list.every((item) => typeof item === "string")
          ) {
            efforts[modelId] = [...list];
          }
        }
        this.#learned.set(id, {
          key: entry.key,
          efforts,
          updatedAt:
            typeof entry.updatedAt === "number" &&
            Number.isFinite(entry.updatedAt)
              ? entry.updatedAt
              : 0,
        });
      }
    } catch (error) {
      this.#warn(
        `[eta-runtime-acp] could not read thought-level cache ${path}: ${messageOf(error)}`,
      );
    }
  }

  #persistLearned(): void {
    const path = this.#thoughtLevelsCachePath;
    if (path === undefined) return;
    const data: PersistedLearnedFile = {
      version: 1,
      agents: Object.fromEntries(this.#learned.entries()),
    };
    const tmp = `${path}.${pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(tmp, JSON.stringify(data), "utf8");
      renameSync(tmp, path);
    } catch (error) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // Ignore cleanup failure on best-effort cache persist.
      }
      this.#warn(
        `[eta-runtime-acp] could not persist thought-level cache ${path}: ${messageOf(error)}`,
      );
    }
  }
}

/** Whether an agent's command can be found: a path that exists, or a name on its PATH. */
function commandExists(agent: AcpAgentConfig): boolean {
  const executable = (path: string): boolean => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch {
      return false;
    }
  };
  if (agent.command.includes("/") || agent.command.includes("\\"))
    return executable(resolve(agent.command));
  const path = agent.env.PATH ?? env.PATH ?? "";
  return path
    .split(delimiter)
    .some((dir) => dir !== "" && executable(join(dir, agent.command)));
}

function viewOf(agent: AcpAgentConfig, probe: Probe): AcpAgentView {
  return {
    ...agent,
    runtime: acpRuntimeId(agent.id),
    status: probe.status,
    ...(probe.version === undefined ? {} : { version: probe.version }),
    ...(probe.detail === undefined ? {} : { detail: probe.detail }),
  };
}
