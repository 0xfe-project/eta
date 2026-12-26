import type {
  AccountUsageReadOptions,
  AvailableInstallation,
  Runtime,
  RuntimeRegistry,
} from "@botiverse/oar";
/**
 * Which runtimes this machine has, and which models each can run.
 *
 * Asking costs something (a binary on PATH, sometimes a process that answers its model list), so
 * the answer is kept and asked again only when it is old. `peek` is the synchronous read a model
 * lookup needs; `list` is the fresh-enough read a settings screen needs.
 */
import type { RuntimeCapabilities } from "@eta/server";
import { createHash } from "node:crypto";
import { installedSessionCapabilities } from "@botiverse/oar";
import { antigravityFallback } from "./antigravity";

/** The runtimes eta offers, in the order a picker shows them. */
export const RUNTIME_IDS = [
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
  "grok",
  "qwen",
  "qoder",
  "codebuddy",
  "devin",
  "dsh",
  "factory",
  "kimi",
  "muse",
  "bottega",
  "minimax-code",
  "bub",
  "cybion",
  "dim",
  "fx",
  "morph",
  "oi",
  "vibe",
] as const;

export type RuntimeId = (typeof RUNTIME_IDS)[number];

const LABELS: Record<RuntimeId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  pi: "Pi",
  antigravity: "Antigravity",
  grok: "Grok Build",
  qwen: "Qwen Code",
  qoder: "Qoder",
  codebuddy: "CodeBuddy Code",
  devin: "Devin",
  dsh: "DeepSeek Harness",
  factory: "Factory Droid",
  kimi: "Kimi Code",
  muse: "Muse Code",
  bottega: "Bottega",
  "minimax-code": "MiniMax Code",
  bub: "Bub",
  cybion: "Cybion",
  dim: "Dim",
  fx: "fx",
  morph: "Mister Morph",
  oi: "oi",
  vibe: "Mistral Vibe",
};

/**
 * The runtimes whose model listing answers signed out as well (Grok Build 1.0.89, Factory Droid
 * `droid.list_models`, and Muse Code `model/list` list models without a login): their own sign-in
 * query says whether one can run.
 */
const LISTS_SIGNED_OUT: ReadonlySet<RuntimeId> = new Set([
  "grok",
  "factory",
  "muse",
]);

export function isRuntimeId(value: string): value is RuntimeId {
  return (RUNTIME_IDS as readonly string[]).includes(value);
}

export interface RuntimeModel {
  /** The runtime's own id for it: what `--model` takes. */
  id: string;
  name: string;
  /** The model the runtime runs when it is told none. */
  default: boolean;
  /**
   * The reasoning-effort levels it takes, in the runtime's spelling; empty when the runtime has no
   * effort setting for it (oar leaves `effortLevels` out).
   */
  efforts: string[];
  /** The runtime has one but could not say its levels this time (`effortUnavailableReason`). */
  effortsUnknown?: boolean;
}

export interface RuntimeInfo {
  id: RuntimeId;
  label: string;
  /**
   * `available`: installed and signed in, with its models. `unauthenticated`: installed, not
   * signed in. `missing`: not on this machine. `error`: asking failed (`detail` says how).
   */
  status: "available" | "unauthenticated" | "missing" | "error";
  version?: string;
  detail?: string;
  models: RuntimeModel[];
}

/** Who a runtime is signed in as and how much of its plan is used; a part it cannot say is absent. */
export interface RuntimeAccount {
  auth?:
    | { kind: "logged_in"; email?: string; plan?: string; method?: string }
    | { kind: "logged_out"; detail?: string }
    | { kind: "unknown"; detail?: string };
  usage?:
    | {
        kind: "available";
        plan?: string;
        email?: string;
        /** Which account, as `accountKey` gives it: the plan-usage read says this, not `email`. */
        account?: string;
        /** The runtime's name for an account with no email; `usage` turns it into `account`. */
        displayName?: string;
        rateLimited: boolean;
        windows: {
          label: string;
          usedRatio: number;
          resetsAt?: string;
          id?: string;
          durationMs?: number;
          scope?:
            | { kind: "account" }
            | { kind: "model" | "models"; name: string };
        }[];
      }
    | { kind: "reauth_required"; reason?: string }
    | { kind: "unsupported"; reason?: string }
    | { kind: "error"; detail: string };
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** An opaque key for a runtime's signed-in account: a hash, so the account itself is not carried. */
export function accountKey(runtime: string, email: string): string {
  return createHash("sha256")
    .update(`eta-usage-account\0${runtime}\0${email.trim().toLowerCase()}`)
    .digest("hex")
    .slice(0, 24);
}

/**
 * A runtime's own usage read, as eta says it. oar's `unavailable` is an expired access token: a
 * sign-in the CLI renews the next time it runs, said as `reauth_required` with oar's reason
 * (`access_token_expired`), which a caller can tell from a sign-in that is missing or rejected.
 */
function readUsage(
  read: NonNullable<Runtime["accountUsage"]>,
  installation: AvailableInstallation,
  options: AccountUsageReadOptions,
): Promise<RuntimeAccount["usage"]> {
  return read(installation, options).then(
    (snapshot): RuntimeAccount["usage"] =>
      snapshot.kind === "available"
        ? {
            kind: "available",
            ...(snapshot.plan === undefined ? {} : { plan: snapshot.plan }),
            ...(snapshot.email === undefined ? {} : { email: snapshot.email }),
            // Only to tell accounts apart (see `usage`): never shown or sent.
            ...(snapshot.displayName === undefined
              ? {}
              : { displayName: snapshot.displayName }),
            rateLimited: snapshot.rateLimited,
            windows: snapshot.windows.map((window) => ({
              label: window.label,
              usedRatio: window.usedRatio,
              ...(window.resetsAt === undefined
                ? {}
                : { resetsAt: window.resetsAt }),
              ...(window.id === undefined ? {} : { id: window.id }),
              ...(window.durationMs === undefined
                ? {}
                : { durationMs: window.durationMs }),
              ...(window.scope === undefined
                ? {}
                : { scope: { ...window.scope } }),
            })),
          }
        : {
            kind:
              snapshot.kind === "unavailable"
                ? "reauth_required"
                : snapshot.kind,
            ...(snapshot.reason === undefined
              ? {}
              : { reason: snapshot.reason }),
          },
    (error: unknown): RuntimeAccount["usage"] => ({
      kind: "error",
      detail: messageOf(error),
    }),
  );
}

interface Launch {
  installation: AvailableInstallation;
  env?: Readonly<Record<string, string>>;
}

interface Entry {
  info: RuntimeInfo;
  launch?: Launch;
  current?: () => Promise<boolean>;
  at: number;
}

export interface RuntimeCatalogOptions {
  registry: RuntimeRegistry;
  /** How long an answer is good for. Default five minutes. */
  ttlMs?: number;
  /** How long one runtime may take to list its models. Default thirty seconds. */
  timeoutMs?: number;
}

export class RuntimeCatalog {
  readonly #registry: RuntimeRegistry;
  readonly #ttlMs: number;
  readonly #timeoutMs: number;
  readonly #entries = new Map<RuntimeId, Entry>();
  readonly #inflight = new Map<RuntimeId, Promise<Entry>>();

  constructor(options: RuntimeCatalogOptions) {
    this.#registry = options.registry;
    this.#ttlMs = options.ttlMs ?? 5 * 60_000;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  runtime(id: RuntimeId): Runtime {
    return this.#registry.require(id);
  }

  /** Known plugin-delivery capabilities for `id`, or `undefined` if not in this registry. */
  capabilities(id: RuntimeId): RuntimeCapabilities | undefined {
    const runtime = this.#registry.get(id);
    if (runtime === undefined) return undefined;
    const installation = this.#entries.get(id)?.launch?.installation;
    const declared =
      installation !== undefined
        ? installedSessionCapabilities(runtime, installation)
        : {
            refusedSessionOptions: runtime.refusedSessionOptions,
            mcpTransports: undefined,
          };
    const refused = declared.refusedSessionOptions ?? {};
    const nativeSkills =
      id === "claude"
        ? refused.launchArgs === undefined ||
          refused.appendSystemPrompt === undefined
        : refused.appendSystemPrompt === undefined;
    const nativeMcp =
      refused.mcpServers === undefined &&
      !(
        refused.mcpServerCredentials !== undefined && refused.env !== undefined
      ) &&
      (declared.mcpTransports === undefined ||
        declared.mcpTransports.length > 0);
    const supportsHttpMcp =
      refused.mcpServers === undefined &&
      refused.mcpServerCredentials === undefined &&
      (declared.mcpTransports === undefined ||
        declared.mcpTransports.includes("http"));
    return { nativeSkills, nativeMcp, supportsHttpMcp };
  }

  /** What the user calls a runtime. */
  label(id: RuntimeId): string {
    return LABELS[id];
  }

  /** What is known about a runtime now, without asking; undefined before the first answer. */
  peek(id: RuntimeId): RuntimeInfo | undefined {
    return this.#entries.get(id)?.info;
  }

  /** Every runtime, asked again where the answer is old (`fresh` asks again regardless). */
  async list(fresh = false): Promise<RuntimeInfo[]> {
    return await Promise.all(
      RUNTIME_IDS.map(async (id) => (await this.#entry(id, fresh)).info),
    );
  }

  /** The installation a session opens on; throws with the reason when there is none. */
  async launch(id: RuntimeId): Promise<Launch> {
    let entry = await this.#entry(id, false);
    // A new install should not wait out the cache. Never repeat an agy listing error
    // (including a failed file attempt) as if it meant the binary was missing.
    if (
      entry.launch === undefined &&
      (id !== "antigravity" || entry.info.status === "missing")
    )
      entry = await this.#entry(id, true);
    if (entry.launch === undefined)
      throw new Error(
        `runtime_unavailable: ${entry.info.label} ${entry.info.detail ?? "is not installed"}`,
      );
    return entry.launch;
  }

  /**
   * A runtime's sign-in and plan usage, from its own read-only queries (oar's `authStatus` and
   * `accountUsage`); undefined for a runtime that is not one of these. Each part is asked apart, so
   * a usage read that fails still leaves the sign-in said. Never cached: a settings page asks.
   */
  async account(id: string): Promise<RuntimeAccount | undefined> {
    if (!isRuntimeId(id)) return undefined;
    const runtime = this.#registry.require(id);
    if (runtime.authStatus === undefined && runtime.accountUsage === undefined)
      return {};
    const { installation, env } = await this.launch(id);
    const options = { timeoutMs: this.#timeoutMs, env };
    const [auth, usage] = await Promise.all([
      runtime.authStatus === undefined
        ? undefined
        : runtime.authStatus(installation, options).then(
            (status): RuntimeAccount["auth"] =>
              status.kind === "logged_in"
                ? {
                    kind: "logged_in",
                    ...(status.account?.email === undefined
                      ? {}
                      : { email: status.account.email }),
                    ...(status.account?.plan === undefined
                      ? {}
                      : { plan: status.account.plan }),
                    ...(status.account?.method === undefined
                      ? {}
                      : { method: status.account.method }),
                  }
                : {
                    kind: status.kind,
                    ...(status.detail === undefined
                      ? {}
                      : { detail: status.detail }),
                  },
            (error: unknown): RuntimeAccount["auth"] => ({
              kind: "unknown",
              detail: messageOf(error),
            }),
          ),
      runtime.accountUsage === undefined
        ? undefined
        : readUsage(runtime.accountUsage, installation, options),
    ]);
    return {
      ...(auth === undefined ? {} : { auth }),
      ...(usage === undefined ? {} : { usage }),
    };
  }

  /**
   * Only the plan usage, with the runtime's own read-only usage query and nothing else: no sign-in
   * status query (`account` asks that too, and some CLIs answer it by renewing their stored
   * sign-in). Undefined for a runtime that is not one of these; null for one with no usage query.
   */
  async usage(id: string): Promise<RuntimeAccount["usage"] | null | undefined> {
    if (!isRuntimeId(id)) return undefined;
    const runtime = this.#registry.require(id);
    if (runtime.accountUsage === undefined) return null;
    const { installation, env } = await this.launch(id);
    const usage = await readUsage(runtime.accountUsage, installation, {
      env,
      timeoutMs: this.#timeoutMs,
      // A page that looks often asks only for the count of limit resets.
      limitResetDetails: false,
    });
    if (usage?.kind !== "available") return usage;
    // Which account it is, without saying it: the same key on every machine signed in to it, so
    // the page shows one account once. The email stays on this machine.
    const { email, displayName, ...rest } = usage;
    const who =
      email !== undefined
        ? email
        : displayName !== undefined
          ? `name:${displayName}`
          : undefined;
    return who === undefined ? rest : { ...rest, account: accountKey(id, who) };
  }

  async #entry(id: RuntimeId, fresh: boolean): Promise<Entry> {
    const known = this.#entries.get(id);
    if (!fresh && known !== undefined && Date.now() - known.at < this.#ttlMs) {
      // A fresh scan can start while the cached login's file metadata is being checked.
      if (known.current === undefined || (await known.current()))
        return this.#inflight.get(id) ?? this.#entries.get(id)!;
    }
    const running = this.#inflight.get(id);
    if (running !== undefined) return await running;
    const asking = this.#ask(id);
    this.#inflight.set(id, asking);
    try {
      const entry = await asking;
      this.#entries.set(id, entry);
      return entry;
    } finally {
      this.#inflight.delete(id);
    }
  }

  async #ask(id: RuntimeId): Promise<Entry> {
    const at = Date.now();
    const base = { id, label: LABELS[id], models: [] as RuntimeModel[] };
    try {
      const runtime = this.#registry.require(id);
      const snapshot = await runtime.installation?.();
      if (snapshot === undefined || snapshot.kind !== "available") {
        // Installed but not usable here (a version oar does not run, say): say why, not "missing".
        return {
          info: {
            ...base,
            status: "missing",
            ...(snapshot?.kind === "unsupported"
              ? { detail: `cannot run here: ${snapshot.reason}` }
              : {}),
          },
          at,
        };
      }
      const version =
        snapshot.via === "executable" ? snapshot.version : undefined;
      const options = { timeoutMs: this.#timeoutMs };
      const deadline = Date.now() + this.#timeoutMs;
      const [native, signedOut] = await Promise.all([
        runtime.listModels?.(snapshot, options),
        // Asked apart only where the listing cannot tell; a sign-in it cannot read is no answer.
        LISTS_SIGNED_OUT.has(id) && runtime.authStatus !== undefined
          ? runtime.authStatus(snapshot, options).then(
              (status) => status.kind === "logged_out",
              () => false,
            )
          : false,
      ]);
      const fallback =
        id === "antigravity" &&
        native?.kind === "unauthenticated" &&
        runtime.listModels
          ? await antigravityFallback(
              runtime.listModels,
              snapshot,
              native,
              deadline,
            )
          : undefined;
      const listed = fallback?.listed ?? native;
      const unauthenticated = listed?.kind === "unauthenticated" || signedOut;
      const info: RuntimeInfo = {
        ...base,
        status: unauthenticated ? "unauthenticated" : "available",
        ...(version === undefined ? {} : { version }),
        ...(listed?.kind === "unauthenticated" && listed.detail !== undefined
          ? { detail: listed.detail }
          : listed?.kind === "unsupported"
            ? { detail: listed.reason }
            : {}),
        models:
          listed?.kind === "ok"
            ? listed.models
                .filter((model) => model.disabled === undefined)
                .map((model) => ({
                  id: model.id,
                  name: model.displayName ?? model.id,
                  default: model.default === true,
                  efforts: [...(model.effortLevels ?? [])],
                  ...(model.effortLevels === undefined &&
                  model.effortUnavailableReason !== undefined
                    ? { effortsUnknown: true }
                    : {}),
                }))
            : [],
      };
      return {
        info,
        launch: { installation: snapshot, env: fallback?.env },
        at,
        current: fallback?.current,
      };
    } catch (error) {
      return {
        info: {
          ...base,
          status: "error",
          detail: messageOf(error),
        },
        at,
      };
    }
  }
}
