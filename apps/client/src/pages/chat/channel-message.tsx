import type {
  AttachmentView,
  ChannelMessageMark,
  MessageView,
} from "@eta/client-contracts";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { chatText, shownFiles } from "../../components/eta-editor";
import { avatar, border, space, weight } from "../../components/tokens";
import { SocialFace } from "./social-face";

/**
 * What a channel wrote: a row the host authored (`author` is "system"; its `kind` is "message" as
 * written today, "system" is read the same) whose `data.channel` only the host sets. Other rows the
 * host authors have no `data.channel`, which is what tells them apart.
 */
export function channelMarkOf(
  message: MessageView,
): ChannelMessageMark | undefined {
  if (message.author !== "system") return undefined;
  const mark = message.data.channel as Partial<ChannelMessageMark> | undefined;
  return typeof mark?.channelId === "string" &&
    typeof mark.platform === "string" &&
    typeof mark.senderId === "string" &&
    typeof mark.senderName === "string"
    ? (mark as ChannelMessageMark)
    : undefined;
}

/**
 * The host writes the text as a quoted header line (platform, channel, sender, a note that it is
 * external), an empty line, then the sender's words. The header is the host's, the body is not:
 * they are drawn apart. A text without that header gets a header from `data.channel`, which names a
 * sender once when the platform gave nothing but the id.
 */
function partsOf(text: string, mark: ChannelMessageMark) {
  const end = text.indexOf("\n\n");
  return text.startsWith("> ") && end !== -1
    ? { source: text.slice(2, end), body: text.slice(end + 2) }
    : {
        source:
          mark.senderName === mark.senderId
            ? `${mark.platform} · ${mark.senderId}`
            : `${mark.platform} · ${mark.senderName} (id ${mark.senderId})`,
        body: text,
      };
}

/**
 * A message from a chat platform, in the conversation it was written into: the source line above,
 * muted and strong, with the sender's picture before it (their platform's logo when there is none), and the sender's words below it as they were written, line breaks kept. Left
 * aligned behind a rule, so it does not read as a system notice.
 */
export function ChannelMessage(props: {
  item: MessageView;
  mark: ChannelMessageMark;
  phone: boolean;
}) {
  const c = colors();
  const parts = () => partsOf(props.item.text, props.mark);
  /** The pictures and files the sender sent with the text, kept in `data.attachments`. */
  const files = () =>
    Array.isArray(props.item.data.attachments)
      ? (props.item.data.attachments as AttachmentView[])
      : [];
  return (
    <View
      testID="channel-message"
      style={{
        alignSelf: "stretch",
        paddingVertical: space[8],
        paddingHorizontal: props.phone ? 0 : space[16],
      }}
    >
      <View
        selectable
        style={{
          gap: space[4],
          paddingLeft: space[12],
          borderLeftWidth: border.thick,
          borderLeftColor: c().border,
        }}
      >
        <View style={{ ...row, gap: space[8] }}>
          <SocialFace
            channelId={props.mark.channelId}
            platform={props.mark.platform}
            senderId={props.mark.senderId}
            size={avatar.sm}
          />
          <Label
            variant="caption"
            tone="muted"
            weight={weight.strong}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {parts().source}
          </Label>
        </View>
        <If when={parts().body !== ""}>
          <Label>{parts().body}</Label>
        </If>
        <If when={files().length > 0}>
          <chatText.View
            text={{ text: "", files: files() }}
            plugins={[shownFiles()]}
            label={parts().source}
          />
        </If>
      </View>
    </View>
  );
}
