import type { ConversationSummary } from "@eta/client-contracts";
import type { JSX, Point } from "nsh";
import type { Layout } from "../components";
import { View } from "nsh";
import { GroupAvatarCollage } from "../app/group-avatar-collage";
import { colors, focusRing, Icon, Label, row, RowChevron } from "../components";
import { pickerTarget } from "../components/element-picker";
import { canHover, touchScreen } from "../components/menu";
import { StatusDot } from "../components/status-dot";
import { avatar, control, icon, radius, space } from "../components/tokens";
import { relativeTime, useHost } from "../services/host";
import { memberFaceState } from "../shared/avatar-state";
import { resolveAgentAvatarSeed } from "../shared/etavatar";
import { RailEntry } from "./rail-controls";

const groupRowHeight = { phone: 64, regular: 52 } as const;

export function GroupRow(props: {
  group: ConversationSummary;
  selected: boolean;
  layout: Layout;
  collapsed?: boolean;
  onPress: () => void;
  /** A right click, or a long press on a touch screen, asked for its menu here (in the row). */
  onMenu?: (at: Point) => void;
  /** Drawn over the row, such as its menu. */
  children?: JSX.Element;
}) {
  const host = useHost();
  const menu = {
    onContextMenu: (event: { position: Point }) =>
      props.onMenu?.(event.position),
    onLongPress: touchScreen
      ? (event: { position: Point }) => props.onMenu?.(event.position)
      : undefined,
  };
  const c = colors();
  const picker = pickerTarget(
    "GroupRow",
    "apps/client/src/navigation/chat-list-rows.tsx",
    { touch: false },
  );
  const phone = () => props.layout === "phone";
  const faces = () =>
    props.group.participants.slice(0, 4).map((person) => ({
      seed: resolveAgentAvatarSeed(host, person.agentId),
      state: memberFaceState(person.status),
    }));
  const project = () =>
    host.projects().find((project) => project.id === props.group.projectId);
  const time = () =>
    relativeTime(
      Math.max(props.group.lastMessageAt ?? 0, props.group.updatedAt),
    );
  const detailed = () => (
    <View
      {...picker}
      role="button"
      accessibilityLabel={props.group.name}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      {...menu}
      hoverStyle={canHover ? { backgroundColor: c().selected } : undefined}
      activeStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        minHeight: phone() ? groupRowHeight.phone : groupRowHeight.regular,
        flexShrink: 0,
        paddingLeft: space[16],
        paddingRight: phone() ? space[12] : space[16],
        paddingTop: phone() ? 0 : space[8],
        paddingBottom: phone() ? 0 : space[8],
        gap: phone() ? space[12] : space[8],
        borderBottomWidth: 1,
        borderColor: c().border,
        cursor: "pointer",
        backgroundColor: props.selected ? c().selected : "transparent",
      }}
    >
      <If when={phone()}>
        <GroupAvatarCollage
          testID={`legacy-phone-conv-avatars-${props.group.id}`}
          faces={faces()}
          size={avatar.xl}
          tileRadius={radius.none}
          emptyFallback={<Icon name="chat" size={icon.md} tone="muted" />}
        />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label testID={`legacy-phone-conv-title-${props.group.id}`} lines={1}>
            {props.group.name}
          </Label>
          <Label
            testID={`legacy-phone-conv-preview-${props.group.id}`}
            variant="caption"
            tone="muted"
            lines={1}
          >
            {props.group.preview}
          </Label>
        </View>
        <If when={props.group.unread > 0}>
          <StatusDot color={c().blue} />
        </If>
        <Label
          variant="caption"
          tone="muted"
          lines={1}
          style={{ textAlign: "right", flexShrink: 0 }}
        >
          {time()}
        </Label>
        <RowChevron />
      </If>
      <If when={!phone()}>
        <GroupAvatarCollage
          testID={`legacy-conv-avatars-${props.group.id}`}
          faces={faces()}
          size={control.md}
          tileRadius={radius.none}
          emptyFallback={<Icon name="chat" size={icon.sm} tone="muted" />}
        />
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <View style={{ ...row, gap: space[4] }}>
            <Label
              testID={`legacy-conv-title-${props.group.id}`}
              variant="subtitle"
              lines={1}
              style={{ flex: 1, minWidth: 0 }}
            >
              {props.group.name}
            </Label>
            <Label
              variant="caption"
              tone="muted"
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {time()}
            </Label>
          </View>
          <Label
            testID={`legacy-conv-preview-${props.group.id}`}
            variant="caption"
            tone="muted"
            lines={1}
          >
            {project()?.display ?? ""}
          </Label>
        </View>
      </If>
    </View>
  );
  return (
    <View style={{ flexShrink: 0 }}>
      <If when={props.collapsed} else={detailed()}>
        <RailEntry
          {...menu}
          label={props.group.name}
          selected={props.selected}
          active={props.group.participants.some(
            (person) => person.status !== "idle",
          )}
          onPress={props.onPress}
        >
          <GroupAvatarCollage
            faces={faces()}
            size={avatar.md}
            tileRadius={radius.none}
            emptyFallback={<Icon name="chat" size={icon.sm} tone="muted" />}
          />
        </RailEntry>
      </If>
      {props.children}
    </View>
  );
}
