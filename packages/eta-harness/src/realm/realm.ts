import { AsyncLocalStorage } from "node:async_hooks";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createRealm } from "xmas:realm";

/**
 * One binding call, as the host saw it.
 *
 * `at` is the place in the module source that made the call — the thing that
 * turns "a write happened" into "line 12 wrote it".
 */
export interface Effect {
  /** Full binding name, e.g. `fs.writeFile` or `fetch`. */
  name: string;
  /** Where in the source the call was made. */
  at: { identifier: string; line: number; column: number };
  status: "ok" | "failed" | "blocked" | "aborted";
  ms: number;
  /** One short line: the path, the URL, the error message. */
  detail: string;
}

export interface AuthorizationRequest {
  /** Full binding name, e.g. `fs.readFile` or `fetch`. */
  name: string;
  /** The arguments as they were passed, before any coercion. */
  input: readonly unknown[];
  /** Where in the source the call was made. */
  at: Effect["at"];
}

/**
 * Decides whether one binding call may reach the host.
 *
 * `undefined` allows it; a string denies it and becomes both the effect's
 * `detail` and the message the script sees. A promise is accepted, because
 * approval can mean waiting for a person — but only on bindings that are
 * already asynchronous. A synchronous call cannot wait, and the two cases are
 * kept visibly apart instead of being silently converted.
 */
export type Authorizer = (
  request: AuthorizationRequest,
) => string | undefined | Promise<string | undefined>;

export interface EffectScopeHandle {
  /**
   * Synchronously seals this evaluation's effect scope and returns a snapshot
   * of all effects completed before seal plus any currently in-flight effects
   * materialized with `status: "aborted"`. Idempotent on repeated calls.
   */
  seal: () => Effect[];
}

export interface EvaluateOptions {
  /** Where the source claims to live. Shows up in stack traces and effect rows. */
  identifier?: string;
  /** Wall clock limit for the evaluation, in milliseconds. */
  timeoutMs?: number;
  /** Receives a scope handle before module evaluation starts so the caller can synchronously seal & snapshot effects on abort. */
  onScope?: (handle: EffectScopeHandle) => void;
}

export interface Evaluation {
  value: unknown;
  durationMs: number;
  effects: Effect[];
}

/**
 * What a linker answers with. The three shapes are `xmas:realm`'s: source for a
 * module whose text the caller has, values for exports that are not a file, and
 * named for a module already in the table.
 */
export type Mount =
  | { source: string; identifier?: string }
  | { values: Record<string, unknown>; identifier?: string }
  | { module: string };

/**
 * `specifier` as written in an import, plus the module that wrote it.
 *
 * Returning `undefined` means "nobody mounted this", which is reported as a
 * link error naming the specifier rather than as a crash in the loader.
 */
export type Linker = (
  specifier: string,
  from: string,
) => Mount | undefined | Promise<Mount | undefined>;

export interface RealmOptions {
  /**
   * Builds this realm's linker. It is a function of the realm because mounting a
   * module means asking the realm to bind host functions and to assemble
   * modules — a plain `Linker` cannot do that from outside.
   */
  mounts?: (realm: Realm) => Linker;
  name?: string;
  /** Where `console` output goes. Defaults to the host's stderr. */
  onConsole?: (level: string, line: string) => void;
  /** Called as each effect completes, so a caller can stream rather than wait. */
  onEffect?: (effect: Effect) => void;
  /** Consulted before a binding reaches the host. Absent means everything runs. */
  authorize?: Authorizer;
}

/**
 * One frame of `Error.stack`: `    at inner (/tmp/a.mjs:2:19)`.
 *
 * The engine prints the module's filed name, which is the identifier plus the
 * run it belongs to (`env#r0-7.js`), so {@link unfiled} is what turns a frame
 * back into a name a reader recognizes.
 */
const FRAME = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+):(\d+)\)?$/;

/** `env#r0-7.js` is `env.js` in realm 0, run 7: the suffix is not part of the name. */
function unfiled(name: string): string {
  return name.replace(/#r\d+-\d+(?=\.[^./]*$|$)/, "");
}

function formatArg(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function summarize(value: unknown): string {
  const text = formatArg(value);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function basename(file: string): string {
  const path = file.startsWith("file://") ? file.slice("file://".length) : file;
  return path.split(/[/\\]/).pop() ?? path;
}

function normalizeFrameFile(file: string): string {
  if (file.startsWith("file://")) {
    try {
      return fileURLToPath(file).replaceAll("\\", "/");
    } catch {
      return file.slice("file://".length).replaceAll("\\", "/");
    }
  }
  return file.replaceAll("\\", "/");
}

function round(ms: number): number {
  return Math.round(ms * 1000) / 1000;
}

function isPromise(value: unknown): value is Promise<string | undefined> {
  return typeof (value as { then?: unknown } | undefined)?.then === "function";
}

interface InFlightEffect {
  name: string;
  at: Effect["at"];
  detail: string;
  started: number;
}

interface EffectScope {
  identifier: string;
  completed: Effect[];
  inFlight: Map<number, InFlightEffect>;
  sealed: boolean;
  nextId: number;
}

/**
 * A module graph, evaluated against the realm's globals.
 *
 * The source is evaluated as it was written: no wrapper, no preamble, so line
 * numbers in a stack trace are line numbers in the file.
 *
 * One realm per process, not per instance. The engine has a single realm, so
 * two `Realm` objects here share `globalThis`: separate module tables, separate
 * kills and separate ledgers, but not separate globals. What that costs is
 * prototype pollution between agents; what it does not cost is the ledger, which
 * is per instance and still the complete account of one evaluation's host calls.
 */
interface GlobalFrame {
  owner: Realm;
  globals: ReadonlyMap<string, unknown>;
  userGlobals: Map<string, unknown>;
  beforeKeys: Set<string>;
}

const activeGlobalFrames: GlobalFrame[] = [];
const hostGlobalOriginals = new Map<
  string,
  { present: boolean; value: unknown }
>();

function syncGlobalThis(): void {
  const host = globalThis as unknown as Record<string, unknown>;
  for (const [key, baseline] of hostGlobalOriginals) {
    if (baseline.present) host[key] = baseline.value;
    else delete host[key];
  }
  for (const frame of activeGlobalFrames) {
    for (const [key, value] of frame.userGlobals) host[key] = value;
    for (const [key, value] of frame.globals) host[key] = value;
  }
}

export class Realm {
  readonly #realm: ReturnType<typeof createRealm>;
  readonly #name: string;
  readonly #effectScope = new AsyncLocalStorage<EffectScope>();
  readonly #globals = new Map<string, unknown>();
  readonly #userGlobals = new Map<string, unknown>();
  /**
   * The evaluation running now, for a runtime whose `AsyncLocalStorage` does not carry its store
   * across an `await` (xmas's does not): a binding called after the module's first `await` still
   * finds its scope here. Where the store does carry, it wins, and concurrent evaluations on one
   * realm keep their own ledgers.
   */
  #current: EffectScope | undefined;
  readonly #abortController = new AbortController();
  #linker: Linker | undefined;
  #effects: Effect[] = [];
  #onEffect: ((effect: Effect) => void) | undefined;
  #authorize: Authorizer | undefined;
  #killed = false;
  /** The module being evaluated. Effects are attributed to it. */
  #identifier = "env.js";

  constructor(options: RealmOptions = {}) {
    this.#name = options.name ?? "realm";
    this.#onEffect = options.onEffect;
    this.#authorize = options.authorize;

    this.#realm = createRealm({ name: this.#name });
    this.#installConsole(options.onConsole);
    this.#linker = options.mounts?.(this);
  }

  /** The `xmas:realm` handle, for a caller that needs an evaluation of its own. */
  get realm(): ReturnType<typeof createRealm> {
    return this.#realm;
  }

  /** Aborts when the realm is killed so mounted subprocesses/requests can cancel. */
  get signal(): AbortSignal {
    return this.#abortController.signal;
  }

  /** Whether the currently running evaluation's effect scope has been sealed. */
  get scopeSealed(): boolean {
    return this.#scope()?.sealed === true;
  }

  /**
   * `expression`, evaluated in the realm, answering with its value.
   *
   * For a string that is not a module: a factory (`(fn) => (...args) => fn(...args)`),
   * an object literal, a function the agent wrote down. Asynchronous, because an
   * evaluation is a module import under the hood and the engine settles it in
   * its own time.
   */
  eval(expression: string, identifier = "eval.js"): Promise<unknown> {
    return this.#withGlobals(() =>
      this.#realm.eval(expression, { identifier }),
    );
  }

  /**
   * A host value copied into plain data. Functions and cycles do not survive,
   * by design: what crosses into a script is a description, not a handle.
   *
   * There is no separate heap to copy across any more, so this is the realm's
   * own `JSON` doing the copying. It stays because the shape a script gets is
   * still the point: `Array.isArray` answers the way a script expects.
   */
  own(value: unknown): unknown {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * Whether `source` parses as a module. Nothing is linked or run, so asking
   * has no effects; that is what lets a caller try one reading of a snippet
   * and fall back to another without running anything twice.
   */
  parses(source: string): boolean {
    return this.#realm.parses(source);
  }

  takeEffects(): Effect[] {
    const taken = this.#effects;
    this.#effects = [];
    return taken;
  }

  get killed(): boolean {
    return this.#killed || this.#realm.killed;
  }

  /**
   * Abandons the realm.
   *
   * This is the answer to a script that parked on a promise and will never
   * come back, and to one that is spinning: nothing can be resumed, so the
   * realm is killed, later calls throw, and whoever owns it builds the next one.
   * A kill from outside the JS thread reaches a spinning realm too; a call to
   * this one does not, because JS does not get a turn while the loop spins.
   */
  kill(): void {
    this.#killed = true;
    this.#popAllGlobalFrames();
    if (!this.#abortController.signal.aborted) {
      this.#abortController.abort(
        new Error(`realm "${this.#name}" was killed`),
      );
    }
    this.#effects = [];
    this.#realm.kill();
  }

  /**
   * Asks the authorizer on behalf of something that is not a binding call.
   *
   * Installing a package because a script imported it is a real effect, and it
   * happens in the loader, before any binding exists. Same question, same
   * answer shape, so the policy has one place to live.
   */
  authorize(
    name: string,
    input: readonly unknown[],
    at: Effect["at"],
  ): string | undefined | Promise<string | undefined> {
    return this.#authorize?.({ name, input, at });
  }

  /** Records an effect that did not go through a binding. */
  note(
    name: string,
    detail: string,
    at: Effect["at"],
    status: Effect["status"] = "ok",
    ms = 0,
  ): void {
    const scope = this.#scope();
    if (scope?.sealed === true) return;
    const effect: Effect = { name, at, status, ms: round(ms), detail };
    scope?.completed.push(effect);
    this.#effects.push(effect);
    this.#onEffect?.(effect);
  }

  /**
   * Tracks an in-flight host call inside the active evaluation's effect scope.
   * Returns an idempotent completion function that removes the in-flight entry
   * and records the finished effect unless the scope has already been sealed.
   */
  trackCall(
    name: string,
    detail: string,
    at: Effect["at"] = this.#callsite(),
  ): (status: Effect["status"], detail?: string) => void {
    const started = performance.now();
    const scope = this.#scope();
    let id: number | undefined;
    if (scope !== undefined && !scope.sealed) {
      id = scope.nextId++;
      scope.inFlight.set(id, { name, at, detail, started });
    }
    let finished = false;
    return (status: Effect["status"], finalDetail = detail): void => {
      if (finished) return;
      finished = true;
      if (scope !== undefined) {
        if (id !== undefined) scope.inFlight.delete(id);
        if (scope.sealed) return;
      }
      const effect: Effect = {
        name,
        at,
        status,
        ms: round(performance.now() - started),
        detail: finalDetail,
      };
      scope?.completed.push(effect);
      this.#effects.push(effect);
      this.#onEffect?.(effect);
    };
  }

  /**
   * A host function, as the realm sees it.
   *
   * This used to build a wrapper inside the context, because a host function
   * carried the host's `Function` and `console.log.constructor("return process")()`
   * was a way out. There is no boundary to cross now: the code that calls a
   * binding and the binding are in one realm, so the function is handed over as
   * it is. The seam stays for the callers that spell it out.
   */
  wrap<Args extends unknown[], R>(
    fn: (...args: Args) => R,
  ): (...args: Args) => R {
    return fn;
  }

  /**
   * A host function that also records what it was asked to do.
   *
   * This is the ledger seam: a script reaches the host only through these, so
   * the effect list is the complete account of what one evaluation touched.
   *
   * `describe` decides what the row says. The default is the arguments, because
   * an effect is a record of what was asked for, not of what came back — a
   * returned file's contents do not belong in a log line.
   */
  binding<Args extends unknown[], R>(
    name: string,
    fn: (...args: Args) => R,
    describe?: (...args: Args) => string,
    options: { authorize?: boolean } = {},
  ): (...args: Args) => R {
    const label =
      describe ?? ((...args: Args) => args.map(summarize).join(", "));
    return this.wrap((...args: Args): R => {
      const at = this.#callsite();
      const request = label(...args);
      const finish = this.trackCall(name, request, at);
      const deny = (reason: string): never => {
        finish("blocked", reason);
        throw new Error(`${name} was refused: ${reason}`);
      };
      const run = (): R => {
        if (this.killed) deny("the realm was killed");
        try {
          const result = fn(...args);
          const thenable = result as { then?: unknown } | undefined;
          if (typeof thenable?.then === "function") {
            return (result as Promise<unknown>).then(
              (value) => {
                finish("ok", request);
                return value;
              },
              (error: unknown) => {
                finish("failed", request);
                throw error;
              },
            ) as R;
          }
          finish("ok", request);
          return result;
        } catch (error) {
          finish("failed", request);
          throw error;
        }
      };

      let verdict: string | undefined | Promise<string | undefined>;
      try {
        verdict =
          options.authorize === false
            ? undefined
            : this.#authorize?.({ name, input: args, at });
      } catch (error) {
        finish("failed", request);
        throw error;
      }
      if (verdict === undefined) return run();
      if (!isPromise(verdict)) return deny(verdict) as R;
      return (async () => {
        let reason: string | undefined;
        try {
          reason = await verdict;
        } catch (error) {
          finish("failed", request);
          throw error;
        }
        if (reason !== undefined) deny(reason);
        return run();
      })() as R;
    }) as (...args: Args) => R;
  }

  /**
   * A host object rebuilt for the realm, its functions passed through
   * {@link wrap}. The object is still the host's, so this is for shape.
   */
  object<T extends Record<string, unknown>>(source: T): T {
    const wrapped: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(source)) {
      wrapped[key] =
        typeof value === "function"
          ? this.wrap(value as (...args: unknown[]) => unknown)
          : value;
    }
    return wrapped as T;
  }

  /**
   * Sets a global. Pass the value through {@link wrap}, {@link binding} or
   * {@link object} first so it reads as one thing.
   *
   * Process-wide, because the realm is: a name set here is set for every
   * evaluation in this process, whichever `Realm` object asks.
   */
  global(name: string, value: unknown): void {
    this.#globals.set(name, value);
  }

  /** A module whose exports are host values, visible under `specifier`. */
  synthetic(specifier: string, exports: Record<string, unknown>): Mount {
    return { values: exports, identifier: specifier };
  }

  async evaluate(
    source: string,
    options: EvaluateOptions = {},
  ): Promise<Evaluation> {
    if (this.killed) throw new Error(`realm "${this.#name}" was killed`);
    const identifier = options.identifier ?? "esm.js";
    const started = Date.now();
    const scope: EffectScope = {
      identifier,
      completed: [],
      inFlight: new Map(),
      sealed: false,
      nextId: 0,
    };
    options.onScope?.({
      seal: () => this.#sealScope(scope),
    });
    const previousIdentifier = this.#identifier;
    this.#identifier = identifier;
    const previousScope = this.#current;
    this.#current = scope;

    try {
      return await this.#withGlobals(() =>
        this.#effectScope.run(scope, async () => {
          const evaluation = await this.#realm.evaluate(source, {
            identifier,
            ...(options.timeoutMs === undefined
              ? {}
              : { timeoutMs: options.timeoutMs }),
            linker: async (specifier: string, from: string) => {
              const mount = await this.#resolve(specifier, from);
              if ("source" in mount)
                return this.#realm.source(mount.source, mount.identifier);
              if ("values" in mount)
                return this.#realm.values(mount.values, mount.identifier);
              return this.#realm.named(mount.module);
            },
          });
          return {
            value: evaluation.value,
            durationMs: Date.now() - started,
            effects: scope.completed.slice(),
          };
        }),
      );
    } finally {
      this.#identifier = previousIdentifier;
      this.#current = previousScope;
    }
  }

  #releaseFrame(frame: GlobalFrame): void {
    const index = activeGlobalFrames.lastIndexOf(frame);
    if (index === -1) return;
    activeGlobalFrames.splice(index, 1);
    const host = globalThis as unknown as Record<string, unknown>;
    for (const key of Object.keys(host)) {
      if (
        !frame.beforeKeys.has(key) &&
        !this.#globals.has(key) &&
        !key.startsWith("__")
      ) {
        this.#userGlobals.set(key, host[key]);
        if (!hostGlobalOriginals.has(key)) delete host[key];
      }
    }
    for (const key of this.#userGlobals.keys()) {
      if (!Object.hasOwn(host, key)) this.#userGlobals.delete(key);
    }
    syncGlobalThis();
    if (activeGlobalFrames.length === 0) hostGlobalOriginals.clear();
  }

  #popAllGlobalFrames(): void {
    for (let i = activeGlobalFrames.length - 1; i >= 0; i--) {
      const frame = activeGlobalFrames[i];
      if (frame?.owner === this) this.#releaseFrame(frame);
    }
  }

  async #withGlobals<T>(fn: () => Promise<T>): Promise<T> {
    const host = globalThis as unknown as Record<string, unknown>;
    const beforeKeys = new Set(Object.keys(host));
    for (const key of this.#globals.keys()) {
      if (!hostGlobalOriginals.has(key)) {
        hostGlobalOriginals.set(key, {
          present: Object.hasOwn(host, key),
          value: host[key],
        });
      }
    }
    for (const key of this.#userGlobals.keys()) {
      if (!hostGlobalOriginals.has(key)) {
        hostGlobalOriginals.set(key, {
          present: Object.hasOwn(host, key),
          value: host[key],
        });
      }
    }
    const frame: GlobalFrame = {
      owner: this,
      globals: this.#globals,
      userGlobals: this.#userGlobals,
      beforeKeys,
    };
    activeGlobalFrames.push(frame);
    syncGlobalThis();
    try {
      return await fn();
    } finally {
      this.#releaseFrame(frame);
    }
  }

  #scope(): EffectScope | undefined {
    return this.#effectScope.getStore() ?? this.#current;
  }

  #sealScope(scope: EffectScope): Effect[] {
    if (scope.sealed) return scope.completed.slice();
    scope.sealed = true;
    const now = performance.now();
    for (const entry of scope.inFlight.values()) {
      const effect: Effect = {
        name: entry.name,
        at: entry.at,
        status: "aborted",
        ms: round(now - entry.started),
        detail: entry.detail,
      };
      scope.completed.push(effect);
      this.#effects.push(effect);
      this.#onEffect?.(effect);
    }
    scope.inFlight.clear();
    return scope.completed.slice();
  }

  /**
   * The linker the engine is given: this realm's mounts, with "nobody mounted
   * this" turned into the error a caller can read.
   *
   * A specifier that is not in the walk — `import("m" + n)` — is resolved by the
   * runtime's own loader, which knows files and packages but not the mounts
   * this realm has: a computed import of `eta:` or `node:` is a name the loader
   * answers by itself or not at all.
   */
  async #resolve(specifier: string, from: string): Promise<Mount> {
    const linker = this.#linker;
    if (linker === undefined) {
      throw new Error(
        `cannot import "${specifier}" from ${from}: this realm mounts nothing`,
      );
    }
    const mount = await linker(specifier, from);
    if (mount === undefined) {
      throw new Error(`cannot import "${specifier}" from ${from}: not mounted`);
    }
    return mount;
  }

  /** Returns the realm script callsite, optionally skipping an internal wrapper file such as host-modules. */
  callsite(skipFile?: string): Effect["at"] {
    return this.#callsite(skipFile);
  }

  /**
   * The first frame that belongs to the realm rather than to this file.
   *
   * Every binding call goes host → wrapper → script, and both of the first two
   * are frames in this module, so the file the first frame names is the one to
   * skip: what is left is the script's own line.
   */
  #callsite(skipFile?: string): Effect["at"] {
    const identifier = this.#scope()?.identifier ?? this.#identifier;
    const frames = (new Error("callsite").stack ?? "")
      .split("\n")
      .slice(1)
      .flatMap((raw) => {
        const match = FRAME.exec(raw);
        if (match === null) return [];
        return [
          {
            file: unfiled(match[1] ?? ""),
            line: Number(match[2]),
            column: Number(match[3]),
          },
        ];
      });
    const mine =
      frames[0]?.file === undefined
        ? undefined
        : normalizeFrameFile(frames[0].file);
    const extra =
      skipFile === undefined ? undefined : normalizeFrameFile(skipFile);
    for (const frame of frames) {
      const normalized = normalizeFrameFile(frame.file);
      if (mine !== undefined && normalized === mine) continue;
      if (extra !== undefined && normalized === extra) continue;
      if (normalized === "" || normalized.startsWith("node:")) continue;
      return {
        identifier: basename(frame.file),
        line: frame.line,
        column: frame.column,
      };
    }
    return { identifier: basename(identifier), line: 0, column: 0 };
  }

  /**
   * `console`, pointing at the host's sink. Rebuilt per realm, so the last
   * realm to be built owns the console every evaluation sees — one realm, one
   * console.
   */
  #installConsole(
    onConsole: ((level: string, line: string) => void) | undefined,
  ): void {
    const sink = (level: string, args: unknown[]): void => {
      const line = args.map(formatArg).join(" ");
      if (onConsole !== undefined) {
        onConsole(level, line);
        return;
      }
      process.stderr.write(`[${this.#name}:${level}] ${line}\n`);
    };
    this.#globals.set("console", {
      log: (...args: unknown[]) => sink("log", args),
      info: (...args: unknown[]) => sink("info", args),
      warn: (...args: unknown[]) => sink("warn", args),
      error: (...args: unknown[]) => sink("error", args),
    });
  }
}
