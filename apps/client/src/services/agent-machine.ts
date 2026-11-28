import type {
  AgentRuntime,
  AgentView,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import {
  externalAgentProjectBlock,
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

/**
 * Whether `agent` can participate or run in `project`, by the same judgment the host makes. An
 * unknown project (`undefined`) stays permissive; the host decides then.
 */
export function agentAllowedInProject(
  agent: AgentProjectRef,
  project: ProjectView | undefined,
): boolean {
  return (
    project === undefined ||
    externalAgentProjectBlock(agent, project) === undefined
  );
}

/**
 * Muted note shown when disabling an external agent that `project` refuses, or `undefined` when
 * the agent can join.
 */
export function projectBlockNote(
  agent: AgentProjectRef,
  project: ProjectView | undefined,
  machines: readonly Pick<MachineView, "id" | "name">[],
): string | undefined {
  const block =
    project === undefined
      ? undefined
      : externalAgentProjectBlock(agent, project);
  if (block === "unpinned")
    return localizedText("Not pinned to a machine", "未固定机器");
  if (block === "foreign_home")
    return localizedText("Only in its own workspace", "仅限自己的工作区");
  if (block === "other_machine")
    return onlyOnMachineNote(agent, project!.machineId, machines);
  return undefined;
}
