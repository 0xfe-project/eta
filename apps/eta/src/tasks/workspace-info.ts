import type { SshTransport } from "@eta/ssh";
import type { ConversationStore } from "../conversations/store";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectRecord, ProjectStore } from "../projects/store";
import type { WorkspaceAdapterRegistry } from "./workspace";
import { defineTool, text, toolError } from "@eta/harness";
import { Type } from "typebox";
import { defaultWorkspaceRegistry, workspaceInspector } from "./workspace";

/** Static description kept 100% invariant across machines and repos for prompt-cache stability. */
const WORKSPACE_INFO_DESCRIPTION =
  "Inspect project and workspace backend details for a project directory and machine: " +
  "returns the resolved project, machine, path, default branch, recommended adapter, and " +
  "available/unavailable workspace adapters with concise summaries. Read-only; call this " +
  "when you want to inspect the workspace or choose a specific adapter id for draft_task, " +
  'create_task, or dispatch_task. Default workspace: "auto" / "worktree" requires no prior call.';

const WORKSPACE_INFO_PARAMETERS = Type.Object(
  {
    project: Type.Optional(
      Type.String({
        description:
          "Optional project id, project name, or absolute directory path (defaults to the current conversation's project).",
      }),
    ),
    machine: Type.Optional(
      Type.String({
        description:
          "Optional machine id or name (defaults to the resolved project's machine, or the primary machine).",
      }),
    ),
  },
  { additionalProperties: false },
);

export interface WorkspaceInfoToolDeps {
  conversations: Pick<ConversationStore, "get">;
  projects: Pick<ProjectStore, "get" | "list">;
  machines: Pick<MachineStore, "get" | "list" | "primary">;
  transport: (machine: MachineRecord) => SshTransport;
  registry?: WorkspaceAdapterRegistry | undefined;
  defaultConversationId?: string | undefined;
  formatJson?: ((value: unknown) => string) | undefined;
}

const isAbsolutePath = (raw: string): boolean =>
  raw.startsWith("/") || /^[a-z]:[\\/]/i.test(raw);

function resolveMachine(
  machines: WorkspaceInfoToolDeps["machines"],
  raw: string | undefined,
  fallbackMachineId: string | undefined,
): MachineRecord {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    const resolved =
      fallbackMachineId === undefined
        ? machines.primary()
        : (machines.get(fallbackMachineId) ?? machines.primary());
    if (resolved === undefined) throw new Error("no machine is available");
    return resolved;
  }
  const byId = machines.get(trimmed);
  if (byId !== undefined) return byId;
  const lower = trimmed.toLowerCase();
  const byName = machines
    .list()
    .find((machine) => machine.name.toLowerCase() === lower);
  if (byName !== undefined) return byName;
  throw new Error(`no such machine: ${trimmed}`);
}

function resolveProjectTarget(
  deps: Pick<
    WorkspaceInfoToolDeps,
    "conversations" | "projects" | "machines" | "defaultConversationId"
  >,
  rawProject: string | undefined,
  rawMachine: string | undefined,
): {
  project: ProjectRecord | null;
  machine: MachineRecord;
  path: string;
} {
  const explicitMachine =
    rawMachine !== undefined && rawMachine.trim() !== ""
      ? resolveMachine(deps.machines, rawMachine, undefined)
      : undefined;
  const trimmedProject = rawProject?.trim() ?? "";
  if (trimmedProject !== "") {
    const all = deps.projects.list();
    const byId = deps.projects.get(trimmedProject);
    if (byId !== undefined) {
      return {
        project: byId,
        machine:
          explicitMachine ??
          resolveMachine(deps.machines, undefined, byId.machineId),
        path: byId.path,
      };
    }
    const lower = trimmedProject.toLowerCase();
    const scoped =
      explicitMachine === undefined
        ? all
        : all.filter((item) => item.machineId === explicitMachine.id);
    const byPath =
      scoped.find((item) => item.path === trimmedProject) ??
      all.find((item) => item.path === trimmedProject);
    if (byPath !== undefined) {
      return {
        project: byPath,
        machine:
          explicitMachine ??
          resolveMachine(deps.machines, undefined, byPath.machineId),
        path: byPath.path,
      };
    }
    const byName =
      scoped.find((item) => item.name.toLowerCase() === lower) ??
      all.find((item) => item.name.toLowerCase() === lower);
    if (byName !== undefined) {
      return {
        project: byName,
        machine:
          explicitMachine ??
          resolveMachine(deps.machines, undefined, byName.machineId),
        path: byName.path,
      };
    }
    if (isAbsolutePath(trimmedProject)) {
      return {
        project: null,
        machine:
          explicitMachine ??
          resolveMachine(deps.machines, undefined, undefined),
        path: trimmedProject,
      };
    }
    throw new Error(`no such project: ${trimmedProject}`);
  }

  const conversation =
    deps.defaultConversationId === undefined
      ? undefined
      : deps.conversations.get(deps.defaultConversationId);
  if (conversation !== undefined && conversation.kind === "captain") {
    const userProjects = deps.projects
      .list()
      .filter(
        (item) =>
          item.kind === "project" &&
          !item.archived &&
          (explicitMachine === undefined ||
            item.machineId === explicitMachine.id),
      );
    if (userProjects.length === 1) {
      const only = userProjects[0]!;
      return {
        project: only,
        machine:
          explicitMachine ??
          resolveMachine(deps.machines, undefined, only.machineId),
        path: only.path,
      };
    }
  }
  const project =
    conversation === undefined
      ? undefined
      : deps.projects.get(conversation.projectId);
  if (project !== undefined) {
    return {
      project,
      machine:
        explicitMachine ??
        resolveMachine(deps.machines, undefined, project.machineId),
      path: project.path,
    };
  }
  throw new Error(
    "no default project found; pass `project` (id, name, or absolute path)",
  );
}

/**
 * Create the static, read-only `workspace_info({ project?, machine? })` tool.
 */
export function createWorkspaceInfoTool(deps: WorkspaceInfoToolDeps) {
  const inspect = workspaceInspector({
    projects: deps.projects as ProjectStore,
    machines: deps.machines as MachineStore,
    transport: deps.transport,
    registry: deps.registry ?? defaultWorkspaceRegistry,
  });
  const formatJson =
    deps.formatJson ?? ((value: unknown) => JSON.stringify(value, null, 2));
  return defineTool({
    name: "workspace_info",
    label: "workspace_info",
    description: WORKSPACE_INFO_DESCRIPTION,
    parameters: WORKSPACE_INFO_PARAMETERS,
    async execute(args) {
      try {
        const target = resolveProjectTarget(deps, args.project, args.machine);
        const info = await inspect({
          project:
            target.project === null
              ? null
              : { id: target.project.id, name: target.project.name },
          machine: target.machine,
          path: target.path,
        });
        return text(formatJson(info), info);
      } catch (error) {
        return toolError(
          error instanceof Error ? error.message : String(error),
        );
      }
    },
  });
}
