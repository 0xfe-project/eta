/**
 * Making a group: the rules `conversations.create` applies, in one place, so the user's dialog and
 * Captain's confirmed proposal make the same kind of group.
 *
 * Who is in it (at least one agent), who its steward is (one of them, chosen when it is made: the
 * first member unless the caller says otherwise, or nobody), and what it is called when nobody named
 * it (the project's name). A project has no steward to fall back on: the group's is its own.
 */
import type { AgentStore } from "../agents/store";
import type { MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { Engine } from "./engine";
import type { ConversationRecord, ConversationStore } from "./store";
import type { Timeline } from "./timeline";
import { checkExternalAgentProject } from "../agents/bounds";
import { announceSteward } from "./steward";
import { defaultGroupName } from "./views";

export interface GroupDeps {
  agents: AgentStore;
  machines: MachineStore;
  projects: ProjectStore;
  conversations: ConversationStore;
}

export interface NewGroup {
  projectId: string;
  agentIds: readonly string[];
  /** One of `agentIds`, or null for none; left out, the first of them. */
  stewardId?: string | null | undefined;
  name?: string | undefined;
}

export function createGroup(
  deps: GroupDeps,
  input: NewGroup,
): ConversationRecord {
  const { agents, projects, conversations } = deps;
  const agent = (id: string): string => {
    const found = agents.get(id);
    if (found === undefined) throw new Error(`no such agent: ${id}`);
    if (found.systemRole === "captain")
      throw new Error("Captain cannot be a member of a group conversation");
    return id;
  };
  const project = projects.get(input.projectId);
  if (project === undefined) throw new Error("no such project");
  const members = [...new Set(input.agentIds.map(agent))];
  // A conversation nobody is in would be an empty room.
  if (members.length === 0)
    throw new Error("a group needs at least one member");
  for (const id of members)
    checkExternalAgentProject(agents.get(id)!, project, deps.machines);
  const stewardId =
    input.stewardId === undefined ? members[0]! : input.stewardId;
  if (stewardId !== null && !members.includes(agent(stewardId)))
    throw new Error("the steward has to be a member");
  const given = input.name?.trim();
  // A group nobody named takes the project's name, not the names of who is in it.
  const name =
    given === undefined || given === ""
      ? defaultGroupName(
          project.name,
          members.map((id) => agents.get(id)?.name),
        )
      : given;
  return conversations.create({
    projectId: project.id,
    kind: "group",
    name,
    agentIds: members,
    stewardId,
  });
}

/** A group in the project, not archived, already called `name`: the one a new group would clash with. */
export function groupNamed(
  conversations: ConversationStore,
  projectId: string,
  name: string,
): ConversationRecord | undefined {
  const wanted = name.trim();
  return conversations
    .list()
    .find(
      (conversation) =>
        conversation.projectId === projectId &&
        conversation.kind === "group" &&
        !conversation.archived &&
        conversation.name.trim() === wanted,
    );
}

/** Add one or more existing agents to a conversation, checking external-agent machine bounds. */
export function inviteGroupMembers(
  deps: {
    agents: AgentStore;
    machines: MachineStore;
    projects: ProjectStore;
    conversations: ConversationStore;
    changed: (conversationIds?: readonly string[]) => void;
  },
  input: {
    conversation: ConversationRecord;
    agentIds: readonly string[];
  },
): { added: number; conversation: ConversationRecord } {
  const { agents, machines, projects, conversations, changed } = deps;
  const { conversation, agentIds } = input;
  if (agentIds.length === 0)
    throw new Error("conversations.invite needs agentIds");
  const project = projects.get(conversation.projectId);
  for (const id of agentIds) {
    const found = agents.get(id);
    if (found === undefined) throw new Error(`no such agent: ${id}`);
    if (found.systemRole === "captain")
      throw new Error("Captain cannot be added to a group conversation");
    if (project !== undefined)
      checkExternalAgentProject(found, project, machines);
  }
  const added = conversations.addParticipants(conversation.id, agentIds);
  changed([conversation.id]);
  return { added, conversation: conversations.get(conversation.id)! };
}

/** Remove an agent from a conversation, stopping its active turn and clearing steward if it left. */
export function removeGroupMember(
  deps: {
    agents: AgentStore;
    conversations: ConversationStore;
    timeline: Timeline;
    engine: Pick<Engine, "stopMember">;
    changed: (conversationIds?: readonly string[]) => void;
  },
  input: {
    conversation: ConversationRecord;
    agentId: string;
  },
): { removed: boolean; conversation: ConversationRecord } {
  const { agents, conversations, timeline, engine, changed } = deps;
  const { conversation, agentId } = input;
  // What the member was answering stops with it; its session stays, as a record.
  engine.stopMember(conversation.id, agentId);
  // A steward that leaves takes the role with it: the group has none until someone is
  // made one, and nobody is pulled back in for a message that names nobody.
  const removed = conversations.removeParticipant(conversation.id, agentId);
  if (removed && conversation.stewardId === agentId)
    announceSteward(
      { agents, timeline },
      conversation.id,
      agentId,
      null,
      "left",
    );
  changed([conversation.id]);
  return { removed, conversation: conversations.get(conversation.id)! };
}

/** Set or clear a conversation's steward among its current members and announce the change. */
export function setGroupSteward(
  deps: {
    agents: AgentStore;
    conversations: ConversationStore;
    timeline: Timeline;
    changed: (conversationIds?: readonly string[]) => void;
  },
  input: {
    conversation: ConversationRecord;
    agentId: string | null;
  },
): ConversationRecord {
  const { agents, conversations, timeline, changed } = deps;
  const { conversation, agentId } = input;
  if (agentId !== null) {
    const found = agents.get(agentId);
    if (found === undefined) throw new Error(`no such agent: ${agentId}`);
    if (found.systemRole === "captain")
      throw new Error("Captain cannot be the steward of a group conversation");
    if (
      !conversations
        .participants(conversation.id)
        .some((member) => member.agentId === agentId)
    )
      throw new Error(`${agentId} is not a member of this conversation`);
  }
  const updated = conversations.setSteward(conversation.id, agentId)!;
  announceSteward(
    { agents, timeline },
    conversation.id,
    conversation.stewardId,
    updated.stewardId,
  );
  changed([conversation.id]);
  return updated;
}
