import type { BoardTaskStatus } from "@eta/client-contracts";
import { View } from "nsh";
import {
  Caption,
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  row,
  RowChevron,
} from "../../components";
import { AgentFace } from "../../components/agent-face";
import { StatusDot } from "../../components/status-dot";
import {
  avatar,
  border,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { relativeTime } from "../../services/host";
import { TaskGlyph } from "../tasks/status";

/** The kinds of what waits for you, as the Pending page groups them. */
export type PendingKind = "question" | "proposal" | "task" | "routine";

/** What a link to one item of the Pending page names: `question:<id>`, `task:<id>`, and so on. */
export function pendingKey(kind: PendingKind, id: string) {
  return `${kind}:${id}`;
}

/** What waits for you: a row, and a section's caption. */
const phoneRowHeight = 56;
const phoneSectionHeight = 32;

/** A row of what waits for you: a phone's list, the Pending page's list column (`selected`). */
export function PendingRow(props: {
  title: string;
  detail: string;
  agent?: string | null;
  task?: BoardTaskStatus;
  routines?: boolean;
  strong?: boolean;
  when?: number;
  attention?: boolean;
  first?: boolean;
  /** The row the detail column shows: filled, with a bar at its start. */
  selected?: boolean;
  /** The chevron at the end; a phone's rows open a page, the list column's do not. */
  chevron?: boolean;
  onPress: () => void;
}) {
  const c = colors();
  return (
    <View
      role="button"
      accessibilityLabel={props.title}
      accessibilityState={
        props.selected === undefined ? undefined : { selected: props.selected }
      }
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        minHeight: phoneRowHeight,
        backgroundColor: props.selected ? c().selected : undefined,
        paddingLeft: space[16],
        paddingRight: space[12],
        gap: space[12],
        borderTopWidth: props.first ? 1 : 0,
        borderBottomWidth: 1,
        borderColor: c().border,
        cursor: "pointer",
      }}
    >
      <ChromeText>
        <View
          style={{ width: control.md, alignItems: "center", flexShrink: 0 }}
        >
          <If when={props.agent}>
            <AgentFace id={props.agent} size={avatar.md} />
          </If>
          <If when={props.task}>
            <TaskGlyph status={props.task!} size={icon.md} />
          </If>
          <If when={props.routines}>
            <Icon name="routines" size={icon.lg} />
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label
            weight={props.strong ? weight.strong : weight.regular}
            lines={1}
          >
            {props.title}
          </Label>
          <Label variant="caption" tone="muted" lines={1}>
            {props.detail}
          </Label>
        </View>
        <If when={props.attention}>
          <StatusDot color={props.routines ? c().red : c().blue} />
        </If>
        <If when={props.when}>
          <Label
            variant="caption"
            tone="muted"
            lines={1}
            style={{ textAlign: "right", flexShrink: 0 }}
          >
            {relativeTime(props.when!)}
          </Label>
        </If>
        <If when={props.chevron !== false}>
          <RowChevron />
        </If>
        <If when={props.selected}>
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: border.thick,
              backgroundColor: c().ink,
            }}
          />
        </If>
      </ChromeText>
    </View>
  );
}

/** A phone section's 30pt caption, or a group's in the list column: the label, then its count. */
export function PendingSection(props: {
  label: string;
  count: number;
  gap?: boolean;
}) {
  return (
    <View
      style={{
        ...row,
        height: phoneSectionHeight,
        gap: space[4],
        paddingHorizontal: space[16],
        marginTop: props.gap ? space[8] : 0,
        flexShrink: 0,
      }}
    >
      <Caption text={props.label} />
      <Label variant="caption" tone="muted">
        {props.count}
      </Label>
    </View>
  );
}
