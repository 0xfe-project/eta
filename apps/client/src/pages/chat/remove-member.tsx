import type { ConversationInfo, MemberView } from "@eta/client-contracts";
import { conversationsApi } from "../../api/domains/conversations";
import { queryErrorText } from "../../api/eta-query";
import { useSubmit } from "../../api/use-submit";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { ConfirmDialog } from "../../ui";

/** The confirmation a member row's "Remove member" opens. */
export function RemoveMember(props: {
  info: ConversationInfo;
  members: MemberView[];
  phone: boolean;
  agentId: string;
  onClose: () => void;
}) {
  const host = useHost();
  const submit = useSubmit(conversationsApi.mutations.remove, {
    errorPolicy: "inline",
  });
  const remove = () =>
    void submit.run(
      { conversationId: props.info.id, agentId: props.agentId },
      { onSuccess: () => props.onClose() },
    );
  return (
    <ConfirmDialog
      title={uiText("removeMember")}
      description={uiText("removeFrom", {
        memberName: host.agent(props.agentId)?.name ?? props.agentId,
        name: props.info.name,
      })}
      confirmLabel={uiText("removeMember")}
      tone="danger"
      phone={props.phone}
      busy={submit.pending()}
      disabled={props.members.length <= 1}
      error={queryErrorText(submit.error())}
      modalFocus
      onConfirm={remove}
      onClose={props.onClose}
    />
  );
}
