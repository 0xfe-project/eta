import type {
  AgentView,
  CaptainIdentitySection,
  ConversationSummary,
} from "@eta/client-contracts";
import type { WireState } from "../../connection/types";
import type { ShellContext } from "../../extensions/types";
import { CONVERSATION_VIEW } from "../conversation/kind";

type Role = Pick<AgentView, "systemRole">;

const isCaptain = (agent: Role) => agent.systemRole === "captain";

export function captainIdentity(
  state: WireState,
): CaptainIdentitySection | undefined {
  return state.targets.captain?.sections.identity as
    | CaptainIdentitySection
    | undefined;
}

export function captainInFront(
  ctx: ShellContext,
): CaptainIdentitySection | undefined {
  const tab = ctx.activeTab;
  const identity = captainIdentity(ctx.wire.store.getState());
  return tab?.kind === CONVERSATION_VIEW && identity?.conversationId === tab.id
    ? identity
    : undefined;
}

export function captainNeedsModel(
  state: WireState,
  conversationId: string,
): boolean {
  const identity = captainIdentity(state);
  return identity?.conversationId === conversationId && identity.model === null;
}

const ordinary = new WeakMap<readonly AgentView[], AgentView[]>();

/** The agents a person works with: the list without Captain, the same array for the same input. */
export function ordinaryAgents(agents: readonly AgentView[]): AgentView[] {
  let kept = ordinary.get(agents);
  if (kept === undefined) {
    kept = agents.filter((agent) => !isCaptain(agent));
    ordinary.set(agents, kept);
  }
  return kept;
}

const rowsKept = new WeakMap<
  readonly { agentId: string }[],
  { agents: readonly AgentView[] | undefined; kept: unknown[] }
>();

/** Rows that belong to an agent (an MCP server, say), without Captain's; cached like the rest. */
export function withoutCaptainRows<T extends { agentId: string }>(
  rows: readonly T[],
  agents: readonly AgentView[] | undefined,
): T[] {
  const cached = rowsKept.get(rows);
  if (cached !== undefined && cached.agents === agents)
    return cached.kept as T[];
  const captains = new Set(
    (agents ?? []).filter(isCaptain).map((agent) => agent.id),
  );
  const kept = rows.filter((row) => !captains.has(row.agentId));
  rowsKept.set(rows, { agents, kept });
  return kept;
}

const listed = new WeakMap<
  readonly ConversationSummary[],
  { agents: readonly AgentView[] | undefined; kept: ConversationSummary[] }
>();

/**
 * The conversations without Captain's own one. A host lists it under its own kind, `captain`, if
 * at all (today's leaves it out of the list); a host that lists it as the group of one it is gives
 * a single member, which Captain's word in the agents list tells apart from an ordinary agent's own
 * chat. The same arrays in give the same array out, so a selector that reads it does not render
 * again.
 */
export function withoutCaptainConversation(
  conversations: readonly ConversationSummary[],
  agents: readonly AgentView[] | undefined,
): ConversationSummary[] {
  const cached = listed.get(conversations);
  if (cached !== undefined && cached.agents === agents) return cached.kept;
  const captains = new Set(
    (agents ?? []).filter(isCaptain).map((agent) => agent.id),
  );
  const kept = conversations.filter(
    (conversation) =>
      conversation.kind !== "captain" &&
      !(
        conversation.participants.length === 1 &&
        captains.has(conversation.participants[0]!.agentId)
      ),
  );
  listed.set(conversations, { agents, kept });
  return kept;
}
