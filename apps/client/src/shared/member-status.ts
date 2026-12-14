import type { AgentView, MemberView } from "@eta/client-contracts";
import { formatLocale, uiText } from "../i18n";

export const activeReply = (status: string) =>
  ["queued", "working", "stopping", "waiting_for_input"].includes(status);

/** True when a conversation member row represents Captain (by id or `systemRole`). */
export function isCaptainMember(
  member: Pick<MemberView, "agentId">,
  options: {
    captainAgentId?: string | null;
    agents?: readonly Pick<AgentView, "id" | "systemRole">[];
  },
): boolean {
  if (options.captainAgentId && member.agentId === options.captainAgentId)
    return true;
  const agent = options.agents?.find((item) => item.id === member.agentId);
  return agent?.systemRole === "captain";
}

/** Filters Captain out of regular member lists so Captain renders once in its dedicated card. */
export function filterRegularMembers<T extends Pick<MemberView, "agentId">>(
  members: readonly T[],
  options: {
    captainAgentId?: string | null;
    agents?: readonly Pick<AgentView, "id" | "systemRole">[];
  },
): T[] {
  return members.filter((member) => !isCaptainMember(member, options));
}

const memberStates: Record<string, Parameters<typeof uiText>[0]> = {
  working: "memberWorking",
  running: "running",
  waiting_for_input: "waitingForInput",
  queued: "queued",
  stopping: "stopping",
};

/**
 * What a member is doing, in words. A member whose session is compacting says so over whatever
 * its reply is doing: a compaction holds the reply until it is done, and it is the thing to wait
 * for.
 */
export function memberStatus(status: string, compacting = false) {
  if (compacting) return uiText("memberCompacting");
  if (status === "idle") return uiText("idle");
  if (formatLocale() === "zh-CN" && Object.hasOwn(memberStates, status))
    return uiText(memberStates[status]!);
  return status.replaceAll("_", " ");
}
