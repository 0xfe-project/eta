import type { SshTransport } from "@eta/ssh";
import type {
  ResolvedWorkspaceSelection,
  WorkspaceAdapter,
  WorkspaceAdapterStatus,
  WorkspaceDetection,
  WorkspacePrepareEffects,
  WorkspaceProbeContext,
} from "./types";
import { noCommitsMessage, notGitRepoMessage } from "./git-common";
import { gitTwigAdapter } from "./git-twig";
import { gitWorktreeAdapter } from "./git-worktree";
import { jjAdapter } from "./jj";
import { layerfsAdapter } from "./layerfs";
import { localAdapter } from "./local";
import { WorkspaceSelectionError } from "./types";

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

interface TaskWorkspaceRef {
  workspaceMode: "worktree" | "local";
  workspaceAdapter?: string | null | undefined;
  worktreePath?: string | null | undefined;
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
    options?: {
      phase?: "create" | "update" | undefined;
      taskNumber?: number | undefined;
      disallowImplicitLocal?: boolean | undefined;
    },
  ): Promise<ResolvedWorkspaceSelection> {
    const normalized = requested?.trim();
    const selector = normalized || "auto";
    if (
      options?.phase === "update" &&
      (normalized === undefined || normalized === "")
    ) {
      const reason = `workspace cannot be empty when switching a task; pass an explicit adapter id (${this.ids().join(", ")})`;
      throw new WorkspaceSelectionError({
        message: reason,
        requested: selector,
        reason,
        phase: "update",
        taskNumber: options.taskNumber,
      });
    }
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
        const reason = `expected "auto", "worktree", "local", or one of: ${this.ids().join(", ")}`;
        throw new WorkspaceSelectionError({
          message: `unknown workspace adapter "${normalized}"; ${reason}`,
          requested: selector,
          reason,
          phase: options?.phase,
          taskNumber: options?.taskNumber,
        });
      }
      let detection: WorkspaceDetection;
      try {
        detection = await adapter.detect(
          transport,
          projectPath,
          createProbeContext(),
        );
      } catch (error) {
        if (options?.phase === "update") {
          const reason = `could not verify workspace adapter "${adapter.id}" on the target machine: ${error instanceof Error ? error.message : String(error)}`;
          throw new WorkspaceSelectionError({
            message: reason,
            requested: selector,
            reason,
            adapterId: adapter.id,
            phase: "update",
            taskNumber: options.taskNumber,
          });
        }
        // Machine unreachable on create: keep the requested choice so creation succeeds and the run reports it.
        return {
          mode: adapter.kind === "isolated" ? "worktree" : "local",
          adapter: adapter.id,
        };
      }
      if (!detection.available) {
        if (detection.emptyGitRepo) {
          const msg = noCommitsMessage(projectPath);
          throw new WorkspaceSelectionError({
            message: msg,
            requested: selector,
            reason: msg,
            adapterId: adapter.id,
            phase: options?.phase,
            taskNumber: options?.taskNumber,
          });
        }
        const reason = detection.reason ?? "unavailable for this project";
        throw new WorkspaceSelectionError({
          message: `workspace adapter "${adapter.id}" is unavailable for ${projectPath}${detection.reason ? `: ${detection.reason}` : ""}`,
          requested: selector,
          reason,
          adapterId: adapter.id,
          phase: options?.phase,
          taskNumber: options?.taskNumber,
        });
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
    let offlineError: unknown;
    for (const adapter of isolated) {
      try {
        detections.push({
          adapter,
          detection: await adapter.detect(transport, projectPath, context),
        });
      } catch (error) {
        offline = true;
        offlineError = error;
        break;
      }
    }
    if (offline) {
      if (options?.phase === "update") {
        const reason = `could not verify available workspace adapters on the target machine: ${offlineError instanceof Error ? offlineError.message : String(offlineError)}`;
        throw new WorkspaceSelectionError({
          message: reason,
          requested: selector,
          reason,
          phase: "update",
          taskNumber: options.taskNumber,
        });
      }
      // Machine unreachable on create: keep worktree default so task creation succeeds.
      return { mode: "worktree", adapter: null };
    }
    const chosen =
      detections.find(
        (entry) => entry.detection.available && entry.detection.explicitBinding,
      ) ?? detections.find((entry) => entry.detection.available);
    if (chosen !== undefined) {
      return { mode: "worktree", adapter: chosen.adapter.id };
    }
    if (
      normalized === "worktree" ||
      options?.phase === "update" ||
      options?.disallowImplicitLocal === true
    ) {
      if (detections.some((entry) => entry.detection.emptyGitRepo)) {
        const msg = noCommitsMessage(projectPath);
        throw new WorkspaceSelectionError({
          message: msg,
          requested: selector,
          reason: msg,
          phase: options?.phase,
          taskNumber: options?.taskNumber,
        });
      }
      const msg =
        normalized === "auto" || options?.disallowImplicitLocal === true
          ? `no isolated workspace adapter is available for ${projectPath}; pass workspace: "local" explicitly to switch to the shared project directory`
          : notGitRepoMessage(projectPath);
      throw new WorkspaceSelectionError({
        message: msg,
        requested: selector,
        reason: msg,
        phase: options?.phase,
        taskNumber: options?.taskNumber,
      });
    }
    return { mode: "local", adapter: "local" };
  }

  /**
   * Clean up strictly provably owned, clean artifacts left by a failed initial `prepare` call.
   * Dispatches only to the registered adapter's own cleanup hook; never falls back to Git cleanup
   * for unknown adapters.
   */
  async cleanupFailedPrepare(
    transport: SshTransport,
    input: {
      adapterId: string | null;
      projectPath: string;
      projectId: string;
      number: number;
      shortId: string;
      root: string;
      effects?: WorkspacePrepareEffects | undefined;
    },
  ): Promise<{ ok: boolean; reason?: string | undefined }> {
    const adapter =
      input.adapterId === null || input.adapterId === ""
        ? undefined
        : this.#adapters.get(input.adapterId);
    if (adapter === undefined) {
      return {
        ok: false,
        reason: `unknown workspace adapter "${input.adapterId ?? "<unset>"}"; refusing to guess cleanup`,
      };
    }
    if (adapter.cleanupFailedPrepare === undefined) {
      return {
        ok: false,
        reason: `workspace adapter "${adapter.id}" does not define safe failed-prepare cleanup`,
      };
    }
    return await adapter.cleanupFailedPrepare(transport, {
      projectPath: input.projectPath,
      projectId: input.projectId,
      number: input.number,
      shortId: input.shortId,
      root: input.root,
      effects: input.effects,
    });
  }

  /** Resolve a saved selection without probing the machine or guessing an unknown adapter.
   * Checkouts predating adapter selection were always created by git-worktree. */
  resolveExisting(task: TaskWorkspaceRef): WorkspaceAdapter | undefined {
    if (task.workspaceAdapter != null) {
      const saved = this.#adapters.get(task.workspaceAdapter);
      const kind = task.workspaceMode === "local" ? "local" : "isolated";
      return saved?.kind === kind ? saved : undefined;
    }
    if (task.workspaceMode === "local")
      return this.#adapters.get("local") ?? localAdapter;
    if (task.worktreePath)
      return this.#adapters.get("git-worktree") ?? gitWorktreeAdapter;
    return undefined;
  }

  /** Only a first run with no saved selection needs workspace discovery. */
  async resolveForRun(
    transport: SshTransport,
    projectPath: string,
    task: TaskWorkspaceRef,
  ): Promise<WorkspaceAdapter> {
    const existing = this.resolveExisting(task);
    if (existing) return existing;
    if (task.workspaceAdapter != null) {
      throw new Error(
        `workspace adapter "${task.workspaceAdapter}" is not registered for ${task.workspaceMode} mode`,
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
 * `git-twig` -> `git-worktree` -> `layerfs` -> `jj` -> `local`.
 */
export function createDefaultWorkspaceRegistry(): WorkspaceAdapterRegistry {
  return new WorkspaceAdapterRegistry()
    .register(gitTwigAdapter)
    .register(gitWorktreeAdapter)
    .register(layerfsAdapter)
    .register(jjAdapter)
    .register(localAdapter);
}

export const defaultWorkspaceRegistry = createDefaultWorkspaceRegistry();
