import type { SavedHost } from "../app/saved-hosts";
import type { HostAddress } from "../services/host";
import { signal, View } from "nsh";
import {
  hostDisplayName,
  normalizeHostOrigin,
  toHostAddress,
  useSavedHosts,
} from "../app/saved-hosts";
import { colors, Icon, Label, row } from "../components";
import { canHover, MenuFrame, MenuRow } from "../components/menu";
import { StatusDot } from "../components/status-dot";
import { control, icon, space, weight } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";

/** As wide as the sidebar it opens from, less its edge. */
const menuWidth = 280;
/** The wordmark's own spacing, not a caption's. */
const wordmarkTracking = 3.2;

/**
 * The sidebar's ETA wordmark, a button: it opens the saved hosts, the current one checked, to
 * switch to another, plus "Add host…" (the connection dialog) and "Manage hosts…" (Settings ›
 * Hosts).
 */
export function HostSwitcher(props: {
  onSwitchHost?: (address: HostAddress) => void;
  onAddHost: () => void;
  onManageHosts: () => void;
}) {
  const c = colors();
  const host = useHost();
  const savedHosts = useSavedHosts();
  const open = signal(false);
  const activeOrigin = () => {
    const origin = host.address()?.origin;
    return origin ? (normalizeHostOrigin(origin) ?? origin) : undefined;
  };
  const connected = () => host.state().status === "open";
  const updateLock = () => host.localUpgradeActive();
  const currentName = () => savedHosts.displayName(host.address()?.origin);
  const choose = (item: SavedHost) => {
    if (updateLock() || item.origin === activeOrigin()) return;
    props.onSwitchHost?.(toHostAddress(item));
  };
  const rowStyle = {
    ...row,
    alignItems: "flex-start" as const,
    gap: space[8],
    paddingVertical: space[8],
    paddingHorizontal: space[12],
  };
  return (
    <MenuFrame
      align="start"
      margin={8}
      open={open()}
      onOpenChange={open.set}
      popupStyle={{
        width: menuWidth,
        paddingVertical: space[4],
        borderWidth: 1,
        borderColor: c().strong,
        backgroundColor: c().canvas,
      }}
      trigger={
        <View
          testID="host-switcher"
          accessibilityLabel={uiText("switchHostCurrent", {
            name: currentName(),
          })}
          hoverStyle={canHover ? { backgroundColor: c().selected } : undefined}
          style={{
            ...row,
            height: control.md,
            gap: space[4],
            marginLeft: -space[8],
            paddingHorizontal: space[8],
            cursor: "pointer",
            backgroundColor: open() ? c().selected : undefined,
          }}
        >
          <Label
            variant="subtitle"
            tone="ink"
            style={{ letterSpacing: wordmarkTracking }}
          >
            ETA
          </Label>
          <Icon name="down" size={icon.sm} tone="muted" />
        </View>
      }
    >
      <View
        style={{
          paddingTop: space[4],
          paddingBottom: space[4],
          paddingHorizontal: space[12],
        }}
      >
        <Label variant="caption" tone="muted" tracking="caps">
          {uiText("savedHosts")}
        </Label>
        <If when={updateLock()}>
          <Label variant="small" tone="muted" style={{ paddingTop: space[4] }}>
            {uiText("hostUpdateInProgress")}
          </Label>
        </If>
      </View>
      <Each of={savedHosts.hosts()} key={(item) => item.origin}>
        {(item) => {
          const current = () => item().origin === activeOrigin();
          return (
            <MenuRow
              role="menuitemradio"
              checked={current()}
              disabled={updateLock()}
              label={hostDisplayName(item())}
              description={item().origin}
              style={rowStyle}
              onSelect={() => choose(item())}
            >
              <View
                style={{
                  width: icon.md,
                  height: space[20],
                  flexShrink: 0,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon
                  name={item().local ? "monitor" : "globe"}
                  size={icon.md}
                  tone={current() ? "ink" : "muted"}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <Label weight={weight.regular} lines={1}>
                  {hostDisplayName(item())}
                </Label>
                <Label variant="small" tone="muted" lines={1}>
                  {item().origin}
                </Label>
              </View>
              <If when={current()}>
                <View
                  style={{
                    ...row,
                    height: space[20],
                    gap: space[4],
                    flexShrink: 0,
                  }}
                >
                  <StatusDot color={connected() ? c().green : c().warning} />
                  <Icon name="check" size={icon.md} />
                </View>
              </If>
            </MenuRow>
          );
        }}
      </Each>
      <View
        style={{
          marginTop: space[4],
          borderTopWidth: 1,
          borderColor: c().border,
          paddingTop: space[4],
        }}
      >
        <MenuRow
          label={uiText("addHostMenu")}
          disabled={updateLock()}
          style={{ ...rowStyle, alignItems: "center" }}
          onSelect={props.onAddHost}
        >
          <Icon name="plus" size={icon.md} />
          <Label weight={weight.regular}>{uiText("addHostMenu")}</Label>
        </MenuRow>
        <MenuRow
          label={uiText("manageHosts")}
          style={{ ...rowStyle, alignItems: "center" }}
          onSelect={props.onManageHosts}
        >
          <Icon name="settings" size={icon.md} />
          <Label weight={weight.regular}>{uiText("manageHosts")}</Label>
        </MenuRow>
      </View>
    </MenuFrame>
  );
}
