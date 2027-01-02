import type { Navigation, Page } from "./routes";
import { View } from "nsh";
import { StatusBarBackground } from "../app/status-bar-background";
import { colors, focusRing, sizes } from "../components";
import { avatar, space } from "../components/tokens";
import { useText } from "../i18n";
import { useHost } from "../services/host";
import { CaptainFace, useCaptainMenu } from "./captain";
import { sections } from "./routes";
import { NavItem } from "./sidebar";

const captainHeight = 56;

export function TabletRail(
  props: Navigation & {
    /** Opens the search palette, from the top of the rail. */
    onSearch?: () => void;
  },
) {
  const text = useText();
  const c = colors();
  const host = useHost();
  const menu = useCaptainMenu();
  const check = () =>
    host.tasks().filter((task) => task.status === "in_review").length;
  // The phone's Pending tab count, over the rail: questions waiting for an answer stay visible
  // from wherever the user is (#1315).
  const waiting = (page: Page) =>
    page === "pending" ? host.pending().length : page === "tasks" ? check() : 0;
  return (
    <View
      web={{ element: "nav" }}
      style={{
        width: sizes.rail,
        height: "100%",
        flexShrink: 0,
        padding: space[4],
        gap: space[4],
        borderRightWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <StatusBarBackground
        testID="tablet-rail-status-bar"
        color={c().surface}
        divider={c().border}
        left
      />
      <View
        {...menu.events}
        role="button"
        accessibilityLabel={text("captain")}
        accessibilityState={{ selected: props.page === "captain" }}
        onPress={() => props.onNavigate("captain")}
        hoverStyle={{ backgroundColor: c().selected }}
        focusVisibleStyle={focusRing(c())}
        style={{
          height: captainHeight,
          backgroundColor:
            props.page === "captain" ? c().selected : "transparent",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
        }}
      >
        <CaptainFace size={avatar.lg} />
        {menu.overlay()}
      </View>
      <If when={props.onSearch}>
        <NavItem
          item={["chat", "searchConversations", "search"]}
          layout="tablet"
          selected={false}
          onPress={() => props.onSearch?.()}
        />
      </If>
      <Each of={sections}>
        {(item) => (
          <NavItem
            item={item()}
            layout="tablet"
            selected={props.page === item()[0]}
            count={waiting(item()[0])}
            onPress={() => props.onNavigate(item()[0])}
          />
        )}
      </Each>
      <View style={{ flex: 1 }} />
      <View
        style={{
          borderTopWidth: 1,
          borderColor: c().border,
          paddingBottom: space[8],
          paddingTop: space[4],
        }}
      >
        <NavItem
          item={["settings", "settings", "settings"]}
          layout="tablet"
          selected={props.page === "settings"}
          onPress={() => props.onNavigate("settings")}
        />
      </View>
    </View>
  );
}
