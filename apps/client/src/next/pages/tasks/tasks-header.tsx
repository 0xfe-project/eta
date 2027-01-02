import type { BoardTaskView } from "@eta/client-contracts";
import type {
  TaskDisplayProps,
  TaskFilterTab,
  TaskGroupBy,
  TaskViewMode,
} from "../../../shared/task-facts";
import { signal, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { boardExecutorIds } from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextBottomSheet,
  NextPopover,
  NextScroll,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";

const headerHeight = 44;
const searchWidth = 184;
const searchMinWidth = 72;
/** Below this the status tabs go on a line of their own, as on a phone. */
const oneLineMinWidth = 940;
/** Below this there is no room for the agent filter either. */
const agentFilterMinWidth = 600;
const popoverWidth = 256;
// design-value: concept v73 .ln-search / .ln-display-btn height is 26px
const compactControlHeight = 26;
// design-value: concept v73 .ln-av-btn img is 18px
const avatarBtnImgSize = 18;
// design-value: concept v73 .ln-search input font size is 12px
const searchFontSize = 12;

export function NextTasksHeader(props: {
  tasks: BoardTaskView[];
  view: TaskViewMode;
  onViewChange: (v: TaskViewMode) => void;
  filter: TaskFilterTab;
  onFilterChange: (f: TaskFilterTab) => void;
  agentFilter: string;
  onAgentFilterChange: (id: string) => void;
  query: string;
  onQueryChange: (q: string) => void;
  groupBy: TaskGroupBy;
  onGroupByChange: (g: TaskGroupBy) => void;
  showDone: boolean;
  onShowDoneChange: (v: boolean) => void;
  showArchived: boolean;
  onShowArchivedChange: (v: boolean) => void;
  showWorkers?: boolean;
  onShowWorkersChange?: (v: boolean) => void;
  showProps: TaskDisplayProps;
  onToggleProp: (key: keyof TaskDisplayProps) => void;
  displayOpen: boolean;
  onDisplayOpenChange: (open: boolean) => void;
  onCreateTask: () => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();

  const shadowSet = () => nextElevation(c()).shadow;

  const activeTasks = () =>
    props.tasks.filter((t) => !t.archivedAt && t.status !== "cancelled");

  const tabs = (): { id: TaskFilterTab; label: string; count: number }[] => {
    const list = activeTasks();
    return [
      {
        id: "all",
        label: text("nextAll"),
        count: list.filter((t) => props.showDone || t.status !== "done").length,
      },
      {
        id: "in_progress",
        label: text("nextInProgress"),
        count: list.filter((t) => t.status === "in_progress").length,
      },
      {
        id: "in_review",
        label: text("nextInReview"),
        count: list.filter((t) => t.status === "in_review").length,
      },
      {
        id: "blocked",
        label: text("nextBlocked"),
        count: list.filter((t) => t.status === "blocked").length,
      },
    ];
  };

  const executors = () => boardExecutorIds(props.tasks);
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  const renderDisplayButton = (onPress?: () => void) => (
    <View
      testID="next-tasks-display-btn"
      role="button"
      accessibilityLabel={text("nextDisplay")}
      accessibilityState={{ expanded: props.displayOpen }}
      onPress={onPress}
      hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
      activeStyle={{
        backgroundColor: nextElevation(c()).cardActive,
        opacity: opacity.hover,
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[4],
        height: compactControlHeight,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        ...nextElevation(c()).cardStyle,
        ...(props.displayOpen
          ? { backgroundColor: nextElevation(c()).cardActive }
          : {}),
        cursor: "pointer",
      }}
    >
      <KubaiIcon name="sliders" sm />
      <If when={!isPhone()}>
        <NextText
          variant="small"
          tone={props.displayOpen ? "ink" : "mutedInk"}
          weight={weight.medium}
        >
          {text("nextDisplay")}
        </NextText>
      </If>
    </View>
  );

  const renderDisplayOptions = () => (
    <View testID="next-tasks-display-popover" style={{ gap: space[12] }}>
      {/* Layout switcher: List / Board / Plan */}
      <View style={{ ...row, gap: space[4] }}>
        <View
          testID="next-display-view-list"
          role="button"
          accessibilityState={{ selected: props.view === "list" }}
          onPress={() => props.onViewChange("list")}
          hoverStyle={
            props.view === "list"
              ? undefined
              : { backgroundColor: nextElevation(c()).cardHover }
          }
          activeStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            flex: 1,
            paddingVertical: space[8],
            paddingHorizontal: space[4],
            borderRadius: radius.lg,
            alignItems: "center",
            gap: space[4],
            ...(props.view === "list"
              ? nextElevation(c()).cardStyle
              : nextElevation(c()).surfaceStyle),
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="tasks" sm />
          <NextText
            variant="caption"
            tone={props.view === "list" ? "ink" : "muted"}
            weight={weight.medium}
          >
            {text("nextListView")}
          </NextText>
        </View>

        <View
          testID="next-display-view-board"
          role="button"
          accessibilityState={{ selected: props.view === "board" }}
          onPress={() => {
            props.onViewChange("board");
            props.onFilterChange("all");
          }}
          hoverStyle={
            props.view === "board"
              ? undefined
              : { backgroundColor: nextElevation(c()).cardHover }
          }
          activeStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            flex: 1,
            paddingVertical: space[8],
            paddingHorizontal: space[4],
            borderRadius: radius.lg,
            alignItems: "center",
            gap: space[4],
            ...(props.view === "board"
              ? nextElevation(c()).cardStyle
              : nextElevation(c()).surfaceStyle),
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="sidebar" sm />
          <NextText
            variant="caption"
            tone={props.view === "board" ? "ink" : "muted"}
            weight={weight.medium}
          >
            {text("nextBoardView")}
          </NextText>
        </View>

        <View
          testID="next-display-view-plan"
          role="button"
          accessibilityState={{ selected: props.view === "plan" }}
          onPress={() => {
            props.onViewChange("plan");
            props.onFilterChange("all");
          }}
          hoverStyle={
            props.view === "plan"
              ? undefined
              : { backgroundColor: nextElevation(c()).cardHover }
          }
          activeStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            flex: 1,
            paddingVertical: space[8],
            paddingHorizontal: space[4],
            borderRadius: radius.lg,
            alignItems: "center",
            gap: space[4],
            ...(props.view === "plan"
              ? nextElevation(c()).cardStyle
              : nextElevation(c()).surfaceStyle),
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="workflow" sm />
          <NextText
            variant="caption"
            tone={props.view === "plan" ? "ink" : "muted"}
            weight={weight.medium}
          >
            {uiText("plan")}
          </NextText>
        </View>
      </View>

      <View style={{ height: border.hair, backgroundColor: c().border }} />

      {/* Group by: Status / Parent */}
      <View style={{ ...row, justifyContent: "space-between" }}>
        <NextText variant="small" tone="mutedInk">
          {text("nextGroupBy")}
        </NextText>
        <SegControl<TaskGroupBy>
          testID="next-display-group-seg"
          value={props.groupBy}
          options={[
            { value: "status", label: text("nextGroupStatus") },
            { value: "parent", label: text("nextGroupParent") },
          ]}
          onChange={props.onGroupByChange}
        />
      </View>

      {/* Show completed */}
      <View style={{ ...row, justifyContent: "space-between" }}>
        <NextText variant="small" tone="mutedInk">
          {text("nextShowDone")}
        </NextText>
        <View
          testID="next-display-show-done"
          role="button"
          accessibilityState={{ checked: props.showDone }}
          onPress={() => props.onShowDoneChange(!props.showDone)}
          hoverStyle={{ opacity: opacity.hover }}
          activeStyle={{ opacity: opacity.muted }}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: props.showDone
              ? nextElevation(c()).cardActive
              : nextElevation(c()).recessed,
            cursor: "pointer",
          }}
        >
          <NextText
            variant="caption"
            tone={props.showDone ? "ink" : "muted"}
            weight={weight.medium}
          >
            {props.showDone ? text("nextOn") : text("nextOff")}
          </NextText>
        </View>
      </View>

      {/* Show archived */}
      <View style={{ ...row, justifyContent: "space-between" }}>
        <NextText variant="small" tone="mutedInk">
          {text("nextShowArchived")}
        </NextText>
        <View
          testID="next-display-show-archived"
          role="button"
          accessibilityState={{ checked: props.showArchived }}
          onPress={() => props.onShowArchivedChange(!props.showArchived)}
          hoverStyle={{ opacity: opacity.hover }}
          activeStyle={{ opacity: opacity.muted }}
          focusVisibleStyle={focusRing(c())}
          style={{
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: props.showArchived
              ? nextElevation(c()).cardActive
              : nextElevation(c()).recessed,
            cursor: "pointer",
          }}
        >
          <NextText
            variant="caption"
            tone={props.showArchived ? "ink" : "muted"}
            weight={weight.medium}
          >
            {props.showArchived ? text("nextOn") : text("nextOff")}
          </NextText>
        </View>
      </View>

      {/* Show ephemeral workers */}
      <If when={props.onShowWorkersChange}>
        {(onToggleWorkers) => {
          const active = () => Boolean(props.showWorkers);
          return (
            <View style={{ ...row, justifyContent: "space-between" }}>
              <NextText variant="small" tone="mutedInk">
                {uiText("nextShowWorkers")}
              </NextText>
              <View
                testID="next-display-show-workers"
                role="button"
                accessibilityState={{ checked: active() }}
                onPress={() => onToggleWorkers()(!active())}
                hoverStyle={{ opacity: opacity.hover }}
                activeStyle={{ opacity: opacity.muted }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: active()
                    ? nextElevation(c()).cardActive
                    : nextElevation(c()).recessed,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone={active() ? "ink" : "muted"}
                  weight={weight.medium}
                >
                  {active() ? text("nextOn") : text("nextOff")}
                </NextText>
              </View>
            </View>
          );
        }}
      </If>

      <View style={{ height: border.hair, backgroundColor: c().border }} />

      {/* Display fields */}
      <View style={{ gap: space[8] }}>
        <NextText variant="caption" tone="muted">
          {text("nextShowFields")}
        </NextText>
        <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
          <Each
            of={
              [
                { key: "run" as const, label: text("nextFieldRun") },
                {
                  key: "usage" as const,
                  label: text("nextFieldUsage"),
                },
                { key: "time" as const, label: text("nextFieldTime") },
              ] as const
            }
            key={(entry) => entry.key}
          >
            {(entry) => {
              const active = () => props.showProps[entry().key];
              return (
                <View
                  testID={`next-display-prop-${entry().key}`}
                  role="button"
                  accessibilityState={{ checked: active() }}
                  onPress={() => props.onToggleProp(entry().key)}
                  hoverStyle={{ opacity: opacity.hover }}
                  activeStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: active()
                      ? nextElevation(c()).cardActive
                      : nextElevation(c()).recessed,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={active() ? "ink" : "muted"}
                    weight={weight.medium}
                  >
                    {entry().label}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </View>
  );

  const width = signal(Number.POSITIVE_INFINITY);
  const tabsBelow = () => isPhone() || width() < oneLineMinWidth;

  return (
    <View
      testID="next-tasks-header"
      desktop={{ windowDrag: true }}
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      style={{
        backgroundColor: nextElevation(c()).recessed,
        flexShrink: 0,
        zIndex: layer.sticky,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          height: isPhone() ? control.touch : headerHeight,
          paddingHorizontal: isPhone() ? space[12] : space[16],
        }}
      >
        {/* Left: Title + View Switcher + Status filter tabs (in List view) */}
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <NextText
            variant="body"
            weight={weight.strong}
            style={{ marginRight: space[4] }}
          >
            {text("tasks")}
          </NextText>

          <SegControl<TaskViewMode>
            testID="next-tasks-view-seg"
            value={props.view}
            options={[
              { value: "list", label: text("nextListView") },
              { value: "board", label: text("nextBoardView") },
              { value: "plan", label: uiText("plan") },
            ]}
            style={{
              backgroundColor: nextElevation(c()).isDark
                ? c().canvas
                : c().selected,
            }}
            onChange={(next) => {
              props.onViewChange(next);
              if (next !== "list") props.onFilterChange("all");
            }}
          />

          <If when={!tabsBelow() && props.view === "list"}>
            <View
              testID="next-tasks-status-tabs"
              style={{ ...row, gap: space[2] }}
            >
              <Each of={tabs()} key={(tab) => tab.id}>
                {(tab) => {
                  const active = () => props.filter === tab().id;
                  return (
                    <View
                      testID={`next-tasks-tab-${tab().id}`}
                      role="button"
                      accessibilityState={{ selected: active() }}
                      onPress={() => props.onFilterChange(tab().id)}
                      hoverStyle={{
                        backgroundColor: active()
                          ? nextElevation(c()).card
                          : nextElevation(c()).cardHover,
                      }}
                      activeStyle={{ opacity: opacity.hover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.lg,
                        ...(active()
                          ? nextElevation(c()).cardStyle
                          : nextElevation(c()).cardGhostStyle),
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone={active() ? "ink" : "muted"}
                        weight={weight.medium}
                      >
                        {tab().label}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono>
                        {String(tab().count)}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>

        {/* Right: Avatar filter + Search + Display Options popover + New button */}
        <View style={{ ...row, gap: space[8], flexShrink: 1 }}>
          <If
            when={
              !isPhone() &&
              width() >= agentFilterMinWidth &&
              executors().length > 0
            }
          >
            <View
              testID="next-tasks-avatar-filter"
              style={{ ...row, gap: space[2] }}
            >
              <Each
                of={(() => {
                  const all = executors();
                  if (all.length <= 5) return all;
                  const top = all.slice(0, 5);
                  if (
                    props.agentFilter &&
                    all.includes(props.agentFilter) &&
                    !top.includes(props.agentFilter)
                  ) {
                    return [...top.slice(0, 4), props.agentFilter];
                  }
                  return top;
                })()}
              >
                {(aid) => {
                  const active = () => props.agentFilter === aid();
                  const name = () =>
                    host.agent(aid())?.name ?? uiText("taskDeletedAgent");
                  return (
                    <View
                      testID={`next-tasks-av-${aid()}`}
                      role="button"
                      accessibilityLabel={name()}
                      accessibilityState={{ selected: active() }}
                      onPress={() =>
                        props.onAgentFilterChange(active() ? "" : aid())
                      }
                      hoverStyle={{ opacity: 1 }}
                      activeStyle={{ opacity: opacity.hover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        width: control.sm,
                        height: control.sm,
                        borderRadius: radius.pill,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: active() ? 1 : opacity.muted,
                        borderWidth: border.thick,
                        borderColor: active() ? c().ink : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <WinkfoldAvatar
                        id={aid()}
                        size={avatarBtnImgSize}
                        shape="circle"
                      />
                    </View>
                  );
                }}
              </Each>
              <If when={executors().length > 5}>
                <View
                  testID="next-tasks-av-overflow"
                  style={{
                    height: control.sm,
                    minWidth: control.sm,
                    paddingHorizontal: space[4],
                    borderRadius: radius.pill,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: nextElevation(c()).recessed,
                    flexShrink: 0,
                  }}
                >
                  <NextText variant="caption" tone="muted" mono tabular>
                    {`+${executors().length - 5}`}
                  </NextText>
                </View>
              </If>
            </View>
          </If>

          <If when={!isPhone()}>
            <View
              style={{
                ...row,
                gap: space[4],
                height: compactControlHeight,
                width: searchWidth,
                minWidth: searchMinWidth,
                flexShrink: 1,
                paddingHorizontal: space[8],
                borderRadius: radius.lg,
                backgroundColor: nextElevation(c()).card,
                borderWidth: border.hair,
                borderColor: nextElevation(c()).isDark
                  ? nextElevation(c()).cardBorder
                  : c().border,
              }}
            >
              <KubaiIcon name="search" sm tone="faint" />
              <Input
                testID="next-tasks-search"
                accessibilityLabel={text("nextSearchTasks")}
                value={props.query}
                onChange={({ value }) => props.onQueryChange(value)}
                placeholder={text("nextSearchTasks")}
                style={{
                  flex: 1,
                  minWidth: 0,
                  backgroundColor: "transparent",
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  fontSize: searchFontSize,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
            </View>
          </If>

          {/* Display Options (BottomSheet on phone, Popover on tablet/desktop) */}
          <If
            when={isPhone()}
            else={
              <NextPopover
                open={props.displayOpen}
                onOpenChange={props.onDisplayOpenChange}
                align="end"
                popupStyle={{
                  width: popoverWidth,
                  borderRadius: radius.lg,
                  padding: space[12],
                  gap: space[12],
                }}
                trigger={renderDisplayButton()}
              >
                {renderDisplayOptions()}
              </NextPopover>
            }
          >
            <>
              {renderDisplayButton(() =>
                props.onDisplayOpenChange(!props.displayOpen),
              )}
              <If when={props.displayOpen}>
                <NextBottomSheet
                  testID="next-tasks-display-sheet"
                  accessibilityLabel={text("nextDisplay")}
                  detents={[{ fraction: 0.56 }, "large"]}
                  defaultDetent={{ fraction: 0.56 }}
                  onClose={() => props.onDisplayOpenChange(false)}
                  footer={(close) => (
                    <View
                      style={{
                        paddingHorizontal: space[16],
                        paddingTop: space[8],
                        paddingBottom: space[12],
                        borderTopWidth: border.hair,
                        borderColor: c().border,
                      }}
                    >
                      <View
                        testID="next-tasks-display-done-btn"
                        role="button"
                        focusable
                        accessibilityLabel={text("close")}
                        onPress={close}
                        hoverStyle={{ opacity: opacity.hover }}
                        activeStyle={{ opacity: opacity.muted }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: control.touch,
                          borderRadius: radius.lg,
                          backgroundColor: c().button,
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {text("close")}
                        </NextText>
                      </View>
                    </View>
                  )}
                >
                  {() => (
                    <NextScroll
                      style={{ flex: 1, minHeight: 0 }}
                      contentStyle={{
                        paddingHorizontal: space[16],
                        paddingBottom: space[16],
                        gap: space[12],
                      }}
                    >
                      <NextText variant="body" weight={weight.bold}>
                        {text("nextDisplay")}
                      </NextText>
                      {renderDisplayOptions()}
                    </NextScroll>
                  )}
                </NextBottomSheet>
              </If>
            </>
          </If>

          {/* Primary New Task button */}
          <View
            testID="next-tasks-create-btn"
            role="button"
            accessibilityLabel={text("nextNewTask")}
            onPress={props.onCreateTask}
            hoverStyle={{ opacity: opacity.hover }}
            activeStyle={{ opacity: opacity.muted }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: compactControlHeight,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              boxShadow: [...shadowSet().primary],
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="plus" sm tone="buttonInk" />
            <NextText variant="small" tone="buttonInk" weight={weight.strong}>
              {text("nextNew")}
            </NextText>
          </View>
        </View>
      </View>

      <If when={tabsBelow() && props.view === "list"}>
        <View
          testID="next-tasks-status-tabs"
          style={{
            ...row,
            flexWrap: "wrap",
            gap: space[4],
            paddingHorizontal: isPhone() ? space[12] : space[16],
            paddingBottom: space[8],
          }}
        >
          <Each of={tabs()} key={(tab) => tab.id}>
            {(tab) => {
              const active = () => props.filter === tab().id;
              return (
                <View
                  testID={`next-tasks-tab-${tab().id}`}
                  role="button"
                  accessibilityState={{ selected: active() }}
                  onPress={() => props.onFilterChange(tab().id)}
                  hoverStyle={{
                    backgroundColor: active() ? c().selected : c().selectedSoft,
                  }}
                  activeStyle={{ opacity: opacity.hover }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.lg,
                    ...(active()
                      ? { backgroundColor: c().selected }
                      : nextElevation(c()).cardGhostStyle),
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone={active() ? "ink" : "muted"}
                    weight={weight.medium}
                  >
                    {tab().label}
                  </NextText>
                  <NextText variant="caption" tone="faint" mono>
                    {String(tab().count)}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}
