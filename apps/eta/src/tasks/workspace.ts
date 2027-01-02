/**
 * Backward-compatible task workspace facade backed by `WorkspaceAdapterRegistry`.
 *
 * Existing callers (`prepareWorktree`, `removeWorktree`, `undelivered`, `workspaceChooser`) keep
 * their exact signatures and Git worktree behavior while new callers use `workspaceResolver`,
 * `workspaceInspector`, and `defaultWorkspaceRegistry` from `./workspaces`.
 */
import type { TaskWorkspaceMode } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";
import type { ConversationStore } from "../conversations/store";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { TaskStore } from "./store";
import type { WorkspaceChoice } from "./tools";
import type {
  ResolvedWorkspaceSelection,
  Undelivered,
  WorkspaceAdapterRegistry,
  WorkspaceInfoResult,
  Worktree,
} from "./workspaces";
import { shellQuote } from "@eta/ssh";
import { shortTaskId } from "./branch";
import { defaultWorkspaceRegistry, gitWorktreeAdapter } from "./workspaces";

export {
  defaultWorkspaceRegistry,
  WorkspaceAdapterRegistry,
} from "./workspaces";
export type {
  Undelivered,
  WorkspaceInfoResult,
  Worktree,
} from "./workspaces";

export interface WorkspaceResolver {
  (
    conversationId: string,
    requested: string | undefined,
  ): Promise<ResolvedWorkspaceSelection>;
}

export interface WorkspaceTaskResolver {
  (taskId: string, requested: string): Promise<ResolvedWorkspaceSelection>;
}

/**
 * Remove a task's Git worktree once finished, archived, or deleted (clean-only; branches stay).
 */
export async function removeWorktree(
  transport: SshTransport,
  input: { projectPath: string; path: string },
): Promise<"removed" | "kept" | "absent"> {
  return await gitWorktreeAdapter.remove(transport, input);
}

/**
 * Check uncommitted changes (ignoring `.eta/`) and unpushed commits in a Git worktree.
 */
export async function undelivered(
  transport: SshTransport,
  path: string,
): Promise<Undelivered | null> {
  return await gitWorktreeAdapter.undelivered(transport, {
    projectPath: path,
    path,
  });
}

/**
 * Make or reuse a linked Git worktree for a task on the project's machine.
 */
export async function prepareWorktree(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    /** Target git branch for this task (semantic or legacy persisted branch). */
    branch: string;
    /** True when the task previously materialized a worktree that may have been cleaned up. */
    reattach?: boolean | undefined;
    /** Short stable task id suffix used if `-2`..`-50` are all taken on first materialization. */
    shortId?: string | undefined;
    root: string;
    /**
     * The git branch, tag, or commit SHA the worktree starts at. Absent is the project checkout's
     * HEAD, which is where a worktree has always started.
     */
    base?: string | null | undefined;
  },
): Promise<Worktree> {
  const made = await gitWorktreeAdapter.prepare(transport, input);
  return {
    path: made.path,
    cwd: made.cwd,
    branch: made.branch ?? input.branch,
    ...(made.startRevision ? { startRevision: made.startRevision } : {}),
  };
}

/**
 * Resolve `undefined` / `"auto"` / `"worktree"` / `"local"` / `<adapterId>` for a conversation's
 * project into `{ mode, adapter }`.
 */
export function workspaceResolver(deps: {
  conversations: ConversationStore;
  projects: ProjectStore;
  machines: MachineStore;
  transport: (machine: MachineRecord) => SshTransport;
  registry?: WorkspaceAdapterRegistry | undefined;
}): WorkspaceResolver {
  const registry = deps.registry ?? defaultWorkspaceRegistry;
  return async (
    conversationId: string,
    requested: string | undefined,
  ): Promise<ResolvedWorkspaceSelection> => {
    const conversation = deps.conversations.get(conversationId);
    const project =
      conversation === undefined
        ? undefined
        : deps.projects.get(conversation.projectId);
    const machine =
      project === undefined ? undefined : deps.machines.get(project.machineId);
    if (project === undefined || machine === undefined)
      throw new Error("this conversation's project is gone");
    return await registry.resolveSelection(
      deps.transport(machine),
      project.path,
      requested,
      { phase: "create" },
    );
  };
}

/**
 * Resolve and validate an explicit compensating `workspace` change against a task's actual
 * project and machine, refusing when an existing or partially created non-empty workspace
 * directory is already present on disk.
 */
export function workspaceTaskResolver(deps: {
  tasks: Pick<TaskStore, "find" | "failedWorkspaceAdapters">;
  projects: Pick<ProjectStore, "get">;
  machines: Pick<MachineStore, "get">;
  transport: (machine: MachineRecord) => SshTransport;
  dataDir: string;
  registry?: WorkspaceAdapterRegistry | undefined;
}): WorkspaceTaskResolver {
  const registry = deps.registry ?? defaultWorkspaceRegistry;
  return async (
    taskId: string,
    requested: string,
  ): Promise<ResolvedWorkspaceSelection> => {
    const task = deps.tasks.find(taskId);
    if (task === undefined) throw new Error(`no such task: ${taskId}`);
    const project =
      task.projectId === null ? undefined : deps.projects.get(task.projectId);
    const machine =
      project === undefined ? undefined : deps.machines.get(project.machineId);
    if (project === undefined || machine === undefined) {
      throw new Error(`task #${task.number}'s project is gone`);
    }
    const transport = deps.transport(machine);
    const resolved = await registry.resolveSelection(
      transport,
      project.path,
      requested,
      {
        phase: "update",
        taskNumber: task.number,
        disallowImplicitLocal: task.workspaceMode === "worktree",
      },
    );
    const root =
      machine.kind === "primary" ? shellQuote(deps.dataDir) : '"$HOME/.eta"';
    const checkScript = [
      `wt=${root}/worktrees/${shellQuote(project.id)}/task-${task.number}`,
      `if [ ! -e "$wt" ]; then echo ABSENT; exit 0; fi`,
      `if [ -d "$wt" ] && [ ! -e "$wt/.git" ] && [ ! -e "$wt/.jj" ] && [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then`,
      `  rmdir "$wt" >/dev/null 2>&1 || { echo EXISTS; exit 0; }`,
      `  echo ABSENT; exit 0`,
      `fi`,
      `echo EXISTS`,
    ].join("\n");
    const check = await transport.run(checkScript, { timeoutMs: 15_000 });
    if (check.code !== 0 || check.timedOut === true) {
      throw new Error(
        `cannot switch workspace of task #${task.number}: could not verify whether a workspace directory exists on disk (${check.stderr.trim() || `exit ${check.code}${check.timedOut ? ", timeout" : ""}`})`,
      );
    }
    if (check.stdout.trim() !== "ABSENT") {
      throw new Error(
        `cannot switch workspace of task #${task.number}: a workspace directory already exists or was partially created on disk for this task; remove or resolve it before retrying`,
      );
    }
    const previouslyFailed = deps.tasks.failedWorkspaceAdapters(task.id);
    const adaptersToCheck = new Set<string>();
    for (const candidate of [
      task.workspaceAdapter,
      resolved.adapter,
      ...previouslyFailed,
    ]) {
      if (candidate !== null && candidate !== "" && candidate !== "local") {
        adaptersToCheck.add(candidate);
      }
    }
    const shortId = shortTaskId(task.id);
    for (const adapterId of adaptersToCheck) {
      const adapter = registry.get(adapterId);
      const isPreviouslyFailed =
        adapterId === task.workspaceAdapter ||
        previouslyFailed.includes(adapterId);
      if (adapter === undefined) {
        if (isPreviouslyFailed) {
          throw new Error(
            `cannot switch workspace of task #${task.number}: previously failed adapter "${adapterId}" is not registered to verify workspace residue`,
          );
        }
        continue;
      }
      if (adapter.checkSwitchResidue === undefined) continue;
      const residue = await adapter.checkSwitchResidue(transport, {
        projectPath: project.path,
        projectId: project.id,
        number: task.number,
        shortId,
        root,
        previouslyFailed: isPreviouslyFailed,
      });
      if (residue.hasResidue) {
        throw new Error(
          `cannot switch workspace of task #${task.number}: ${residue.reason ?? `adapter "${adapterId}" still has workspace residue for this task`}`,
        );
      }
    }
    return resolved;
  };
}

/**
 * Backward-compatible mode-only chooser returning `"worktree" | "local"`.
 */
export function workspaceChooser(deps: {
  conversations: ConversationStore;
  projects: ProjectStore;
  machines: MachineStore;
  transport: (machine: MachineRecord) => SshTransport;
  registry?: WorkspaceAdapterRegistry | undefined;
}): WorkspaceChoice {
  const resolve = workspaceResolver(deps);
  return async (
    conversationId: string,
    requested: TaskWorkspaceMode | undefined,
  ): Promise<TaskWorkspaceMode> =>
    (await resolve(conversationId, requested)).mode;
}

/**
 * Inspect workspace adapters for a project/machine pair (backing `workspace_info`).
 */
export function workspaceInspector(deps: {
  projects: ProjectStore;
  machines: MachineStore;
  transport: (machine: MachineRecord) => SshTransport;
  registry?: WorkspaceAdapterRegistry | undefined;
}) {
  const registry = deps.registry ?? defaultWorkspaceRegistry;
  return async (input: {
    project: { id: string; name: string } | null;
    machine: MachineRecord;
    path: string;
  }): Promise<WorkspaceInfoResult> => {
    if (input.machine.status !== "online" && input.machine.kind !== "primary") {
      return {
        project: input.project,
        machine: {
          id: input.machine.id,
          name: input.machine.name,
          kind: input.machine.kind,
          status: input.machine.status,
        },
        path: input.path,
        recommended: "local",
        defaultBranch: null,
        adapters: registry.list().map((adapter) => ({
          id: adapter.id,
          available: false,
          recommended: adapter.id === "local",
          summary: adapter.summary,
          reason: `machine "${input.machine.name}" is ${input.machine.status}`,
        })),
      };
    }
    const inspected = await registry.inspect(
      deps.transport(input.machine),
      input.path,
    );
    return {
      project: input.project,
      machine: {
        id: input.machine.id,
        name: input.machine.name,
        kind: input.machine.kind,
        status: input.machine.status,
      },
      path: input.path,
      recommended: inspected.recommended,
      defaultBranch: inspected.defaultBranch,
      adapters: inspected.adapters,
      ...(inspected.metadata === undefined
        ? {}
        : { metadata: inspected.metadata }),
    };
  };
}
