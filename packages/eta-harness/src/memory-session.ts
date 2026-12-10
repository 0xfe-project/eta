/**
 * Shared session memory controller used by both built-in harness sessions
 * (`open.ts`) and external runtime sessions (`eta-server`'s `openRuntimeSession`).
 *
 * Centralizes:
 * - dual-scope (`project` + optional `agent`) `MemoryCache` and `MemoryStore` setup;
 * - frozen in-session `MemorySnapshot` (stable prompt prefix) and `syncDelta()`
 *   (append-only `[memory update]` tail deltas);
 * - optional snapshot baseline serialization (`observedBaseline` / `resumedBaseline`)
 *   so resumed external runtime sessions still deliver deltas for edits made while
 *   the host was restarted;
 * - standard `memory_read` / `memory_search` / `memory_write` / `memory_archive` tools;
 * - same-turn mutual exclusion between explicit `memory_write`/`memory_archive`
 *   calls and end-of-run automatic extraction;
 * - automatic background consolidation when hot `MEMORY.md` crosses its soft cap
 *   (enabled by default; dynamically readable from settings without restarting sessions).
 */

import type { TSchema } from "typebox";
import type {
  MemoryExtractionOutcome,
  MemoryFile,
  MemoryFs,
  MemoryScope,
  MemorySection,
  MemorySessionKind,
  MemorySnapshot,
  TranscriptLike,
} from "./memory";
import type { ConsolidateResult } from "./memory-consolidate";
import type { HarnessTool } from "./tools/tool";
import { value } from "@eta/core/storage";
import {
  AGENT_SOFT_CAP,
  buildMemorySnapshot,
  diffMemorySnapshots,
  extractMemoryAtRunEnd,
  MemoryCache,
  PROJECT_SOFT_CAP,
} from "./memory";
import { consolidateMemory } from "./memory-consolidate";
import { MemoryDocument } from "./memory-document";
import { migrateMemoryToV2 } from "./memory-legacy";
import { DEFAULT_TRASH_DAYS, MemoryStore } from "./memory-store";
import { createMemoryTools } from "./tools/memory";

/** Serialized baseline persisted in session storage so resumed runtimes catch offline edits. */
export interface PersistedMemoryBaseline {
  projectSignature: string;
  agentSignature: string;
  entries: {
    id: string;
    scope: MemoryScope;
    section: MemorySection;
    text: string;
    date?: string;
    author?: string;
  }[];
  index: string[];
}

/** Storage key for the last memory snapshot observed by a session. */
export const MEMORY_SNAPSHOT_STATE = value<PersistedMemoryBaseline>(
  "eta.memory.snapshot",
);

export interface SessionMemoryConfig {
  fs: MemoryFs;
  cwd: string;
  home?: string | undefined;
  agentMemoryPath?: string | undefined;
  author?: string | undefined;
  sessionKind?: MemorySessionKind | undefined;
  softArchive?: boolean | undefined;
  /**
   * Automatically consolidate hot `MEMORY.md` into `topics/` and `journal/`
   * whenever a write pushes it over its soft cap. Defaults to `true`.
   * Accepts a getter so live setting toggles apply without restarting sessions.
   */
  autoConsolidate?: boolean | (() => boolean) | undefined;
  /** Retention window for pruning `memory/_archive/` (days, default 30). */
  trashDays?: number | (() => number) | undefined;
  /** Optional observer invoked after an automatic background consolidation runs. */
  onConsolidate?:
    | ((scope: MemoryScope, result: ConsolidateResult) => void)
    | undefined;
  call?:
    | ((systemPrompt: string, prompt: string) => Promise<string>)
    | undefined;
  minTranscriptChars?: number | undefined;
  onExtraction?: ((outcome: MemoryExtractionOutcome) => void) | undefined;
  /**
   * Optional baseline restored from a resumed session's storage: if present,
   * `syncDelta()` diffs against this baseline on the first resumed turn so
   * edits made while the host was down still reach the runtime.
   */
  resumedBaseline?: PersistedMemoryBaseline | undefined;
}

function deserializeBaseline(
  baseline: PersistedMemoryBaseline,
): MemorySnapshot {
  const entries: MemorySnapshot["entries"] = new Map();
  for (const item of baseline.entries) {
    entries.set(item.id, {
      scope: item.scope,
      section: item.section,
      text: item.text,
      ...(item.date === undefined ? {} : { date: item.date }),
      ...(item.author === undefined ? {} : { author: item.author }),
    });
  }
  return {
    text: "",
    projectSignature: baseline.projectSignature,
    agentSignature: baseline.agentSignature,
    entries,
    index: new Set(baseline.index),
  };
}

function serializeSnapshot(snapshot: MemorySnapshot): PersistedMemoryBaseline {
  const entries: PersistedMemoryBaseline["entries"] = [];
  for (const [id, item] of snapshot.entries) {
    entries.push({
      id,
      scope: item.scope,
      section: item.section,
      text: item.text,
      ...(item.date === undefined ? {} : { date: item.date }),
      ...(item.author === undefined ? {} : { author: item.author }),
    });
  }
  return {
    projectSignature: snapshot.projectSignature,
    agentSignature: snapshot.agentSignature,
    entries,
    index: [...snapshot.index],
  };
}

/** Built-in / external-runtime network tool names that introduce untrusted content. */
const EXTERNAL_TAINT_TOOLS = new Set([
  "web_fetch",
  "web_search",
  "webfetch",
  "websearch",
  "fetch_content",
  "source_check",
]);

/**
 * Returns true when a tool or realm effect brings untrusted external content into
 * the turn (web fetches/searches or non-eta third-party MCP servers).
 * Local file reads and eta's own internal tools do not taint the turn.
 */
export function isExternalTaintTool(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (normalized.length === 0) return false;
  if (EXTERNAL_TAINT_TOOLS.has(normalized)) return true;
  // Prefixed host/external MCP tools: `mcp__<server>__<tool>`
  if (normalized.startsWith("mcp__")) {
    const rest = normalized.slice("mcp__".length);
    const sep = rest.indexOf("__");
    if (sep > 0) {
      const server = rest.slice(0, sep);
      const tool = rest.slice(sep + 2);
      // Third-party MCP servers always taint; eta's own MCP server taints only for web tools.
      return server !== "eta" || EXTERNAL_TAINT_TOOLS.has(tool);
    }
    return true;
  }
  // Realm effect ledger names: `mcp.<server>.<tool>` or `eta.platform.<tool>`
  if (normalized.startsWith("mcp.")) return true;
  if (normalized.startsWith("eta.platform.")) {
    return EXTERNAL_TAINT_TOOLS.has(normalized.slice("eta.platform.".length));
  }
  return false;
}

/** Coordinates frozen snapshots, tail deltas, memory tools, auto-consolidation, taint tracking, and run-end extraction. */
export class SessionMemoryController {
  readonly projectCache: MemoryCache;
  readonly agentCache: MemoryCache | undefined;
  readonly projectTarget: MemoryFile;
  readonly agentTarget: MemoryFile | undefined;
  readonly projectStore: MemoryStore;
  readonly agentStore: MemoryStore | undefined;
  readonly tools: HarnessTool<unknown, TSchema, unknown>[];

  readonly #config: SessionMemoryConfig;
  #frozenSnapshot: MemorySnapshot;
  #lastObserved: MemorySnapshot;
  #explicitWriteInRun = false;
  #taintedInRun = false;
  readonly #taintSources = new Set<string>();
  readonly #consolidating = new Set<MemoryScope>();

  private constructor(args: {
    config: SessionMemoryConfig;
    projectCache: MemoryCache;
    agentCache: MemoryCache | undefined;
    projectTarget: MemoryFile;
    agentTarget: MemoryFile | undefined;
    projectStore: MemoryStore;
    agentStore: MemoryStore | undefined;
    frozenSnapshot: MemorySnapshot;
    lastObserved: MemorySnapshot;
  }) {
    this.#config = args.config;
    this.projectCache = args.projectCache;
    this.agentCache = args.agentCache;
    this.projectTarget = args.projectTarget;
    this.agentTarget = args.agentTarget;
    this.projectStore = args.projectStore;
    this.agentStore = args.agentStore;
    this.#frozenSnapshot = args.frozenSnapshot;
    this.#lastObserved = args.lastObserved;
    this.tools = createMemoryTools({
      project: this.projectStore,
      agent: this.agentStore,
      author: this.#config.author,
      onWrite: (scope) => {
        this.#explicitWriteInRun = true;
        this.#maybeAutoConsolidate(scope);
      },
    });
  }

  /** Initializes caches, stores, tools, and the initial frozen snapshot. */
  static async open(
    config: SessionMemoryConfig,
  ): Promise<SessionMemoryController> {
    const home = config.home ?? "";
    const projectCache = new MemoryCache(config.fs, home, "project");
    const initialProject = await projectCache.load(config.cwd);
    const projectTarget = initialProject.target;
    const projectStore = new MemoryStore({
      fs: config.fs,
      mainPath: projectTarget.path,
      label: projectTarget.label,
      scope: "project",
    });

    const agentCache =
      config.agentMemoryPath === undefined
        ? undefined
        : new MemoryCache(config.fs, home, "agent");
    const initialAgent =
      agentCache === undefined
        ? undefined
        : await agentCache.loadFile(config.agentMemoryPath!);
    const agentTarget = initialAgent?.target;
    const agentStore =
      agentTarget === undefined
        ? undefined
        : new MemoryStore({
            fs: config.fs,
            mainPath: agentTarget.path,
            label: agentTarget.label,
            scope: "agent",
          });

    const frozenSnapshot = buildMemorySnapshot(initialProject, initialAgent);
    const lastObserved =
      config.resumedBaseline === undefined
        ? frozenSnapshot
        : deserializeBaseline(config.resumedBaseline);

    const controller = new SessionMemoryController({
      config,
      projectCache,
      agentCache,
      projectTarget,
      agentTarget,
      projectStore,
      agentStore,
      frozenSnapshot,
      lastObserved,
    });

    // When a newly opened session encounters an already-overflowing hot file
    // (legacy v1 or oversized v2), schedule a background migration/consolidation
    // immediately so the workspace heals on first open without blocking startup.
    if (controller.#autoConsolidateEnabled()) {
      void controller.#checkInitialOverflow();
    }
    return controller;
  }

  /** Frozen `<memory>` text for the stable system-prompt prefix. */
  get frozenText(): string {
    return this.#frozenSnapshot.text;
  }

  /** Resets per-run explicit-write and external-taint tracking at the start of each run. */
  markRunStart(): void {
    this.#explicitWriteInRun = false;
    this.#taintedInRun = false;
    this.#taintSources.clear();
  }

  /** Whether untrusted external content tainted the current run. */
  get isTainted(): boolean {
    return this.#taintedInRun;
  }

  /** External tool/effect names that tainted the current run. */
  get taintSources(): string[] {
    return [...this.#taintSources];
  }

  /** Records an external taint source explicitly for the current run. */
  markExternalTaint(source: string): void {
    this.#taintedInRun = true;
    this.#taintSources.add(source);
  }

  /**
   * Inspects a completed tool call (and optional realm `details.effects`) and
   * taints the current run if it touched untrusted external content.
   */
  observeToolCall(toolName: string, result?: unknown): void {
    if (isExternalTaintTool(toolName)) {
      this.markExternalTaint(toolName);
    }
    // Check ESM realm effect ledger when a script invoked `mcp.*` or `eta.platform.web_*`.
    if (result !== null && typeof result === "object" && "details" in result) {
      const details = (result as { details?: unknown }).details;
      if (
        details !== null &&
        typeof details === "object" &&
        "effects" in details &&
        Array.isArray((details as { effects?: unknown }).effects)
      ) {
        for (const eff of (details as { effects: unknown[] }).effects) {
          if (
            eff !== null &&
            typeof eff === "object" &&
            typeof (eff as { name?: unknown }).name === "string"
          ) {
            const name = (eff as { name: string }).name;
            if (isExternalTaintTool(name)) this.markExternalTaint(name);
          }
        }
      }
    }
  }

  /** Serializable snapshot of the latest state observed by this session. */
  observedBaseline(): PersistedMemoryBaseline {
    return serializeSnapshot(this.#lastObserved);
  }

  /**
   * Reloads memory files and computes an append-only `[memory update]` delta
   * against the last observed state. Advances the observed baseline when changes exist.
   */
  async syncDelta(): Promise<string | undefined> {
    const latest = await this.#loadSnapshot();
    const delta = diffMemorySnapshots(this.#lastObserved, latest);
    if (delta !== undefined) {
      this.#lastObserved = latest;
    }
    return delta;
  }

  /**
   * Rebuilds the frozen snapshot from disk (called after compaction or when a
   * runtime opens a brand-new native session).
   */
  async refreshSnapshot(): Promise<string> {
    const latest = await this.#loadSnapshot();
    this.#frozenSnapshot = latest;
    this.#lastObserved = latest;
    return latest.text;
  }

  /**
   * Runs out-of-band end-of-run extraction if a model callback is wired.
   * Mutually exclusive with explicit `memory_write`/`memory_archive` calls in
   * the same run to avoid redundant LLM calls and near-duplicate entries.
   */
  extractAtRunEnd(
    messages: readonly TranscriptLike[],
  ): Promise<MemoryExtractionOutcome> | undefined {
    if (this.#config.call === undefined) return undefined;
    if (this.#explicitWriteInRun) {
      const outcome: MemoryExtractionOutcome = {
        added: 0,
        removed: 0,
        foreign: 0,
        skipped: "explicit",
        reason: "explicit memory tool already wrote during this run",
      };
      this.#config.onExtraction?.(outcome);
      return Promise.resolve(outcome);
    }
    return extractMemoryAtRunEnd(
      {
        fs: this.#config.fs,
        target: this.projectTarget,
        ...(this.agentTarget === undefined
          ? {}
          : { agentTarget: this.agentTarget }),
        ...(this.#config.author === undefined
          ? {}
          : { author: this.#config.author }),
        ...(this.#config.sessionKind === undefined
          ? {}
          : { sessionKind: this.#config.sessionKind }),
        softArchive: this.#config.softArchive ?? true,
        ...(this.#taintedInRun
          ? { tainted: true, taintSources: this.taintSources }
          : {}),
        call: this.#config.call,
        ...(this.#config.minTranscriptChars === undefined
          ? {}
          : { minTranscriptChars: this.#config.minTranscriptChars }),
      },
      messages,
      (outcome) => {
        this.#config.onExtraction?.(outcome);
        if (outcome.added > 0) {
          this.#maybeAutoConsolidate("project");
          if (this.agentStore !== undefined) {
            this.#maybeAutoConsolidate("agent");
          }
        }
      },
    );
  }

  #autoConsolidateEnabled(): boolean {
    const opt = this.#config.autoConsolidate;
    if (opt === undefined) return true;
    return typeof opt === "function" ? opt() : opt;
  }

  #trashDays(): number {
    const opt = this.#config.trashDays;
    if (opt === undefined) return DEFAULT_TRASH_DAYS;
    return typeof opt === "function" ? opt() : opt;
  }

  async #checkInitialOverflow(): Promise<void> {
    const projectRaw = await this.projectStore.fs.readFile(
      this.projectStore.mainPath,
    );
    if (projectRaw !== undefined && projectRaw.length > PROJECT_SOFT_CAP) {
      this.#maybeAutoConsolidate("project");
    }
    if (this.agentStore !== undefined) {
      const agentRaw = await this.agentStore.fs.readFile(
        this.agentStore.mainPath,
      );
      if (agentRaw !== undefined && agentRaw.length > AGENT_SOFT_CAP) {
        this.#maybeAutoConsolidate("agent");
      }
    }
  }

  #maybeAutoConsolidate(scope: MemoryScope): void {
    if (!this.#autoConsolidateEnabled()) return;
    if (this.#consolidating.has(scope)) return;
    const store = scope === "agent" ? this.agentStore : this.projectStore;
    if (store === undefined) return;
    this.#consolidating.add(scope);
    void (async () => {
      const raw = (await store.fs.readFile(store.mainPath)) ?? "";
      const isLegacy =
        raw.trim().length > 0 && !MemoryDocument.parse(raw).isV2();
      const result = isLegacy
        ? await migrateMemoryToV2(store, {
            backup: true,
            trashDays: this.#trashDays(),
            actor: "auto-migrate",
          })
        : await consolidateMemory(store, {
            trashDays: this.#trashDays(),
            actor: "auto-consolidate",
          });
      if (result.ran) this.#config.onConsolidate?.(scope, result);
    })()
      .catch(() => undefined)
      .finally(() => {
        this.#consolidating.delete(scope);
      });
  }

  async #loadSnapshot(): Promise<MemorySnapshot> {
    const latestProject = await this.projectCache.load(this.#config.cwd);
    const latestAgent =
      this.agentCache === undefined
        ? undefined
        : await this.agentCache.loadFile(this.#config.agentMemoryPath!);
    return buildMemorySnapshot(latestProject, latestAgent);
  }
}
