import type { ConversationSummary } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { useText } from "../../i18n";
import { clock, useHost } from "../../services/host";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import {
  avatar,
  border,
  control,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextChromeText,
  NextScroll,
  NextText,
  TonalCard,
  WinkfoldAvatar,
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
        <NextChromeText>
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
              <CaptainBloomAvatar size={avatar.lg} />
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <View style={{ ...row, gap: space[8] }}>
                  <NextText variant="body" weight={weight.strong} lines={1}>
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
                  const memberIds = () =>
                    conv()
                      .participants.map((p) => p.agentId)
                      .slice(0, 3);
                  return (
                    <View
                      testID={`next-phone-conv-${conv().id}`}
                      role="button"
                      accessibilityLabel={conv().name}
                      onPress={() => props.onSelectConversation(conv().id)}
                      hoverStyle={
                        canHover
                          ? { backgroundColor: el().cardHover }
                          : undefined
                      }
                      activeStyle={{ backgroundColor: el().cardHover }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        minHeight: phoneConvRowHeight,
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: phoneCardRadius,
                        borderCurve: "continuous",
                        gap: space[12],
                        cursor: "pointer",
                      }}
                    >
                      <View
                        testID={`next-phone-conv-avatars-${conv().id}`}
                        style={{
                          ...row,
                          flexShrink: 0,
                        }}
                      >
                        <If
                          when={memberIds().length > 0}
                          else={
                            <View
                              style={{
                                width: avatar.lg,
                                height: avatar.lg,
                                borderRadius: radius.pill,
                                backgroundColor: c().selected,
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              <KubaiIcon name="chat" sm tone="muted" />
                            </View>
                          }
                        >
                          <If
                            when={memberIds().length > 1}
                            else={
                              <WinkfoldAvatar
                                id={memberIds()[0]!}
                                size={avatar.lg}
                              />
                            }
                          >
                            <Each of={memberIds()} key={(id) => id}>
                              {(id, idx) => (
                                <View
                                  style={{
                                    marginLeft: idx() > 0 ? -space[8] : 0,
                                    borderWidth: border.thick,
                                    borderColor: c().canvas,
                                    borderRadius: radius.pill,
                                    backgroundColor: c().canvas,
                                  }}
                                >
                                  <WinkfoldAvatar id={id()} size={avatar.md} />
                                </View>
                              )}
                            </Each>
                          </If>
                        </If>
                      </View>

                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                          }}
                        >
                          <NextText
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
        </NextChromeText>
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
