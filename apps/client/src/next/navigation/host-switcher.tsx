import type { SavedHost } from "../../app/saved-hosts";
import type { HostAddress } from "../../services/host";
import { signal, View } from "nsh";
import {
  hostDisplayName,
  normalizeHostOrigin,
  toHostAddress,
  useSavedHosts,
} from "../../app/saved-hosts";
import { floatingMaterial } from "../../desktop/material";
import { localizedText, uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { control, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon, NextChromeText, NextPopover, NextText } from "../ui";

// design-value: popover width matching sidebar width minus edge padding
const menuWidth = 272;
// design-value: connection status dot diameter
const statusDotSize = 7;

/**
 * Next UI host switcher trigger (`ETA ⌄`) and floating popover menu:
 * lists saved hosts with live connection status, switches hosts, and links to
 * Add host / Manage hosts (Settings › Hosts).
 */
export function NextHostSwitcher(props: {
  onSwitchHost?: (address: HostAddress) => void;
  onAddHost: () => void;
  onManageHosts: () => void;
}) {
  const c = colors();
  const host = useHost();
  const savedHosts = useSavedHosts();
  const open = signal(false);
  const el = () => nextElevation(c());

  const activeOrigin = () => {
    const origin = host.address()?.origin;
    return origin ? (normalizeHostOrigin(origin) ?? origin) : undefined;
  };
  const connected = () =>
    host.state().status === "open" && !host.disconnected();
  const currentName = () => savedHosts.displayName(host.address()?.origin);

  const hostEntries = (): SavedHost[] => {
    const saved = savedHosts.hosts();
    if (saved.length > 0) return saved;
    const current = host.address();
    if (!current) return [];
    const origin = normalizeHostOrigin(current.origin) ?? current.origin;
    return [
      {
        origin,
        ...(current.token ? { token: current.token } : {}),
        ...(current.local ? { local: true } : {}),
        lastConnectedAt: 0,
      },
    ];
  };

  function choose(item: SavedHost) {
    open.set(false);
    if (item.origin === activeOrigin()) return;
    props.onSwitchHost?.(toHostAddress(item));
  }

  return (
    <NextPopover
      open={open()}
      onOpenChange={open.set}
      popupStyle={{
        width: menuWidth,
        ...floatingMaterial(el().popover, c().ink),
        borderRadius: radius.lg,
        padding: space[4],
        gap: space[2],
      }}
      trigger={
        <View
          testID="next-host-btn"
          role="button"
          accessibilityLabel={uiText("switchHostCurrent", {
            name: currentName() || "ETA",
          })}
          accessibilityState={{ expanded: open() }}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: open() ? c().selected : "transparent",
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <NextText variant="body" mono weight={weight.bold} tracking="caps">
              ETA
            </NextText>
            <KubaiIcon
              name="down"
              sm
              tone="muted"
              rotateDeg={open() ? 180 : 0}
            />
          </NextChromeText>
        </View>
      }
    >
      <NextChromeText>
        <View
          testID="next-host-switcher-menu"
          role="menu"
          accessibilityLabel={uiText("savedHosts")}
          style={{ gap: space[2] }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              paddingVertical: space[4],
              paddingHorizontal: space[8],
            }}
          >
            <NextText
              variant="caption"
              tone="faint"
              mono
              weight={weight.strong}
              tracking="caps"
              style={{ textTransform: "uppercase" }}
            >
              {uiText("savedHosts")}
            </NextText>
            <View style={{ ...row, gap: space[4] }}>
              <View
                style={{
                  width: statusDotSize,
                  height: statusDotSize,
                  borderRadius: radius.pill,
                  backgroundColor: connected() ? c().green : c().warning,
                }}
              />
              <NextText
                variant="caption"
                tone={connected() ? "green" : "warning"}
                mono
              >
                {connected()
                  ? localizedText("Connected", "已连接")
                  : localizedText("Reconnecting", "正在重连")}
              </NextText>
            </View>
          </View>

          <Each of={hostEntries()} key={(item) => item.origin}>
            {(item) => {
              const current = () => item().origin === activeOrigin();
              return (
                <View
                  testID={`next-host-item-${item().origin}`}
                  role="menuitemradio"
                  accessibilityLabel={hostDisplayName(item())}
                  accessibilityState={{ checked: current() }}
                  onPress={() => choose(item())}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: current()
                      ? el().cardActive
                      : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon
                    name={item().local ? "monitor" : "link"}
                    sm
                    tone={current() ? "ink" : "muted"}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText
                      variant="small"
                      tone="ink"
                      weight={weight.medium}
                      lines={1}
                    >
                      {hostDisplayName(item())}
                    </NextText>
                    <NextText variant="caption" tone="muted" mono lines={1}>
                      {item().origin}
                    </NextText>
                  </View>
                  <View
                    style={{
                      ...row,
                      gap: space[4],
                      flexShrink: 0,
                      opacity: current() ? 1 : 0,
                    }}
                  >
                    <View
                      style={{
                        width: statusDotSize,
                        height: statusDotSize,
                        borderRadius: radius.pill,
                        backgroundColor: connected() ? c().green : c().warning,
                      }}
                    />
                    <KubaiIcon name="check" sm />
                  </View>
                </View>
              );
            }}
          </Each>

          <View
            style={{
              borderTopWidth: 1,
              borderColor: c().border,
              marginTop: space[2],
              paddingTop: space[4],
              gap: space[2],
            }}
          >
            <View
              testID="next-host-add-btn"
              role="menuitem"
              accessibilityLabel={uiText("addHostMenu")}
              onPress={() => {
                open.set(false);
                props.onAddHost();
              }}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.md,
                gap: space[8],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="plus" sm />
              <NextText variant="small" tone="ink" weight={weight.medium}>
                {uiText("addHostMenu")}
              </NextText>
            </View>

            <View
              testID="next-host-manage-btn"
              role="menuitem"
              accessibilityLabel={uiText("manageHosts")}
              onPress={() => {
                open.set(false);
                props.onManageHosts();
              }}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                height: control.md,
                gap: space[8],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="settings" sm />
              <NextText variant="small" tone="ink" weight={weight.medium}>
                {uiText("manageHosts")}
              </NextText>
            </View>
          </View>
        </View>
      </NextChromeText>
    </NextPopover>
  );
}
