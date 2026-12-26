import type { ConversationSummary, MemberView } from "@eta/client-contracts";
import type { WireState } from "../../connection/types";
import { conversationTarget } from "../conversation/facts";

export interface Members {
  source: string;
  members: readonly MemberView[];
}

export function conversationMembers(
  state: WireState,
  id: string,
): Members | undefined {
  const listed = (
    state.targets.conversations?.sections.list as
      | ConversationSummary[]
      | undefined
  )?.find((conversation) => conversation.id === id);
  if (listed !== undefined)
    return { source: "conversations", members: listed.participants };
  const source = conversationTarget(id);
  const members = state.targets[source]?.sections.members as
    | MemberView[]
    | undefined;
  return members && { source, members };
}
