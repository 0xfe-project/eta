import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { shortenHomePath } from "../../../shared/path-format";
import { canHover } from "../../../shared/pointer";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  nextHintTooltip,
  NextText,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;

/**
 * Single clean desktop chat header: chat title + optional shortened project path chip
 * (hidden in Captain conversations; machine chip removed across all conversations),
 * plus an optional right-sidebar collapse/expand toggle button.
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  isCaptain?: boolean;
  memberIds?: readonly string[];
  phone?: boolean;
  onBack?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const toggleHovered = signal(false);

  const displayPath = () => {
    if (props.phone || props.isCaptain || !props.projectPath) return undefined;
    const shortened = shortenHomePath(props.projectPath.trim());
    return shortened || undefined;
  };
  const headerMemberIds = () => (props.memberIds ?? []).slice(0, 3);

  const toggleLabel = () =>
    uiText(props.rightSidebarOpen ? "hidePanel" : "showPanel");

  return (
    <View
      testID="next-chat-header"
      desktop={{ windowDrag: true }}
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
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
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
                minWidth: 0,
                flexShrink: 1,
                overflow: "hidden",
              }}
            >
              <KubaiIcon name="folder" sm />
              <NextText
                variant="caption"
                tone="mutedInk"
                mono
                lines={1}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {path()}
              </NextText>
            </View>
          )}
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
          onMouseEnter={() => toggleHovered.set(canHover)}
          onMouseLeave={() => toggleHovered.set(false)}
          hoverStyle={
            canHover ? { backgroundColor: el().cardHover } : undefined
          }
          activeStyle={{ opacity: opacity.hover }}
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
