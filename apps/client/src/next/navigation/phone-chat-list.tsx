import type { ConversationSummary } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { useText } from "../../i18n";
import { clock, useHost } from "../../services/host";
import { memberFaceState } from "../../shared/avatar-state";
import { resolveAgentAvatarSeed } from "../../shared/etavatar";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import { avatar, control, radius, space, weight } from "../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextScroll,
  NextText,
  TonalCard,
  WinkfoldAvatarCollage,
} from "../ui";
import { NextResetConversationContextModal } from "./group-actions";

// design-value: iOS Messages-style conversation row height (64px) and unread pill height (20px)
const phoneConvRowHeight = 64;
const unreadPillHeight = 20;
const phoneCardRadius = 16;

export function NextPhoneChatList(props: {
  onOpenCaptain: () => void;
  onSelectConversation: (conversationId: string) => void;
  onCreateGroup: () => void;
  onSearch: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const text = useText();

  const resettingId = signal("");
  const captainWorking = () => host.captain()?.status === "working";
  const captainConv = () => host.captainConversation();
  const captainSubtitle = () => {
    const at = captainConv()?.lastMessageAt;
    return at ? `${text("nextLastReply")} ${clock(at)}` : text("idle");
  };

  const conversations = (): ConversationSummary[] =>
    host
      .conversations()
      .filter((conv) => conv.kind !== "captain" && !conv.archived)
      .slice()
      .sort(
        (a, b) =>
          (b.lastMessageAt ?? b.createdAt ?? 0) -
          (a.lastMessageAt ?? a.createdAt ?? 0),
      );

  return (
    <View
      testID="next-phone-chat-list"
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      <View
        style={{
          ...row,
          height: control.touch + space[4],
          paddingHorizontal: space[16],
          justifyContent: "space-between",
          alignItems: "center",
          flexShrink: 0,
        }}
      >
        <NextText variant="title" weight={weight.bold} tracking="tight">
          {text("chat")}
        </NextText>
        <View style={{ ...row, gap: space[4] }}>
          <View
            testID="next-phone-chat-search-btn"
            role="button"
            accessibilityLabel={text("searchConversations")}
            onPress={props.onSearch}
            hoverStyle={
              canHover ? { backgroundColor: c().selected } : undefined
            }
            activeStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.touch,
              height: control.touch,
              borderRadius: radius.lg,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="search" />
          </View>
          <View
            testID="next-phone-chat-new-btn"
            role="button"
            accessibilityLabel={text("newGroup")}
            onPress={props.onCreateGroup}
            hoverStyle={
              canHover ? { backgroundColor: c().selected } : undefined
            }
            activeStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.touch,
              height: control.touch,
              borderRadius: radius.lg,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="plus" />
          </View>
        </View>
      </View>

      <NextScroll style={grow} scrollbar={false}>
        <View
          style={{
            paddingHorizontal: space[12],
            paddingTop: space[4],
            paddingBottom: space[24],
            gap: space[8],
          }}
        >
          {/* Pinned Captain Card */}
          <TonalCard
            testID="next-phone-captain-card"
            onPress={props.onOpenCaptain}
            onLongPress={() => {
              if (host.can("conversations.resetContext"))
                resettingId.set(captainConv()?.id ?? "");
            }}
            accessibilityLabel={text("captain")}
            style={{
              ...row,
              gap: space[12],
              paddingVertical: space[12],
              paddingHorizontal: space[12],
              borderRadius: phoneCardRadius,
              borderCurve: "continuous",
            }}
          >
            <CaptainBloomAvatar
              testID="next-phone-captain-avatar"
              size={avatar.xl}
            />
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <View style={{ ...row, gap: space[8] }}>
                <NextText
                  testID="next-phone-captain-title"
                  variant="body"
                  weight={weight.strong}
                  lines={1}
                >
                  {text("captain")}
                </NextText>
                <NextText
                  variant="caption"
                  tone={captainWorking() ? "blue" : "muted"}
                  weight={captainWorking() ? weight.medium : weight.regular}
                >
                  {text(captainWorking() ? "working" : "idle")}
                </NextText>
              </View>
              <NextText variant="small" tone="muted" lines={1}>
                {captainSubtitle()}
              </NextText>
            </View>
            <KubaiIcon name="right" sm tone="muted" />
          </TonalCard>

          {/* Conversations List */}
          <View style={{ gap: space[2] }}>
            <Each of={conversations()} key={(conv) => conv.id}>
              {(conv) => {
                const unread = () => conv().unread ?? 0;
                const preview = () =>
                  conv().preview.trim() || text("nextNoMessagesYet");
                const time = () =>
                  conv().lastMessageAt ? clock(conv().lastMessageAt!) : "";
                const faces = () =>
                  conv()
                    .participants.slice(0, 4)
                    .map((p) => ({
                      seed: resolveAgentAvatarSeed(host, p.agentId),
                      state: memberFaceState(p.status),
                    }));
                return (
                  <View
                    testID={`next-phone-conv-${conv().id}`}
                    role="button"
                    accessibilityLabel={conv().name}
                    onPress={() => props.onSelectConversation(conv().id)}
                    hoverStyle={
                      canHover ? { backgroundColor: el().cardHover } : undefined
                    }
                    activeStyle={{ backgroundColor: el().cardHover }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      ...el().cardGhostStyle,
                      minHeight: phoneConvRowHeight,
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: phoneCardRadius,
                      borderCurve: "continuous",
                      gap: space[12],
                      cursor: "pointer",
                    }}
                  >
                    <WinkfoldAvatarCollage
                      testID={`next-phone-conv-avatars-${conv().id}`}
                      avatarTestIDPrefix={`next-phone-conv-avatar-${conv().id}`}
                      faces={faces()}
                      size={avatar.xl}
                    />

                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <NextText
                          testID={`next-phone-conv-title-${conv().id}`}
                          variant="body"
                          weight={weight.strong}
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {conv().name}
                        </NextText>
                        <If when={time()}>
                          <NextText variant="caption" tone="faint" tabular>
                            {time()}
                          </NextText>
                        </If>
                      </View>
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          gap: space[8],
                        }}
                      >
                        <NextText
                          testID={`next-phone-conv-preview-${conv().id}`}
                          variant="small"
                          tone="muted"
                          lines={1}
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {preview()}
                        </NextText>
                        <If when={unread() > 0}>
                          <View
                            style={{
                              minWidth: unreadPillHeight,
                              height: unreadPillHeight,
                              paddingHorizontal: space[4],
                              borderRadius: radius.pill,
                              backgroundColor: c().blue,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="buttonInk"
                              weight={weight.strong}
                              tabular
                            >
                              {unread() > 99 ? "99+" : String(unread())}
                            </NextText>
                          </View>
                        </If>
                      </View>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </NextScroll>
      <If when={host.conversation(resettingId())}>
        {(conversation) => (
          <NextResetConversationContextModal
            conversation={conversation()}
            onClose={() => resettingId.set("")}
          />
        )}
      </If>
    </View>
  );
}
