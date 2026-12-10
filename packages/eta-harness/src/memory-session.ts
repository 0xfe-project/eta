/**
 * Shared session memory controller used by both built-in harness sessions
 * (`open.ts`) and external runtime sessions (`eta-server`'s `openRuntimeSession`).
 *
 * Centralizes:
 * - dual-scope (`project` + optional `agent`) `MemoryCache` and `MemoryStore` setup;
 * - frozen in-session `MemorySnapshot` (stable prompt prefix) and `syncDelta()`
 *   (append-only `[memory update]` tail deltas);
 * - optional snapshot baseline serialization (`serializeSnapshot` / `restoreBaseline`)
 *   so resumed external runtime sessions still deliver deltas for edits made while
 *   the host was restarted;
 * - standard `memory_read` / `memory_search` / `memory_write` / `memory_archive` tools;
 * - end-of-run extraction wired to `extractMemoryAtRunEnd`.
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
import type { HarnessTool } from "./tools/tool";
import { value } from "@eta/core/storage";
import {
  buildMemorySnapshot,
  diffMemorySnapshots,
  extractMemoryAtRunEnd,
  MemoryCache,
} from "./memory";
import { MemoryStore } from "./memory-store";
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

/** Coordinates frozen snapshots, tail deltas, memory tools, and run-end extraction for one session. */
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

    return new SessionMemoryController({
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
  }

  /** Frozen `<memory>` text for the stable system-prompt prefix. */
  get frozenText(): string {
    return this.#frozenSnapshot.text;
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

  /** Runs out-of-band end-of-run extraction if a model callback is wired. */
  extractAtRunEnd(
    messages: readonly TranscriptLike[],
  ): Promise<MemoryExtractionOutcome> | undefined {
    if (this.#config.call === undefined) return undefined;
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
        call: this.#config.call,
        ...(this.#config.minTranscriptChars === undefined
          ? {}
          : { minTranscriptChars: this.#config.minTranscriptChars }),
      },
      messages,
      this.#config.onExtraction,
    );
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
