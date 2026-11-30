import type { ApprovalStore } from "./authorize";

import type { Hooks } from "./hooks";
import type { EvaluateOptions, Evaluation } from "./realm";
import { defaultApprovalStorePath, FileApprovalStore } from "./authorize";
import { mountFileOps } from "./file-ops";
import { mountGlobals, mountNodeGlobals, mountShell } from "./host-modules";
import { EnvLayers } from "./layers";
import { mountModules } from "./modules";
import { Realm } from "./realm";

export interface AgentOptions {
  /** The agent's directory (personal layer). `env.js` lives at its root. */
  root: string;
  /** Project layer directory (optional). */
  project?: string;
  /** Global layer directory (optional). */
  global?: string;
  hooks?: Hooks;
  /**
   * The working directory a script sees: relative paths in `node:fs`, `$`,
   * `search`/`view`/`edit` resolve here. Defaults to the host process cwd.
   */
  cwd?: string;
}

/**
 * One agent, one realm.
 *
 * Waking is evaluating `env.js`; there is no other start-up path and no heap to
 * restore. The file's hash decides whether a live realm is stale, so a change
 * to an ability takes effect on the next run without anyone having to remember
 * to restart something.
 *
 * The abilities themselves are not stored here. `eta.define` registers the
 * function the file already contains, which is why nothing needs dumping: the
 * source is the storage.
 */
export class Agent {
  readonly root: string;
  readonly layers: EnvLayers;
  readonly #hooks: Hooks;
  readonly #approvalStore: ApprovalStore;
  readonly #cwd: string | undefined;
  readonly #realms = new Set<Realm>();
  #realm: Realm | undefined;
  #waking: { hash: string; done: Promise<void> } | undefined;
  #woken = false;
  #hash = "";

  constructor(options: AgentOptions) {
    this.root = options.root;
    this.#hooks = options.hooks ?? {};
    this.#cwd = options.cwd;
    this.layers = new EnvLayers({
      self: options.root,
      project: options.project,
      global: options.global,
    });
    // Initialize approval store
    this.#approvalStore = new FileApprovalStore(
      defaultApprovalStorePath(options.root),
    );
  }

  /** The live realm, re-woken if the source changed underneath it. */
  realm(): Realm {
    this.layers.reload();
    const hash = this.layers.hash;
    // A killed realm is a dead one, and there is nothing to resume: stop leaves
    // it dead, so the next run builds a new one and wakes it from env.js. That
    // is the whole recovery story, and it is why kill can be unconditional.
    if (
      this.#realm !== undefined &&
      !this.#realm.killed &&
      this.#hash === hash
    )
      return this.#realm;

    const realm = this.#create();
    this.#realm = realm;
    this.#hash = hash;
    this.#woken = false;
    return realm;
  }

  /** Wakes the realm: evaluates `env.js` once per realm. */
  async wake(): Promise<void> {
    const realm = this.realm();
    const hash = this.#hash;
    if (this.#woken) return;

    // Two runs can arrive before the first one has finished waking. Both must
    // wait for the same evaluation rather than the second one racing past it
    // into a realm whose abilities are half defined.
    if (this.#waking?.hash === hash) return this.#waking.done;

    // Wake all layers in order: global first, then project, then self (reverse priority)
    const toEval: Array<{ source: string; id: string }> = [];
    const globalFile = this.layers.get("global");
    if (globalFile) {
      toEval.push({
        source: globalFile.source,
        id: globalFile.path,
      });
    }
    const projectFile = this.layers.get("project");
    if (projectFile) {
      toEval.push({
        source: projectFile.source,
        id: projectFile.path,
      });
    }
    const selfFile = this.layers.get("self")!;
    toEval.push({ source: selfFile.source, id: selfFile.path });

    const done = (async () => {
      for (const { source, id } of toEval) {
        await realm.evaluate(source, { identifier: id });
      }
    })()
      .then(() => {
        this.#woken = true;
      })
      .finally(() => {
        if (this.#waking?.done === done) this.#waking = undefined;
      });
    this.#waking = { hash, done };
    return done;
  }

  /** Evaluates `source` on top of the agent's abilities. */
  async run(
    source: string,
    options: EvaluateOptions = {},
  ): Promise<Evaluation> {
    await this.wake();
    return (this.#realm as Realm).evaluate(source, options);
  }

  dispose(): void {
    for (const realm of this.#realms) realm.kill();
    this.#realms.clear();
    this.#realm = undefined;
    this.#waking = undefined;
    this.#woken = false;
    this.#hash = "";
  }

  #create(): Realm {
    const hooks = this.#hooks;
    const realm = new Realm({
      name: "agent",
      mounts: (r) =>
        mountModules(r, {
          root: this.root,
          layers: this.layers,
          hooks: this.#hooks,
          approvalStore: this.#approvalStore,
          ...(this.#cwd === undefined ? {} : { cwd: this.#cwd }),
        }),
      onConsole: hooks.onConsole,
      authorize: hooks.authorize,
    });
    this.#realms.add(realm);
    mountGlobals(realm, hooks.signal);
    mountNodeGlobals(realm);
    mountShell(realm, this.#cwd, hooks.signal);
    mountFileOps(realm, this.#cwd);
    return realm;
  }
}
