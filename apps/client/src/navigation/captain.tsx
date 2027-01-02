import type { Point } from "nsh";
import { signal, View } from "nsh";
import { colors, focusRing, Label, row } from "../components";
import { AgentFace } from "../components/agent-face";
import { touchScreen } from "../components/menu";
import { Screen } from "../components/theme";
import { control, opacity, space } from "../components/tokens";
import { uiText, useText } from "../i18n";
import { messageTime } from "../pages/chat/message-time";
import { useHost } from "../services/host";
import { resolveCaptainAvatarSeed } from "../shared/etavatar";
import { CaptainContextRing } from "./captain-context-ring";
import { ConversationMenu, ResetConversationContext } from "./group-actions";

/** A group row's height (chat-list-rows `groupRowHeight.regular`). */
const cardHeight = 52;
/** Captain atop the tablet rail: its face and its name. */
const railCaptainHeight = 80;

export function CaptainFace(props: { size: number }) {
  const host = useHost();
  return <AgentFace seed={resolveCaptainAvatarSeed(host)} size={props.size} />;
}

/** Anchor the menu in the existing hit target, including the narrow rail. */
export function useCaptainMenu() {
  const host = useHost();
  const layout = Screen();
  const at = signal<Point | undefined>(undefined);
  const resetting = signal("");
  const open = (event: { position: Point }) => {
    if (host.captainConversation()) at.set(event.position);
  };
  return {
    events: {
      onContextMenu: open,
      onLongPress: touchScreen ? open : undefined,
    },
    overlay: () => (
      <>
        <If when={at()}>
          {(point) => (
            <If when={host.captainConversation()}>
              {(conversation) => (
                <ConversationMenu
                  conversation={conversation()}
                  at={point()}
                  onClose={() => at.set(undefined)}
                  onResetContext={() => {
                    resetting.set(conversation().id);
                    at.set(undefined);
                  }}
                />
              )}
            </If>
          )}
        </If>
        <If when={host.conversation(resetting())}>
          {(conversation) => (
            <ResetConversationContext
              conversation={conversation()}
              phone={layout() === "phone"}
              onClose={() => resetting.set("")}
            />
          )}
        </If>
      </>
    ),
  };
}

export function CaptainCard(props: {
  selected?: boolean;
  onPress: () => void;
}) {
  const text = useText();
  const host = useHost();
  const c = colors();
  const menu = useCaptainMenu();
  const lastReply = () => host.captainConversation()?.lastMessageAt;
  // Flush under the header, one block with a divider: the same row as a group's below it.
  return (
    <View
      {...menu.events}
      role="button"
      accessibilityLabel={text("captain")}
      accessibilityState={{ selected: props.selected }}
      activeStyle={{ opacity: opacity.hover }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        minHeight: cardHeight,
        flexShrink: 0,
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        gap: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
        backgroundColor: props.selected ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      <CaptainFace size={control.md} />
      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
        <View style={{ ...row, gap: space[4] }}>
          <Label
            testID="legacy-captain-title"
            variant="subtitle"
            lines={1}
            style={{ flex: 1 }}
          >
            {text("captain")}
          </Label>
          <Label variant="caption" tone="muted">
            {text(host.captain()?.status === "working" ? "working" : "idle")}
          </Label>
        </View>
        <Label variant="caption" tone="muted" lines={1}>
          {lastReply()
            ? uiText("captainLastReply", {
                time: messageTime(lastReply()!, false),
              })
            : text("captainNoConversation")}
        </Label>
      </View>
      {menu.overlay()}
    </View>
  );
}

export function RailCaptain(props: { selected: boolean; onPress: () => void }) {
  const c = colors();
  const menu = useCaptainMenu();
  const text = useText();
  return (
    <View
      style={{
        height: railCaptainHeight,
        flexShrink: 0,
        alignItems: "center",
        paddingTop: space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View
        {...menu.events}
        role="button"
        accessibilityLabel={text("captain")}
        accessibilityState={{ selected: props.selected }}
        activeStyle={{ opacity: opacity.hover }}
        onPress={props.onPress}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          width: space[48],
          height: space[64],
          alignItems: "center",
          gap: space[2],
          backgroundColor: props.selected ? c().selected : "transparent",
          cursor: "pointer",
        }}
      >
        <CaptainContextRing>
          {/* design-value: sized to sit inside its 44px context ring */}
          <CaptainFace size={36} />
        </CaptainContextRing>
        <Label variant="caption">{text("captain")}</Label>
        {menu.overlay()}
      </View>
    </View>
  );
}
