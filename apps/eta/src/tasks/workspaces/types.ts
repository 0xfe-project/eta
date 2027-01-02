import type { TaskChanges, TaskWorkspaceMode } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";

/** What of a task's isolated workspace the user cannot see yet. */
export interface Undelivered {
  /** The branch checked out, or null on a detached HEAD. */
  branch: string | null;
  /** How many uncommitted paths exist, and the first few of them. */
  changes: number;
  changed: string[];
  /** Commits/changes on this workspace branch not yet pushed/published. */
  unpushed: number;
  /** Whether the repository/store has a remote or upstream target (`main`). */
  hasRemote: boolean;
}

/** A prepared worktree/workspace directory returned by an adapter. */
export interface Worktree {
  /** The workspace root: the path the task shows and the next run finds. */
  path: string;
  /** Where the session works: the workspace root, or the same subdirectory the project is in. */
  cwd: string;
  branch: string;
  /** Initial Git HEAD, only when creating a task branch. */
  startRevision?: string;
}

/** Result returned by `WorkspaceAdapter.prepare`. */
interface PreparedWorkspace {
  /** Run-specific instructions derived from the workspace we actually prepared. */
  context?: string;
  /** Opaque comparison base, recorded once when creating the workspace. */
  startRevision?: string;
  /** The workspace root persisted on `task.worktree_path` (null/projectPath for local). */
  path: string;
  /** Working directory for the task session. */
  cwd: string;
  /** Branch name persisted on `task.worktree_branch` (null for local). */
  branch: string | null;
}

/** Per-call memoization bag shared across adapters during a single `inspect`/`resolveSelection`. */
export interface WorkspaceProbeContext {
  memo: <T>(key: string, load: () => Promise<T>) => Promise<T>;
}

/** Result of probing whether an adapter can serve a given project directory. */
export interface WorkspaceDetection {
  available: boolean;
  reason?: string | undefined;
  defaultBranch?: string | null | undefined;
  /** True when the path is a Git repository with no commits yet (unborn `HEAD`). */
  emptyGitRepo?: boolean | undefined;
  /**
   * True when the project explicitly binds itself to this adapter (e.g. a `.layerfs` /
   * `.eta/layerfs.json` binding file). Explicit bindings take priority in `auto` selection.
   */
  explicitBinding?: boolean | undefined;
  /** Optional adapter-specific metadata surfaced in `workspace_info`. */
  metadata?: Record<string, unknown> | undefined;
}

/** Side effects recorded during a `WorkspaceAdapter.prepare` attempt for safe rollback cleanup. */
export interface WorkspacePrepareEffects {
  gitCandidateBranch?:
    | {
        branch: string;
        existedBefore: boolean;
        expectedSha?: string | undefined;
        claimToken?: string | undefined;
      }
    | undefined;
  layerfsFork?:
    | {
        project: string;
        branch: string;
        completed: boolean;
      }
    | undefined;
  layerfsMount?: { project: string; branch: string } | undefined;
}

interface WorkspaceCleanupInput {
  projectPath: string;
  projectId: string;
  number: number;
  shortId: string;
  root: string;
  effects?: WorkspacePrepareEffects | undefined;
}

interface WorkspacePrepareInput {
  projectPath: string;
  projectId: string;
  number: number;
  /** Target branch name for this task (semantic or legacy persisted branch). */
  branch: string;
  /** True when the task previously materialized an isolated workspace that may have been cleaned up. */
  reattach?: boolean | undefined;
  /** Short stable task id suffix used if `-2`..`-50` are all taken on first materialization. */
  shortId?: string | undefined;
  /** Shell word for the eta data directory on the target machine (`"$HOME/.eta"` on daemons). */
  root: string;
  /** Base branch, tag, or commit SHA the workspace starts at; absent is the checkout/store default. */
  base?: string | null | undefined;
  /** Optional mutable bag filled with side effects observed before/during `prepare`. */
  effects?: WorkspacePrepareEffects | undefined;
}

export interface WorkspaceRemoveInput {
  projectPath: string;
  projectId?: string | undefined;
  path: string;
  number?: number | undefined;
  shortId?: string | undefined;
  branch?: string | null | undefined;
}

export interface WorkspaceChangesInput {
  /** The existing workspace directory on the project's machine. */
  root: string;
  startRevision: string | null;
  /** Select a single file from the current list, disambiguating paths with two statuses. */
  path?: string | undefined;
  status?: string | undefined;
}

interface WorkspaceUndeliveredInput {
  projectPath: string;
  path: string;
  number?: number | undefined;
  shortId?: string | undefined;
  branch?: string | null | undefined;
}

/**
 * Pluggable workspace backend for isolated or shared task execution.
 *
 * Adding a new VCS backend (such as `jj`) requires implementing this interface in a single file
 * and registering it in `createDefaultWorkspaceRegistry()`.
 */
export interface WorkspaceAdapter {
  readonly id: string;
  readonly kind: "isolated" | "local";
  readonly summary: string;
  /** Static, cache-friendly task session guidance injected only when a task uses this adapter. */
  readonly prompt: string;
  /** Optional subdirectory under `apps/eta/workspace-skills/` holding bundled `SKILL.md` folders. */
  readonly skillSubdir?: string | undefined;
  /** Optional primary skill name bundled under `skillSubdir` (e.g. `develop-in-layerfs`). */
  readonly skillName?: string | undefined;
  detect: (
    transport: SshTransport,
    projectPath: string,
    context?: WorkspaceProbeContext,
  ) => Promise<WorkspaceDetection>;
  prepare: (
    transport: SshTransport,
    input: WorkspacePrepareInput,
  ) => Promise<PreparedWorkspace>;
  /** List changes and optionally return one Git-style unified patch for the selected file. */
  changes?: (
    transport: SshTransport,
    input: WorkspaceChangesInput,
  ) => Promise<TaskChanges>;
  undelivered: (
    transport: SshTransport,
    input: WorkspaceUndeliveredInput,
  ) => Promise<Undelivered | null>;
  remove: (
    transport: SshTransport,
    input: WorkspaceRemoveInput,
  ) => Promise<"removed" | "kept" | "absent">;
  /**
   * Clean up strictly provably owned, clean artifacts created by a failed initial `prepare`.
   * Must preserve dirty overlays, unowned directories, and persistent branches when unsure.
   */
  cleanupFailedPrepare?:
    | ((
        transport: SshTransport,
        input: WorkspaceCleanupInput,
      ) => Promise<{ ok: boolean; reason?: string | undefined }>)
    | undefined;
  /**
   * Check whether this adapter still has active/unverified workspace residue for a task before
   * allowing a compensating workspace switch.
   */
  checkSwitchResidue?:
    | ((
        transport: SshTransport,
        input: {
          projectPath: string;
          projectId: string;
          number: number;
          shortId: string;
          root: string;
          previouslyFailed: boolean;
        },
      ) => Promise<{ hasResidue: boolean; reason?: string | undefined }>)
    | undefined;
  /** Optional branch name normalizer applied when persisting `worktree_branch` on create. */
  normalizeBranch?: ((branch: string, shortId?: string) => string) | undefined;
  /** Optional override for the prompt's `## Where you work` sentence. */
  describeWorkingIn?:
    | ((input: { cwd: string; branch: string | null }) => string)
    | undefined;
  /** Optional override for the prompt's `## Delivering the result` code bullet. */
  describeDelivering?:
    | ((input: {
        cwd: string;
        branch: string | null;
        again: boolean;
      }) => string)
    | undefined;
}

/** Status row returned per registered adapter by `workspace_info`. */
export interface WorkspaceAdapterStatus {
  id: string;
  available: boolean;
  recommended: boolean;
  summary: string;
  reason?: string | undefined;
}

/** Extensible project & workspace discovery result returned by `workspace_info`. */
export interface WorkspaceInfoResult {
  project: { id: string; name: string } | null;
  machine: { id: string; name: string; kind: string; status: string };
  path: string;
  recommended: string;
  defaultBranch: string | null;
  adapters: WorkspaceAdapterStatus[];
  metadata?: Record<string, unknown> | undefined;
}

/** Resolved SQLite-compatible mode (`worktree` | `local`) plus concrete adapter id. */
export interface ResolvedWorkspaceSelection {
  mode: TaskWorkspaceMode;
  adapter: string | null;
}

/**
 * Thrown strictly when a workspace selector or adapter cannot serve a project during synchronous
 * selection/validation (never for unrelated task/assignee/graph errors).
 */
export class WorkspaceSelectionError extends Error {
  readonly requested: string;
  readonly reason: string;
  readonly adapterId: string | undefined;

  constructor(input: {
    message: string;
    requested: string;
    reason: string;
    adapterId?: string | undefined;
    phase?: "create" | "update" | undefined;
    taskNumber?: number | undefined;
  }) {
    const recovery =
      input.phase === "update"
        ? `${input.taskNumber === undefined ? "The task" : `Task #${input.taskNumber}`} was kept unchanged. Call \`workspace_info\` for that project and machine to inspect available adapters before retrying with an explicit \`workspace\` choice.`
        : `No task was created. Call \`workspace_info\` for that project and machine to inspect available adapters, then decide based on the failure reason and isolation requirements whether to re-initiate with an explicit \`workspace\` choice.`;
    super(`${input.message}. ${recovery}`);
    this.name = "WorkspaceSelectionError";
    this.requested = input.requested;
    this.reason = input.reason;
    this.adapterId = input.adapterId;
  }
}
