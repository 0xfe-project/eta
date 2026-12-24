import type { NearbyHost } from "../../services/nearby-hosts";
import { signal, View } from "nsh";
import { normalizeHostOrigin } from "../../app/saved-hosts";
import {
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  row,
} from "../../components";
import { canHover } from "../../components/menu";
import { control, icon, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  canFindNearbyHosts,
  findNearbyHosts,
} from "../../services/nearby-hosts";

/**
 * The hosts on this network that are not saved yet, found once when the page opens. Shown only
 * when there are some, or when the system refused to look (the local network permission).
 */
export function NearbyHostsList(props: {
  /** Origins of the saved hosts, which the saved list shows already. */
  saved: readonly string[];
  phone: boolean;
  /** Compact bordered section inside the Connection dialog card; full-bleed rows otherwise. */
  boxed?: boolean;
  busy?: boolean;
  onPick: (host: NearbyHost) => void;
  /** How the hosts are found: on this network by default. */
  find?: () => Promise<NearbyHost[]>;
}) {
  const c = colors();
  const found = signal<NearbyHost[]>([]);
  const denied = signal(false);
  if (props.find !== undefined || canFindNearbyHosts()) {
    void (props.find ?? findNearbyHosts)().then(found.set, (error: unknown) => {
      denied.set((error as { code?: string }).code === "ERR_ACCESS_DENIED");
    });
  }
  const shown = () => {
    const saved = new Set(
      props.saved.map((origin) => normalizeHostOrigin(origin) ?? origin),
    );
    return found().filter(
      (host) => !saved.has(normalizeHostOrigin(host.origin) ?? host.origin),
    );
  };
  const inset = () => (props.boxed ? space[12] : space[16]);

  return (
    <If when={shown().length || denied()}>
      <View
        testID="nearby-hosts-list"
        style={{
          gap: space[4],
          paddingBottom: props.boxed ? 0 : space[16],
        }}
      >
        <Label
          variant="caption"
          tone="muted"
          tracking="caps"
          style={
            props.boxed
              ? undefined
              : {
                  paddingHorizontal: space[16],
                  paddingTop: space[12],
                  paddingBottom: space[4],
                }
          }
        >
          {uiText("nearbyHosts")}
        </Label>
        <If
          when={shown().length}
          else={
            <Label
              variant="small"
              tone="muted"
              style={props.boxed ? undefined : { paddingHorizontal: space[16] }}
            >
              {uiText("nearbyHostsDenied")}
            </Label>
          }
        >
          <View
            style={
              props.boxed
                ? {
                    borderWidth: 1,
                    borderColor: c().strong,
                    backgroundColor: c().canvas,
                  }
                : { borderTopWidth: 1, borderColor: c().border }
            }
          >
            <Each of={shown()} key={(host) => host.origin}>
              {(host, index) => (
                <View
                  role="button"
                  accessibilityLabel={host().name}
                  accessibilityState={{ disabled: Boolean(props.busy) }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  hoverStyle={
                    !props.busy && canHover
                      ? { backgroundColor: c().selected }
                      : undefined
                  }
                  onPress={() => {
                    if (!props.busy) props.onPick(host());
                  }}
                  style={{
                    ...row,
                    alignItems: "flex-start",
                    gap: space[8],
                    paddingHorizontal: inset(),
                    paddingVertical: space[8],
                    borderBottomWidth:
                      props.boxed && index() === shown().length - 1 ? 0 : 1,
                    borderColor: c().border,
                    opacity: props.busy ? opacity.disabled : 1,
                    cursor: props.busy ? "default" : "pointer",
                  }}
                >
                  <ChromeText>
                    <View
                      style={{
                        width: props.phone ? control.md : space[24],
                        height: props.phone ? control.md : space[24],
                        flexShrink: 0,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Icon name="link" size={icon.md} tone="muted" />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <Label weight={weight.regular} lines={1}>
                        {host().name}
                      </Label>
                      <Label variant="small" tone="muted" lines={1}>
                        {host().origin}
                      </Label>
                    </View>
                  </ChromeText>
                </View>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}
