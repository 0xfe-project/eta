import type { MessageView } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { space } from "../../components/tokens";
import { useHost } from "../../services/host";
import { systemNoticeText } from "../../shared/chat-timeline";

/** How wide a notice's text runs between its rules. */
const noticeWidth = 560;

/**
 * A system row: something that happened to the conversation, not something said in it. One
 * centred line between two hairlines, in the reader's language; no face, no bubble, no time.
 * Agents are named by what they are called now, so a renamed agent's rows follow the rename.
 */
export function SystemNotice(props: { item: MessageView; phone: boolean }) {
  const host = useHost();
  const c = colors();
  const text = () => systemNoticeText(props.item, (id) => host.agent(id)?.name);
  const rule = () => (
    <View
      style={{
        flex: 1,
        minWidth: space[16],
        height: 1,
        backgroundColor: c().border,
      }}
    />
  );
  return (
    <View
      testID="system-notice"
      style={{
        ...row,
        alignSelf: "stretch",
        gap: space[12],
        paddingVertical: space[8],
        paddingHorizontal: props.phone ? 0 : space[16],
      }}
    >
      {rule()}
      <View selectable style={{ flexShrink: 1, maxWidth: noticeWidth }}>
        <Label variant="caption" tone="muted" style={{ textAlign: "center" }}>
          {text()}
        </Label>
      </View>
      {rule()}
    </View>
  );
}
