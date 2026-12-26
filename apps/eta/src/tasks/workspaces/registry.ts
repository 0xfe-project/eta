import type { SshTransport } from "@eta/ssh";
import type {
  ResolvedWorkspaceSelection,
  WorkspaceAdapter,
  WorkspaceAdapterStatus,
  WorkspaceDetection,
  WorkspaceProbeContext,
} from "./types";
import { noCommitsMessage, notGitRepoMessage } from "./git-common";
import { gitTwigAdapter } from "./git-twig";
import { gitWorktreeAdapter } from "./git-worktree";
import { layerfsAdapter } from "./layerfs";
import { localAdapter } from "./local";

function createProbeContext(): WorkspaceProbeContext {
  const cache = new Map<string, Promise<unknown>>();
  return {
    memo<T>(key: string, load: () => Promise<T>): Promise<T> {
      const existing = cache.get(key);
      if (existing !== undefined) return existing as Promise<T>;
      const pending = load();
      cache.set(key, pending);
      return pending;
    },
  };
}

export interface WorkspaceInspection {
  recommended: string;
  defaultBranch: string | null;
  adapters: WorkspaceAdapterStatus[];
  metadata?: Record<string, unknown> | undefined;
}

/**
 * Central registry for `WorkspaceAdapter` implementations.
 *
 * Registration order defines the default preference among available adapters when no project
 * binding file declares an explicit adapter preference.
 */
export class WorkspaceAdapterRegistry {
  readonly #adapters = new Map<string, WorkspaceAdapter>();

  register(adapter: WorkspaceAdapter): this {
    this.#adapters.set(adapter.id, adapter);
    return this;
  }

  get(id: string): WorkspaceAdapter | undefined {
    return this.#adapters.get(id);
  }

  list(): WorkspaceAdapter[] {
    return [...this.#adapters.values()];
  }

  ids(): string[] {
    return [...this.#adapters.keys()];
  }

  async inspect(
    transport: SshTransport,
    projectPath: string,
  ): Promise<WorkspaceInspection> {
    const context = createProbeContext();
    const entries: {
      adapter: WorkspaceAdapter;
      detection: WorkspaceDetection;
    }[] = [];
    for (const adapter of this.#adapters.values()) {
      let detection: WorkspaceDetection;
      try {
        detection = await adapter.detect(transport, projectPath, context);
      } catch (error) {
        detection = {
          available: false,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      entries.push({ adapter, detection });
    }
    const explicit = entries.find(
      (entry) => entry.detection.available && entry.detection.explicitBinding,
    );
    const firstAvailable = entries.find((entry) => entry.detection.available);
    const recommendedEntry = explicit ?? firstAvailable;
    const recommended = recommendedEntry?.adapter.id ?? "local";
    const defaultBranch =
      recommendedEntry?.detection.defaultBranch ??
      entries.find(
        (entry) =>
          entry.detection.defaultBranch !== undefined &&
          entry.detection.defaultBranch !== null,
      )?.detection.defaultBranch ??
      null;
    const mergedMetadata: Record<string, unknown> = {};
    for (const entry of entries) {
      if (entry.detection.metadata !== undefined) {
        Object.assign(mergedMetadata, entry.detection.metadata);
      }
    }
    return {
      recommended,
      defaultBranch,
      adapters: entries.map(({ adapter, detection }) => ({
        id: adapter.id,
        available: detection.available,
        recommended: adapter.id === recommended,
        summary: adapter.summary,
        ...(detection.reason === undefined ? {} : { reason: detection.reason }),
      })),
      ...(Object.keys(mergedMetadata).length === 0
        ? {}
        : { metadata: mergedMetadata }),
    };
  }

  /**
   * Resolve a user/agent `workspace` selector (`undefined`, `"auto"`, `"worktree"`, `"local"`,
   * or an explicit adapter id) into `{ mode, adapter }`.
   */
  async resolveSelection(
    transport: SshTransport,
    projectPath: string,
    requested: string | undefined,
  ): Promise<ResolvedWorkspaceSelection> {
    const normalized = requested?.trim();
    if (normalized === "local") {
      return { mode: "local", adapter: "local" };
    }
    if (
      normalized !== undefined &&
      normalized !== "" &&
      normalized !== "auto" &&
      normalized !== "worktree"
    ) {
      const adapter = this.#adapters.get(normalized);
      if (adapter === undefined) {
        throw new Error(
          `unknown workspace adapter "${normalized}"; expected "auto", "worktree", "local", or one of: ${this.ids().join(", ")}`,
        );
      }
      let detection: WorkspaceDetection;
      try {
        detection = await adapter.detect(
          transport,
          projectPath,
          createProbeContext(),
        );
      } catch {
        // Machine unreachable: keep the requested choice so creation succeeds and the run reports it.
        return {
          mode: adapter.kind === "isolated" ? "worktree" : "local",
          adapter: adapter.id,
        };
      }
      if (!detection.available) {
        if (detection.emptyGitRepo) {
          throw new Error(noCommitsMessage(projectPath));
        }
        throw new Error(
          `workspace adapter "${adapter.id}" is unavailable for ${projectPath}${detection.reason ? `: ${detection.reason}` : ""}`,
        );
      }
      return {
        mode: adapter.kind === "isolated" ? "worktree" : "local",
        adapter: adapter.id,
      };
    }

    const context = createProbeContext();
    const isolated = this.list().filter(
      (adapter) => adapter.kind === "isolated",
    );
    const detections: {
      adapter: WorkspaceAdapter;
      detection: WorkspaceDetection;
    }[] = [];
    let offline = false;
    for (const adapter of isolated) {
      try {
        detections.push({
          adapter,
          detection: await adapter.detect(transport, projectPath, context),
        });
      } catch {
        offline = true;
        break;
      }
    }
    if (offline) {
      // Machine unreachable: keep worktree default so task creation succeeds.
      return { mode: "worktree", adapter: null };
    }
    const chosen =
      detections.find(
        (entry) => entry.detection.available && entry.detection.explicitBinding,
      ) ?? detections.find((entry) => entry.detection.available);
    if (chosen !== undefined) {
      return { mode: "worktree", adapter: chosen.adapter.id };
    }
    if (normalized === "worktree") {
      if (detections.some((entry) => entry.detection.emptyGitRepo)) {
        throw new Error(noCommitsMessage(projectPath));
      }
      throw new Error(notGitRepoMessage(projectPath));
    }
    return { mode: "local", adapter: "local" };
  }

  /**
   * Resolve the concrete adapter to execute, inspect, or clean up an existing task.
   * Honors a persisted `workspaceAdapter` first; legacy rows with `workspace_adapter = NULL`
   * pick the best available isolated adapter (or `local` for `local` mode).
   */
  async resolveForRun(
    transport: SshTransport,
    projectPath: string,
    task: {
      workspaceMode: "worktree" | "local";
      workspaceAdapter?: string | null | undefined;
    },
  ): Promise<WorkspaceAdapter> {
    if (task.workspaceMode === "local") {
      return this.#adapters.get("local") ?? localAdapter;
    }
    if (task.workspaceAdapter) {
      const explicit = this.#adapters.get(task.workspaceAdapter);
      if (explicit !== undefined) return explicit;
      throw new Error(
        `workspace adapter "${task.workspaceAdapter}" is not registered`,
      );
    }
    const context = createProbeContext();
    const isolated = this.list().filter(
      (adapter) => adapter.kind === "isolated",
    );
    const detections: {
      adapter: WorkspaceAdapter;
      detection: WorkspaceDetection;
    }[] = [];
    for (const adapter of isolated) {
      try {
        detections.push({
          adapter,
          detection: await adapter.detect(transport, projectPath, context),
        });
      } catch {
        // Fallback to git-worktree if a probe errors during run preparation.
      }
    }
    const chosen =
      detections.find(
        (entry) => entry.detection.available && entry.detection.explicitBinding,
      ) ?? detections.find((entry) => entry.detection.available);
    if (chosen !== undefined) return chosen.adapter;
    return this.#adapters.get("git-worktree") ?? gitWorktreeAdapter;
  }
}

/**
 * Create a registry with all built-in adapters in default recommendation order:
 * `git-twig` -> `git-worktree` -> `layerfs` -> `local`.
 */
export function createDefaultWorkspaceRegistry(): WorkspaceAdapterRegistry {
  return new WorkspaceAdapterRegistry()
    .register(gitTwigAdapter)
    .register(gitWorktreeAdapter)
    .register(layerfsAdapter)
    .register(localAdapter);
}

export const defaultWorkspaceRegistry = createDefaultWorkspaceRegistry();
