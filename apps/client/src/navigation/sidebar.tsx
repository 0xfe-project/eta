import type { ViewRef } from "nsh";
import type { Layout } from "../components";
import type { HostAddress } from "../services/host";
import type { ChatListProps } from "./chat-list";
import type { Destination, Navigation } from "./routes";
import { View } from "nsh";
import { titleBar } from "nsh/desktop";
import { paneWidth } from "../app/pane-width";
import {
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  PaneHandle,
  row,
  sizes,
} from "../components";
import { pickerTarget } from "../components/element-picker";
import {
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../components/tokens";
import { desktopWindow, navigationFill } from "../desktop/material";
import { WindowBar } from "../desktop/window";
import { useText } from "../i18n";
import { useHost } from "../services/host";
import { CaptainCard, RailCaptain } from "./captain";
import { ChatList } from "./chat-list";
import { HostSwitcher } from "./host-switcher";
import { RailButton } from "./rail-controls";
import { sections } from "./routes";

/** A destination: a row in the wide sidebar, a cell in the tablet rail, a tab on a phone (the
 * tab bar's height inside its top border). */
const itemHeight = {
  wide: 28,
  /** A section edge to edge in the sidebar, as tall as its header. */
  flush: space[40],
  rail: 48,
  phone: sizes.phoneNav - border.hair,
} as const;
/** Five tabs across a phone. */
const phoneItemWidth = "20%";
/** An unread count over a rail or tab icon. */
const badgeHeight = 16;
const footerHeight = 36;
/** Negative right margin to align a centered icon-only button's glyph with `space[16]`. */
const collapseButtonRightInset = -(control.md - icon.md) / 2;

export function NavItem(props: {
  item: Destination;
  selected: boolean;
  layout: Layout;
  count?: number;
  /** Edge to edge with a divider on that side: the sidebar's sections
   * (under them, like the rows below) and Settings (over it, at the foot). */
  flush?: "top" | "bottom";
  /** One step down: the section rows under the wordmark, not Settings. */
  compact?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const text = useText();
  const picker = pickerTarget(
    "NavItem",
    "apps/client/src/navigation/sidebar.tsx",
  );
  const wide = () => props.layout === "desktop";
  const phone = () => props.layout === "phone";
  return (
    <View
      {...picker}
      role="button"
      accessibilityLabel={text(props.item[1])}
      accessibilityState={{ selected: props.selected }}
      activeStyle={{ opacity: opacity.hover }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...(wide() ? row : { alignItems: "center", justifyContent: "center" }),
        height: wide()
          ? props.compact
            ? space[32]
            : props.flush
              ? itemHeight.flush
              : itemHeight.wide
          : phone()
            ? itemHeight.phone
            : itemHeight.rail,
        width: phone() ? phoneItemWidth : "100%",
        flexShrink: 0,
        paddingHorizontal: wide()
          ? props.flush
            ? space[16]
            : props.compact
              ? space[12]
              : space[8]
          : 0,
        ...(props.flush === "bottom"
          ? { borderBottomWidth: 1, borderColor: c().border }
          : props.flush === "top"
            ? { borderTopWidth: 1, borderColor: c().border }
            : {}),
        gap: wide() ? (props.compact ? space[4] : space[8]) : space[4],
        backgroundColor:
          props.selected && !phone() ? c().selected : "transparent",
        cursor: "pointer",
      }}
    >
      <ChromeText>
        <Icon
          name={props.item[2]}
          size={
            wide()
              ? props.compact
                ? icon.sm
                : icon.md
              : phone()
                ? icon.lg
                : icon.md
          }
          tone={props.selected || wide() ? "ink" : "muted"}
          testID={wide() ? `sidebar-nav-icon-${props.item[0]}` : undefined}
        />
        <Label
          variant={wide() ? (props.compact ? "small" : "body") : "caption"}
          tone={wide() || props.selected ? "ink" : "muted"}
          weight={phone() && props.selected ? weight.strong : weight.regular}
          lines={1}
          style={wide() ? { flex: 1, minWidth: 0 } : undefined}
        >
          {text(props.item[1])}
        </Label>
        <If when={(props.count ?? 0) > 0}>
          <Label
            variant={wide() ? "small" : "caption"}
            tone={wide() ? "ink" : "buttonInk"}
            lines={1}
            style={
              wide()
                ? { flexShrink: 0 }
                : {
                    position: "absolute",
                    height: badgeHeight,
                    minWidth: badgeHeight,
                    paddingHorizontal: space[4],
                    textAlign: "center",
                    top: phone() ? 8 : 4,
                    left: phone() ? "56%" : "62%",
                    backgroundColor: phone() ? c().blue : c().button,
                  }
            }
          >
            {(props.count ?? 0) > 99 ? "99+" : props.count}
          </Label>
        </If>
      </ChromeText>
    </View>
  );
}

export function DesktopSidebar(
  props: Navigation &
    Omit<ChatListProps, "layout"> & {
      collapsed: boolean;
      onToggle: () => void;
      onSwitchHost?: (address: HostAddress) => void;
      onAddHost: () => void;
      onManageHosts: () => void;
    },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const check = () =>
    host.tasks().filter((task) => task.status === "in_review").length;
  // A section's badge: the tasks waiting for review, and the questions waiting for an answer —
  // the count the phone's Pending tab already carries, so a question asked while the user is
  // elsewhere in the app is visible from wherever they are (#1315).
  const waiting = (page: Destination[0]) =>
    page === "pending" ? host.pending().length : page === "tasks" ? check() : 0;
  let focusToggle = false;
  function toggleSidebar() {
    focusToggle = true;
    props.onToggle();
  }
  function attachToggle(node: ViewRef | null) {
    if (!node || !focusToggle) return;
    focusToggle = false;
    node.focus();
  }
  const embedded = () => desktopWindow && !host.disconnected();
  const railWidth = () =>
    embedded()
      ? Math.max(sizes.rail, titleBar().left + border.hair)
      : sizes.rail;
  const actions = () => (
    <View style={{ ...row, flex: 1, justifyContent: "space-between" }}>
      <HostSwitcher
        onSwitchHost={props.onSwitchHost}
        onAddHost={props.onAddHost}
        onManageHosts={props.onManageHosts}
      />
      <View style={row}>
        <If when={desktopWindow && props.onSearch}>
          <RailButton
            label={text("searchConversations")}
            icon="search"
            size={control.md}
            iconSize={icon.md}
            onPress={() => props.onSearch?.()}
          />
        </If>
        <RailButton
          label={text("collapseSidebar")}
          icon="sidebar"
          size={control.md}
          iconSize={icon.md}
          iconTestID="sidebar-collapse-icon"
          expanded
          style={{ marginRight: collapseButtonRightInset }}
          attach={attachToggle}
          onPress={toggleSidebar}
        />
      </View>
    </View>
  );
  return (
    <ChromeText>
      <View
        testID="desktop-sidebar"
        style={{
          width: props.collapsed ? railWidth() : paneWidth("sidebar"),
          height: "100%",
          flexShrink: 0,
          borderRightWidth: 1,
          borderColor: c().border,
          backgroundColor: navigationFill(c().surface),
        }}
      >
        <If when={embedded() && props.collapsed}>
          <WindowBar embedded rail height={sizes.header} />
        </If>
        <View
          style={{
            height: sizes.header,
            borderBottomWidth: border.hair,
            borderColor: c().border,
            flexShrink: 0,
          }}
        >
          <If
            when={embedded() && !props.collapsed}
            else={
              <View
                style={{
                  ...row,
                  flex: 1,
                  justifyContent: "center",
                  paddingHorizontal: props.collapsed ? space[4] : space[16],
                }}
              >
                <If when={props.collapsed} else={actions()}>
                  <RailButton
                    label={text("expandSidebar")}
                    icon="sidebar"
                    size={control.md}
                    iconSize={icon.md}
                    expanded={false}
                    attach={attachToggle}
                    onPress={toggleSidebar}
                  />
                </If>
              </View>
            }
          >
            <WindowBar embedded height={sizes.header - border.hair}>
              <View style={{ ...row, flex: 1, paddingRight: space[8] }}>
                {actions()}
              </View>
            </WindowBar>
          </If>
        </View>
        <If
          when={props.collapsed}
          else={
            <CaptainCard
              selected={props.page === "captain"}
              onPress={() => props.onNavigate("captain")}
            />
          }
        >
          <RailCaptain
            selected={props.page === "captain"}
            onPress={() => props.onNavigate("captain")}
          />
        </If>
        <View
          web={{ element: "nav" }}
          style={{
            flexShrink: 0,
            ...(props.collapsed
              ? {
                  alignItems: "center",
                  paddingVertical: space[8],
                  borderBottomWidth: 1,
                  borderColor: c().border,
                }
              : {}),
          }}
        >
          <Each of={sections}>
            {(item) => (
              <If
                when={props.collapsed}
                else={
                  <NavItem
                    item={item()}
                    layout="desktop"
                    flush="bottom"
                    compact
                    selected={props.page === item()[0]}
                    count={waiting(item()[0])}
                    onPress={() => props.onNavigate(item()[0])}
                  />
                }
              >
                <RailButton
                  label={text(item()[1])}
                  icon={item()[2]}
                  selected={props.page === item()[0]}
                  count={waiting(item()[0])}
                  onPress={() => props.onNavigate(item()[0])}
                />
              </If>
            )}
          </Each>
        </View>
        <ChatList
          layout="desktop"
          collapsed={props.collapsed}
          selected={props.selected}
          onConversation={props.onConversation}
          onCreate={props.onCreate}
          onArchived={props.onArchived}
        />
        <If
          when={props.collapsed}
          else={
            <NavItem
              item={["settings", "settings", "settings"]}
              layout="desktop"
              flush="top"
              selected={props.page === "settings"}
              onPress={() => props.onNavigate("settings")}
            />
          }
        >
          <View
            style={{
              height: footerHeight,
              justifyContent: "center",
              alignItems: "center",
              flexShrink: 0,
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <RailButton
              label={text("settings")}
              icon="settings"
              selected={props.page === "settings"}
              onPress={() => props.onNavigate("settings")}
            />
          </View>
        </If>
        <If when={!props.collapsed}>
          <PaneHandle pane="sidebar" />
        </If>
      </View>
    </ChromeText>
  );
}
