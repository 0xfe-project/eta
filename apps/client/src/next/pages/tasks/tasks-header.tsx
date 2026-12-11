import type { BoardTaskView } from "@eta/client-contracts";
import type {
  TaskDisplayProps,
  TaskFilterTab,
  TaskGroupBy,
  TaskViewMode,
} from "../../../shared/task-facts";
import { View } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { boardExecutorIds } from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  layer,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, SegControl, WinkfoldAvatar } from "../../ui";

const headerHeight = 44;
const searchWidth = 152;
const popoverWidth = 256;
const popoverTopOffset = 32;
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

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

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

  return (
    <View
      testID="next-tasks-header"
      style={{
        ...row,
        justifyContent: "space-between",
        gap: space[12],
        height: headerHeight,
        paddingHorizontal: space[16],
        backgroundColor: c().canvas,
        flexShrink: 0,
        zIndex: layer.sticky,
      }}
    >
      {/* Left: Title + Status filter tabs (hidden in Kanban Board view) */}
      <View style={{ ...row, gap: space[8], minWidth: 0 }}>
        <NextText
          variant="body"
          weight={weight.strong}
          style={{ marginRight: space[4] }}
        >
          {text("tasks")}
        </NextText>

        <If when={props.view === "list"}>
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
                        ? c().selected
                        : c().selectedSoft,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.lg,
                      backgroundColor: active() ? c().selected : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <NextText
                      variant="small"
                      tone={active() ? "ink" : "muted"}
                      weight={active() ? weight.strong : weight.medium}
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
      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <If when={executors().length > 0}>
          <View
            testID="next-tasks-avatar-filter"
            style={{ ...row, gap: space[2] }}
          >
            <Each of={executors()}>
              {(aid) => {
                const active = () => props.agentFilter === aid();
                const name = () => host.agent(aid())?.name ?? aid();
                return (
                  <View
                    testID={`next-tasks-av-${aid()}`}
                    role="button"
                    accessibilityLabel={name()}
                    accessibilityState={{ selected: active() }}
                    onPress={() =>
                      props.onAgentFilterChange(active() ? "" : aid())
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      width: control.sm,
                      height: control.sm,
                      borderRadius: radius.pill,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: active() ? 1 : opacity.muted,
                      borderWidth: active() ? border.thick : 0,
                      borderColor: active() ? c().ink : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <WinkfoldAvatar
                      seed={aid()}
                      size={avatarBtnImgSize}
                      shape="circle"
                    />
                  </View>
                );
              }}
            </Each>
          </View>
        </If>

        <View
          style={{
            ...row,
            gap: space[4],
            height: compactControlHeight,
            width: searchWidth,
            paddingHorizontal: space[8],
            borderRadius: radius.lg,
            backgroundColor: c().surface,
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
            }}
          />
        </View>

        {/* Display Options Popover */}
        <View style={{ position: "relative" }}>
          <View
            testID="next-tasks-display-btn"
            role="button"
            accessibilityLabel={text("nextDisplay")}
            accessibilityState={{ expanded: props.displayOpen }}
            onPress={() => props.onDisplayOpenChange(!props.displayOpen)}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: compactControlHeight,
              paddingHorizontal: space[8],
              borderRadius: radius.lg,
              backgroundColor: props.displayOpen ? c().selected : c().surface,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="sliders" sm />
            <NextText
              variant="small"
              tone={props.displayOpen ? "ink" : "mutedInk"}
              weight={weight.medium}
            >
              {text("nextDisplay")}
            </NextText>
          </View>

          <If when={props.displayOpen}>
            <View
              testID="next-tasks-display-popover"
              style={{
                position: "absolute",
                right: 0,
                top: popoverTopOffset,
                width: popoverWidth,
                zIndex: layer.modal,
                backgroundColor: c().canvas,
                borderRadius: radius.lg,
                boxShadow: [...shadowSet().float],
                padding: space[12],
                gap: space[12],
              }}
            >
              {/* Layout switcher: List / Board */}
              <View style={{ ...row, gap: space[8] }}>
                <View
                  testID="next-display-view-list"
                  role="button"
                  accessibilityState={{ selected: props.view === "list" }}
                  onPress={() => props.onViewChange("list")}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    flex: 1,
                    paddingVertical: space[8],
                    paddingHorizontal: space[8],
                    borderRadius: radius.lg,
                    alignItems: "center",
                    gap: space[4],
                    backgroundColor:
                      props.view === "list" ? c().canvas : c().surface,
                    boxShadow:
                      props.view === "list" ? [...shadowSet().btn] : [],
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="tasks" sm />
                  <NextText
                    variant="caption"
                    tone={props.view === "list" ? "ink" : "muted"}
                    weight={
                      props.view === "list" ? weight.strong : weight.medium
                    }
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
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    flex: 1,
                    paddingVertical: space[8],
                    paddingHorizontal: space[8],
                    borderRadius: radius.lg,
                    alignItems: "center",
                    gap: space[4],
                    backgroundColor:
                      props.view === "board" ? c().canvas : c().surface,
                    boxShadow:
                      props.view === "board" ? [...shadowSet().btn] : [],
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="sidebar" sm />
                  <NextText
                    variant="caption"
                    tone={props.view === "board" ? "ink" : "muted"}
                    weight={
                      props.view === "board" ? weight.strong : weight.medium
                    }
                  >
                    {text("nextBoardView")}
                  </NextText>
                </View>
              </View>

              <View
                style={{ height: border.hair, backgroundColor: c().border }}
              />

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
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: props.showDone
                      ? c().selected
                      : c().surface,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={props.showDone ? "ink" : "muted"}
                    weight={props.showDone ? weight.medium : weight.regular}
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
                  onPress={() =>
                    props.onShowArchivedChange(!props.showArchived)
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: props.showArchived
                      ? c().selected
                      : c().surface,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={props.showArchived ? "ink" : "muted"}
                    weight={props.showArchived ? weight.medium : weight.regular}
                  >
                    {props.showArchived ? text("nextOn") : text("nextOff")}
                  </NextText>
                </View>
              </View>

              <View
                style={{ height: border.hair, backgroundColor: c().border }}
              />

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
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: active()
                              ? c().selected
                              : c().surface,
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone={active() ? "ink" : "muted"}
                            weight={active() ? weight.medium : weight.regular}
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
          </If>
        </View>

        {/* Primary New Task button */}
        <View
          testID="next-tasks-create-btn"
          role="button"
          accessibilityLabel={text("nextNewTask")}
          onPress={props.onCreateTask}
          hoverStyle={{ opacity: opacity.hover }}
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
  );
}
