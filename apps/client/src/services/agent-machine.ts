import type {
  AgentRuntime,
  AgentView,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import {
  externalAgentProjectBlock,
  externalProjectMachineId,
  isExternalRuntime,
} from "@eta/client-contracts";
import { localizedText } from "../i18n";

/** Minimal agent shape accepted by pickers and test fixtures alike. */
export interface AgentMachineRef {
  runtime?: AgentRuntime | undefined;
  machineId?: string | null | undefined;
}

/** Whether an agent's runtime is external to eta's own loop. */
function isExternalAgent(agent: AgentMachineRef): boolean {
  return agent.runtime !== undefined && isExternalRuntime(agent.runtime);
}

/**
 * Whether `agent` can participate or run in a regular project hosted on `machineId`.
 * Built-in `"eta"` agents (or fixtures omitting `runtime` / `machineId`) are always allowed; when
 * `machineId` is unknown (`undefined`), the check stays permissive for minimal fixtures.
 */
export function agentAllowedOnMachine(
  agent: AgentMachineRef,
  machineId: string | undefined,
): boolean {
  if (!isExternalAgent(agent)) return true;
  if (machineId === undefined) return true;
  return agent.machineId === machineId;
}

/**
 * Muted single-machine note shown when disabling an external agent whose pinned machine differs
 * from `targetMachineId`, or `undefined` when the agent can join.
 */
export function onlyOnMachineNote(
  agent: AgentMachineRef,
  targetMachineId: string | undefined,
  machines: readonly Pick<MachineView, "id" | "name">[],
): string | undefined {
  if (agentAllowedOnMachine(agent, targetMachineId)) return undefined;
  const label = agent.machineId
    ? (machines.find((m) => m.id === agent.machineId)?.name ?? agent.machineId)
    : undefined;
  if (label === undefined)
    return localizedText("Pinned to another machine", "固定在其他机器");
  return localizedText(`Only on ${label}`, `仅限 ${label}`);
}

/** The agent as the host's project bounds read it. */
type AgentProjectRef = Pick<AgentView, "id" | "runtime" | "machineId">;

/** The agent that owns `project` as its `agent_home`, among `agents`. */
function ownerOf(
  project: ProjectView,
  agents: readonly AgentProjectRef[],
): AgentProjectRef | undefined {
  return agents.find((agent) => agent.id === project.ownerAgentId);
}

/**
 * Whether `agent` can participate or run in `project`, by the same judgment the host makes. An
 * unknown project (`undefined`) stays permissive; the host decides then.
 */
export function agentAllowedInProject(
  agent: AgentProjectRef,
  project: ProjectView | undefined,
  agents: readonly AgentProjectRef[],
): boolean {
  return (
    project === undefined ||
    externalAgentProjectBlock(agent, project, ownerOf(project, agents)) ===
      undefined
  );
}

/**
 * Muted note shown when disabling an external agent that `project` refuses, or `undefined` when
 * the agent can join. A home workspace shows no machine of its own, so its note names it.
 */
export function projectBlockNote(
  agent: AgentProjectRef,
  project: ProjectView | undefined,
  machines: readonly Pick<MachineView, "id" | "name">[],
  agents: readonly AgentProjectRef[],
): string | undefined {
  if (project === undefined) return undefined;
  const owner = ownerOf(project, agents);
  const block = externalAgentProjectBlock(agent, project, owner);
  if (block === "unpinned")
    return localizedText("Not pinned to a machine", "未固定机器");
  if (block !== "other_machine") return undefined;
  const machineId = externalProjectMachineId(project, owner);
  const note = onlyOnMachineNote(agent, machineId, machines);
  if (project.kind !== "agent_home" || note === undefined) return note;
  const group = machines.find((m) => m.id === machineId)?.name ?? machineId;
  return localizedText(
    `${note} · this group is on ${group}`,
    `${note} · 此群在 ${group}`,
  );
}
