import type { MemberView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import { shortenHomePath } from "../../../shared/path-format";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  avatar,
  border,
  control,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  nextHintTooltip,
  NextPopover,
  NextText,
  WinkfoldAvatar,
  WinkfoldAvatarStack,
} from "../../ui";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;
// design-value: concept v73 .recip-chip avatar is 16px
const recipientAvatarSize = 16;
const stewardMenuWidth = 220;

/**
 * The header's steward picker: the current steward's face and name, opening a menu of the
 * members (and "no steward"). Choosing one moves the steward optimistically — the header
 * shows the choice at once, and a failed call comes back with a retry.
 */
function NextStewardMenu(props: {
  conversationId: string;
  members: MemberView[];
  current?: string | null;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const open = signal(false);
  const pending = signal<string | null | undefined>(undefined);
  let turn = 0;
  const activeSteward = () =>
    pending() !== undefined ? pending() : (props.current ?? null);

  function choose(agentId: string | null) {
    if (agentId === activeSteward()) {
      open.set(false);
      return;
    }
    const currentTurn = ++turn;
    pending.set(agentId);
    open.set(false);
    void host
      .optimistic(props.conversationId, { stewardId: agentId }, () =>
        host.call("conversations", "setSteward", {
          conversationId: props.conversationId,
          agentId,
        }),
      )
      .then(() => {
        if (turn !== currentTurn) return;
        setTimeout(() => {
          if (turn === currentTurn) pending.set(undefined);
        }, 1500);
      })
      .catch((problem: unknown) => {
        if (turn !== currentTurn) return;
        pending.set(undefined);
        showToast({
          title: uiText("saveFailed"),
          body: problem instanceof Error ? problem.message : String(problem),
          tone: "red",
          action: {
            label: uiText("retry"),
            onPress: () => choose(agentId),
          },
        });
      });
  }

  const stewardName = () =>
    activeSteward()
      ? (host.agent(activeSteward())?.name ?? uiText("steward2"))
      : uiText("steward2");

  return (
    <NextPopover
      open={open()}
      onOpenChange={open.set}
      align="start"
      popupStyle={{
        width: stewardMenuWidth,
        borderRadius: radius.lg,
        padding: space[4],
        gap: space[2],
      }}
      trigger={
        <View
          testID="next-header-steward-btn"
          role="button"
          accessibilityLabel={uiText("steward2")}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            height: control.sm,
            gap: space[4],
            paddingVertical: space[2],
            paddingLeft: space[4],
            paddingRight: space[8],
            borderRadius: radius.md,
            ...el().surfaceStyle,
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <If when={activeSteward()}>
            <WinkfoldAvatar
              id={activeSteward()!}
              size={recipientAvatarSize}
              shape="circle"
            />
          </If>
          <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
            {stewardName()}
          </NextText>
          <KubaiIcon name="down" sm />
        </View>
      }
    >
      <View testID="next-header-steward-popover" style={{ gap: space[2] }}>
        <Each of={props.members} key={(member) => member.agentId}>
          {(member) => {
            const active = () => member().agentId === activeSteward();
            return (
              <View
                role="menuitemradio"
                accessibilityLabel={
                  host.agent(member().agentId)?.name ?? member().agentId
                }
                accessibilityState={{ checked: active() }}
                onPress={() => choose(member().agentId)}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  gap: space[8],
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <WinkfoldAvatar
                  id={member().agentId}
                  size={recipientAvatarSize}
                  shape="circle"
                />
                <NextText
                  variant="caption"
                  tone="ink"
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {host.agent(member().agentId)?.name ?? member().agentId}
                </NextText>
                <If when={active()}>
                  <KubaiIcon name="check" sm />
                </If>
              </View>
            );
          }}
        </Each>
        <View style={{ height: space[1], backgroundColor: c().border }} />
        <View
          role="menuitemradio"
          accessibilityLabel={uiText("noSteward")}
          accessibilityState={{ checked: !activeSteward() }}
          onPress={() => choose(null)}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            gap: space[8],
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            cursor: "pointer",
          }}
        >
          <NextText
            variant="caption"
            tone="muted"
            style={{ flex: 1, minWidth: 0 }}
          >
            {uiText("noSteward")}
          </NextText>
          <If when={!activeSteward()}>
            <KubaiIcon name="check" sm />
          </If>
        </View>
      </View>
    </NextPopover>
  );
}

/**
 * Single clean desktop chat header: chat title + optional shortened project path chip
 * (hidden in Captain conversations; machine chip removed across all conversations),
 * the steward menu and the member avatar row of a group, plus an optional right-sidebar
 * collapse/expand toggle button.
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  isCaptain?: boolean;
  memberIds?: readonly string[];
  phone?: boolean;
  onBack?: () => void;
  conversationId?: string;
  members?: MemberView[];
  stewardId?: string | null;
  isGroup?: boolean;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const toggleHovered = signal(false);

  const displayPath = () => {
    if (props.phone || props.isCaptain || !props.projectPath) return undefined;
    const shortened = shortenHomePath(props.projectPath.trim());
    return shortened || undefined;
  };
  const headerMemberIds = () => (props.memberIds ?? []).slice(0, 3);

  const showSteward = () =>
    Boolean(props.conversationId) &&
    Boolean(props.isGroup) &&
    (props.members?.length ?? 0) > 0;
  const showAvatars = () => (props.members?.length ?? 0) > 1;

  const toggleLabel = () =>
    uiText(props.rightSidebarOpen ? "hidePanel" : "showPanel");

  return (
    <View
      testID="next-chat-header"
      style={{
        ...row,
        justifyContent: "space-between",
        height: props.phone ? control.touch : headerHeight,
        paddingHorizontal: props.phone ? space[8] : space[20],
        gap: space[8],
        flexShrink: 0,
        backgroundColor: c().canvas,
      }}
    >
      <View style={{ ...row, gap: space[4], minWidth: 0, flex: 1 }}>
        <If when={props.onBack}>
          <View
            testID="next-chat-back-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("back")}
            onPress={() => props.onBack?.()}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.touch,
              height: control.touch,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="back" sm />
          </View>
        </If>
        <If when={props.phone}>
          <View
            testID="next-chat-header-avatars"
            style={{ ...row, flexShrink: 0, marginRight: space[4] }}
          >
            <If
              when={props.isCaptain}
              else={
                <If when={headerMemberIds().length > 0}>
                  <If
                    when={headerMemberIds().length > 1}
                    else={
                      <WinkfoldAvatar
                        id={headerMemberIds()[0]!}
                        size={avatar.md}
                      />
                    }
                  >
                    <Each of={headerMemberIds()} key={(id) => id}>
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
              }
            >
              <CaptainBloomAvatar size={avatar.md} />
            </If>
          </View>
        </If>
        <NextText
          variant="body"
          weight={weight.bold}
          tracking="tight"
          lines={1}
          style={{ flexShrink: 1, minWidth: 0 }}
        >
          {props.title}
        </NextText>

        <If when={displayPath()}>
          {(path) => (
            <View
              testID="next-chat-header-path"
              style={{
                ...row,
                gap: space[4],
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                ...el().surfaceStyle,
                maxWidth: pathChipMaxWidth,
                flexShrink: 1,
              }}
            >
              <KubaiIcon name="folder" sm />
              <NextText variant="caption" tone="mutedInk" mono lines={1}>
                {path()}
              </NextText>
            </View>
          )}
        </If>

        <If when={showSteward()}>
          <NextStewardMenu
            conversationId={props.conversationId!}
            members={props.members!}
            current={props.stewardId}
          />
        </If>

        <If when={showAvatars()}>
          <View
            testID="next-chat-header-avatars"
            style={{ ...row, flexShrink: 0, overflow: "hidden" }}
          >
            <WinkfoldAvatarStack
              seeds={(props.members ?? []).map((member) =>
                resolveAgentAvatarSeed(host, member.agentId),
              )}
              max={(props.members ?? []).length}
            />
          </View>
        </If>
      </View>

      <If when={props.onToggleRightSidebar}>
        <View
          testID="next-chat-rail-toggle"
          role="button"
          accessibilityLabel={toggleLabel()}
          accessibilityState={{ expanded: Boolean(props.rightSidebarOpen) }}
          tooltip={nextHintTooltip(toggleLabel(), {
            placement: "bottom",
            align: "end",
          })}
          onPress={() => props.onToggleRightSidebar?.()}
          onMouseEnter={() => toggleHovered.set(true)}
          onMouseLeave={() => toggleHovered.set(false)}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            width: props.phone ? control.touch : control.md,
            height: props.phone ? control.touch : control.md,
            borderRadius: radius.md,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            ...el().cardGhostStyle,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="panel" sm hovered={toggleHovered()} />
        </View>
      </If>
    </View>
  );
}
