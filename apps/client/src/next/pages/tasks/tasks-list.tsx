import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { LoadState } from "../../../services/load-status";
import type { TaskDisplayProps, TaskGroup } from "../../../shared/task-facts";
import { View, windowSize } from "nsh";
import { uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { taskExecutorId } from "../../../shared/chat-helpers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  formatTaskUsage,
  stepOf,
  taskCompactTime,
  taskRunTag,
  taskUsageBrief,
  taskUsageHintLines,
  taskWaitingLabel,
} from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { avatar, border, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextChromeText,
  NextEmptyState,
  nextLinesTooltip,
  NextListSkeleton,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 .ln-group-head height is 30px
const groupHeadHeight = 30;
// design-value: concept v73 .ln-row height is 38px
const taskRowHeight = 38;
const idColWidth = 40;
const ownerColWidth = 76;
const timeColWidth = 56;
// On a phone only a row that says "Just now" takes more than this from its title.
const phoneTimeColWidth = 40;
// design-value: concept v73 group add icon-btn is 22px
const smallIconBtnSize = 22;
// How far a subtask's row sits in under its parent's group.
const subtaskIndent = 20;

function RunTagBadge(props: { label: string; tone: "live" | "wait" | "err" }) {
  const c = colors();
  const bg = () =>
    props.tone === "live"
      ? c().greenFill
      : props.tone === "wait"
        ? c().warningFill
        : c().redFill;
  const fg = () =>
    props.tone === "live"
      ? "green"
      : props.tone === "wait"
        ? "warningInk"
        : "red";
  return (
    <View
      style={{
        paddingVertical: space[2],
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        backgroundColor: bg(),
      }}
    >
      <NextText variant="caption" tone={fg()} weight={weight.medium}>
        {props.label}
      </NextText>
    </View>
  );
}

export function NextTasksList(props: {
  groups: TaskGroup[];
  allTasks: BoardTaskView[];
  foldedGroups: string[];
  onToggleFold: (key: string) => void;
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  showProps: TaskDisplayProps;
  load?: LoadState;
  hasAnyTasks?: boolean;
  /** Shown in the empty state while a search hides every task. */
  onClearSearch?: () => void;
  /** Shown in the empty state while a filter hides every task. */
  onClearFilters?: () => void;
  onCreateInGroup: (status?: BoardTaskStatus) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  return (
    <NextScroll
      testID="next-tasks-list"
      style={{
        ...grow,
        backgroundColor: nextElevation(c()).recessed,
        paddingTop: space[4],
        paddingHorizontal: space[12],
        paddingBottom: space[24],
      }}
      scrollbar={false}
    >
      <If
        when={props.groups.length > 0}
        else={
          <NextEmptyState
            testID="next-tasks-list-empty"
            size="page"
            load={props.load}
            status={props.hasAnyTasks ? "empty" : props.load?.shown()}
            loading={<NextListSkeleton label={uiText("loadingTasks")} />}
            empty={{
              icon: "tasks",
              title: text("nextNoTasks"),
              actions: props.hasAnyTasks
                ? [
                    ...(props.onClearSearch
                      ? [
                          {
                            label: uiText("clearSearch"),
                            icon: "close" as const,
                            onPress: props.onClearSearch,
                          },
                        ]
                      : []),
                    ...(props.onClearFilters
                      ? [
                          {
                            label: uiText("clearFilters"),
                            icon: "close" as const,
                            onPress: props.onClearFilters,
                          },
                        ]
                      : []),
                  ]
                : [
                    {
                      label: text("nextNewTask"),
                      icon: "plus",
                      onPress: () => props.onCreateInGroup(),
                    },
                  ],
            }}
          />
        }
      >
        <View style={{ gap: space[16] }}>
          <Each of={props.groups} key={(g) => g.key}>
            {(grp) => {
              const folded = () => props.foldedGroups.includes(grp().key);
              return (
                <View
                  testID={`next-tasks-group-${grp().key}`}
                  style={{ gap: space[2] }}
                >
                  {/* Collapsible Group Header */}
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      height: groupHeadHeight,
                      paddingHorizontal: space[8],
                      gap: space[8],
                    }}
                  >
                    <View
                      testID={`next-tasks-group-toggle-${grp().key}`}
                      role="button"
                      accessibilityState={{ expanded: !folded() }}
                      onPress={() => props.onToggleFold(grp().key)}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[8],
                        cursor: "pointer",
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <NextChromeText>
                        <KubaiIcon
                          name={folded() ? "right" : "down"}
                          sm
                          tone="faint"
                        />
                        <TaskGlyph status={grp().glyph} />
                        <NextText
                          variant="small"
                          tone="mutedInk"
                          weight={weight.strong}
                          lines={1}
                          style={{ flexShrink: 1, minWidth: 0 }}
                        >
                          {grp().label}
                        </NextText>
                        <NextText
                          variant="caption"
                          tone="faint"
                          mono
                          style={{ flexShrink: 0 }}
                        >
                          {String(grp().items.length)}
                        </NextText>
                      </NextChromeText>
                    </View>

                    <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                      <View
                        role="button"
                        accessibilityLabel={text("nextNewTask")}
                        onPress={() => props.onCreateInGroup(grp().glyph)}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          width: smallIconBtnSize,
                          height: smallIconBtnSize,
                          borderRadius: radius.md,
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="plus" sm />
                      </View>
                    </View>
                  </View>

                  {/* Elevated Card Container with Borderless Tonal Rows */}
                  <If when={!folded()}>
                    <View
                      style={{
                        ...nextElevation(c()).cardStyle,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[1],
                      }}
                    >
                      <Each of={grp().items} key={(t) => t.id}>
                        {(t) => {
                          const active = () => props.selectedTaskId === t().id;
                          const execId = () => taskExecutorId(t());
                          const ownerName = () =>
                            execId()
                              ? (host.agent(execId())?.name ?? execId()!)
                              : text("nextUnassigned");
                          const run = () => taskRunTag(t());
                          const inParentGroup = () =>
                            grp().key.startsWith("p:") && !!t().parentId;
                          const step = () => stepOf(t(), props.allTasks);
                          const wait = () => taskWaitingLabel(t());
                          const usage = () => formatTaskUsage(t());
                          const subLabel = () =>
                            t().subtasks?.total
                              ? `${text("nextSubtasks")} ${t().subtasks!.done}/${t().subtasks!.total}`
                              : "";
                          return (
                            <View
                              testID={`next-tasks-row-${t().id}`}
                              role="button"
                              accessibilityLabel={`#${t().number} ${t().title}`}
                              accessibilityState={{ selected: active() }}
                              onPress={() => props.onSelectTask(t().id)}
                              hoverStyle={{
                                backgroundColor: active()
                                  ? nextElevation(c()).cardActive
                                  : nextElevation(c()).cardHover,
                              }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                // On a phone the title has the first line to itself.
                                ...(isPhone()
                                  ? {
                                      flexWrap: "wrap" as const,
                                      paddingVertical: space[8],
                                    }
                                  : { height: taskRowHeight }),
                                paddingLeft: inParentGroup()
                                  ? space[8] + subtaskIndent
                                  : space[8],
                                paddingRight: space[8],
                                gap: space[8],
                                borderRadius: radius.lg,
                                backgroundColor: active()
                                  ? nextElevation(c()).cardActive
                                  : "transparent",
                                borderWidth: border.hair,
                                borderColor:
                                  active() && nextElevation(c()).isDark
                                    ? nextElevation(c()).cardBorder
                                    : "transparent",
                                cursor: "pointer",
                              }}
                            >
                              <NextChromeText>
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  mono
                                  lines={1}
                                  style={{
                                    minWidth: idColWidth,
                                    flexShrink: 0,
                                  }}
                                >
                                  {`#${t().number}`}
                                </NextText>

                                <TaskGlyph status={t().status} />

                                <NextText
                                  variant="small"
                                  weight={weight.medium}
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {t().title}
                                </NextText>

                                {/* A subtask in its parent's group: its step, as the plan says it */}
                                <If when={inParentGroup() && step()}>
                                  {(current) => (
                                    <View
                                      style={{
                                        paddingVertical: space[1],
                                        paddingHorizontal: space[8],
                                        borderRadius: radius.md,
                                        ...nextElevation(c()).surfaceStyle,
                                        flexShrink: 0,
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        tone="mutedInk"
                                        mono
                                      >
                                        {uiText("step", { value1: current() })}
                                      </NextText>
                                    </View>
                                  )}
                                </If>

                                <View
                                  style={{
                                    ...row,
                                    gap: space[8],
                                    flexShrink: 0,
                                    ...(isPhone()
                                      ? {
                                          width: "100%",
                                          paddingLeft: idColWidth + space[8],
                                        }
                                      : {}),
                                  }}
                                >
                                  <If when={props.showProps.run ? run() : null}>
                                    {(tag) => (
                                      <RunTagBadge
                                        label={tag().label}
                                        tone={tag().tone}
                                      />
                                    )}
                                  </If>

                                  <If when={subLabel()}>
                                    {(sub) => (
                                      <View
                                        style={{
                                          paddingVertical: space[1],
                                          paddingHorizontal: space[8],
                                          borderRadius: radius.md,
                                          ...nextElevation(c()).surfaceStyle,
                                        }}
                                      >
                                        <NextText
                                          variant="caption"
                                          tone="muted"
                                          mono
                                        >
                                          {sub()}
                                        </NextText>
                                      </View>
                                    )}
                                  </If>

                                  <If when={wait()}>
                                    {(w) => (
                                      <View
                                        style={{
                                          paddingVertical: space[1],
                                          paddingHorizontal: space[8],
                                          borderRadius: radius.md,
                                          ...nextElevation(c()).surfaceStyle,
                                        }}
                                      >
                                        <NextText
                                          variant="caption"
                                          tone="muted"
                                          mono
                                        >
                                          {w()}
                                        </NextText>
                                      </View>
                                    )}
                                  </If>

                                  <If when={props.showProps.usage && usage()}>
                                    {(shown) => (
                                      <View
                                        tooltip={nextLinesTooltip(
                                          taskUsageHintLines(
                                            taskUsageBrief(t())?.brief,
                                          ),
                                        )}
                                      >
                                        <NextText
                                          variant="caption"
                                          tone="faint"
                                          mono
                                        >
                                          {shown()}
                                        </NextText>
                                      </View>
                                    )}
                                  </If>

                                  <View
                                    style={{
                                      ...row,
                                      gap: space[4],
                                      ...(isPhone()
                                        ? { flex: 1 }
                                        : {
                                            width: ownerColWidth,
                                            flexShrink: 0,
                                          }),
                                      minWidth: 0,
                                      overflow: "hidden",
                                    }}
                                  >
                                    <If when={execId()}>
                                      {(aid) => (
                                        <WinkfoldAvatar
                                          id={aid()}
                                          size={avatar.sm}
                                          shape="circle"
                                        />
                                      )}
                                    </If>
                                    <NextText
                                      variant="caption"
                                      tone="muted"
                                      lines={1}
                                      style={{ flex: 1, minWidth: 0 }}
                                    >
                                      {ownerName()}
                                    </NextText>
                                  </View>

                                  <If when={props.showProps.time}>
                                    <NextText
                                      variant="caption"
                                      tone="faint"
                                      mono
                                      lines={1}
                                      style={{
                                        minWidth: isPhone()
                                          ? phoneTimeColWidth
                                          : timeColWidth,
                                        textAlign: "right",
                                        flexShrink: 0,
                                      }}
                                    >
                                      {taskCompactTime(t())}
                                    </NextText>
                                  </If>
                                </View>
                              </NextChromeText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </NextScroll>
  );
}
