import type { AgentRuntime } from "@eta/client-contracts";
import type { ConversationStore } from "../conversations/store";
import type { MachineStore } from "../machines/store";
import type { ProjectRecord, ProjectStore } from "../projects/store";
import type { AgentRecord, AgentStore } from "./store";
import {
  externalAgentProjectBlock,
  externalProjectMachineId,
  isExternalRuntime,
} from "@eta/client-contracts";

/** What the bounds read besides the agent and the project: machine names and the home owners. */
export interface ExternalBoundsDeps {
  machines: MachineStore;
  agents: Pick<AgentStore, "get">;
}

/** The agent that owns `project` as its `agent_home`, if any. */
function ownerOf(
  project: Pick<ProjectRecord, "ownerAgentId">,
  agents: Pick<AgentStore, "get">,
): AgentRecord | undefined {
  return project.ownerAgentId === null
    ? undefined
    : agents.get(project.ownerAgentId);
}

/** Readable label for a machine id, falling back to the raw id when its row is gone. */
function machineLabel(machines: MachineStore, machineId: string): string {
  return machines.get(machineId)?.name ?? machineId;
}

/**
 * External runtimes (`runtime !== "eta"`) never wear a persona card.
 */
export function checkExternalPersona(
  runtime: AgentRuntime,
  persona: string | undefined,
): void {
  if (!isExternalRuntime(runtime)) return;
  if (persona !== undefined && persona.trim() !== "")
    throw new Error(`agents on ${runtime} cannot take a persona card`);
}

/**
 * External runtimes (`runtime !== "eta"`) must always be pinned to a concrete machine.
 */
export function checkExternalMachineRequired(
  runtime: AgentRuntime,
  machineId: string | null | undefined,
): void {
  if (!isExternalRuntime(runtime)) return;
  if (machineId === undefined || machineId === null)
    throw new Error(`agents on ${runtime} must be pinned to a machine`);
}

/**
 * Whether `agent` is forbidden from running in `project` under single-machine bounds for
 * external runtimes. Returns a clear, actionable message when forbidden, or `undefined` when OK.
 *
 * - Built-in `"eta"` agents are unconstrained.
 * - On an `agent_home` project: the owning agent may always run there (its home directory row lives
 *   on primary while its external sessions run on `agent.machineId`).
 * - On any other project: an external agent may participate or run only when pinned to the project's
 *   own machine.
 * - On another agent's `agent_home`: the same, except that the home of an external agent counts as
 *   being on its owner's machine.
 */
export function externalAgentProjectError(
  agent: Pick<AgentRecord, "id" | "name" | "runtime" | "machineId">,
  project: Pick<ProjectRecord, "kind" | "ownerAgentId" | "machineId">,
  deps: ExternalBoundsDeps,
): string | undefined {
  const owner = ownerOf(project, deps.agents);
  const block = externalAgentProjectBlock(agent, project, owner);
  if (block === "unpinned")
    return `${agent.name} runs on ${agent.runtime} and must be pinned to a machine`;
  if (block === "other_machine")
    return `${agent.name} runs on ${agent.runtime} (${machineLabel(deps.machines, agent.machineId!)}), so it cannot be used in a project on ${machineLabel(deps.machines, externalProjectMachineId(project, owner))}`;
  return undefined;
}

/**
 * Throw when `agent` violates single-machine bounds in `project`.
 */
export function checkExternalAgentProject(
  agent: Pick<AgentRecord, "id" | "name" | "runtime" | "machineId">,
  project: Pick<ProjectRecord, "kind" | "ownerAgentId" | "machineId">,
  deps: ExternalBoundsDeps,
): void {
  const problem = externalAgentProjectError(agent, project, deps);
  if (problem !== undefined) throw new Error(problem);
}

/**
 * Refuse changing an external agent's machine or switching an agent to an external runtime while it
 * still belongs to non-archived regular groups on another machine. Unrelated edits (name, model,
 * instructions, plugins) that keep `machineId` unchanged on an already-external agent are allowed.
 */
export function checkExternalMachineChange(
  deps: {
    conversations: ConversationStore;
    projects: ProjectStore;
    machines: MachineStore;
    agents: Pick<AgentStore, "get">;
  },
  before: AgentRecord,
  nextRuntime: AgentRuntime,
  nextMachineId: string | null,
): void {
  if (!isExternalRuntime(nextRuntime)) return;
  const movingToExternal = !isExternalRuntime(before.runtime);
  const changingMachine = nextMachineId !== before.machineId;
  if (!movingToExternal && !changingMachine) return;
  if (nextMachineId === null) return;

  const conflicts: string[] = [];
  for (const conversation of deps.conversations.list()) {
    if (conversation.archived || conversation.kind !== "group") continue;
    if (
      deps.conversations.participant(conversation.id, before.id) === undefined
    )
      continue;
    const project = deps.projects.get(conversation.projectId);
    if (
      project === undefined ||
      (project.kind === "agent_home" && project.ownerAgentId === before.id) ||
      externalProjectMachineId(project, ownerOf(project, deps.agents)) ===
        nextMachineId
    )
      continue;
    conflicts.push(
      `${conversation.name} (${machineLabel(deps.machines, externalProjectMachineId(project, ownerOf(project, deps.agents)))})`,
    );
  }
  if (conflicts.length > 0)
    throw new Error(
      `${before.name} runs on ${nextRuntime} and cannot be pinned to ${machineLabel(deps.machines, nextMachineId)} while still in groups on other machines: ${conflicts.join(", ")}`,
    );
}
