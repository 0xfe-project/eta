import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type {
  TaskBoardColumn,
  TaskDisplayProps,
} from "../../../shared/task-facts";
import { Scroll, View } from "nsh";
import { useText } from "../../../i18n";
import { taskExecutorId } from "../../../shared/chat-helpers";
import { nextTransition } from "../../../shared/motion";
import {
  formatTaskUsage,
  taskCompactTime,
  taskRunTag,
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
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const laneWidth = 272;
// design-value: concept v73 .ln-board-scroll gap is 10px
const laneGap = 10;
// design-value: concept v73 lane header add icon-btn is 22px
const smallIconBtnSize = 22;

function BoardCard(props: {
  task: BoardTaskView;
  active: boolean;
  showProps: TaskDisplayProps;
  onSelect: () => void;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());

  const execId = () => taskExecutorId(props.task);
  const run = () => taskRunTag(props.task);
  const wait = () => taskWaitingLabel(props.task);
  const usage = () => formatTaskUsage(props.task);
  const subLabel = () =>
    props.task.subtasks?.total
      ? `${text("nextSubtasks")} ${props.task.subtasks.done}/${props.task.subtasks.total}`
      : "";

  return (
    <View
      testID={`next-board-card-${props.task.id}`}
      role="button"
      accessibilityLabel={`#${props.task.number} ${props.task.title}`}
      accessibilityState={{ selected: props.active }}
      onPress={props.onSelect}
      hoverStyle={{
        backgroundColor: el().isDark ? el().cardHover : c().canvas,
        ...(el().isDark ? { borderColor: el().cardBorderHover } : {}),
        boxShadow: [...el().shadow.float],
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: "100%",
        backgroundColor: el().card,
        borderRadius: radius.lg,
        paddingVertical: space[12],
        paddingHorizontal: space[12],
        gap: space[8],
        borderWidth: border.hair,
        borderColor: props.active
          ? el().isDark
            ? el().cardBorderHover
            : c().strong
          : el().cardBorder,
        boxShadow: props.active ? [...el().shadow.float] : [...el().shadow.btn],
        ...nextTransition("hover"),
        cursor: "pointer",
      }}
    >
      {/* Top row: #number + assignee avatar */}
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <NextText variant="caption" tone="muted" mono>
          {`#${props.task.number}`}
        </NextText>
        <If when={execId()}>
          {(aid) => (
            <WinkfoldAvatar id={aid()} size={avatar.sm} shape="circle" />
          )}
        </If>
      </View>

      {/* Title (2 lines max) */}
      <NextText variant="small" weight={weight.medium} lines={2}>
        {props.task.title}
      </NextText>

      {/* Optional Run tag */}
      <If when={props.showProps.run ? run() : null}>
        {(tag) => (
          <View style={{ ...row }}>
            <View
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor:
                  tag().tone === "live"
                    ? c().greenFill
                    : tag().tone === "wait"
                      ? c().warningFill
                      : c().redFill,
              }}
            >
              <NextText
                variant="caption"
                tone={
                  tag().tone === "live"
                    ? "green"
                    : tag().tone === "wait"
                      ? "warningInk"
                      : "red"
                }
                weight={weight.medium}
              >
                {tag().label}
              </NextText>
            </View>
          </View>
        )}
      </If>

      {/* Footer: subtasks / waiting / usage on left, time on right */}
      <View style={{ ...row, justifyContent: "space-between", gap: space[8] }}>
        <View style={{ ...row, gap: space[4] }}>
          <If when={subLabel()}>
            {(sub) => (
              <View
                style={{
                  paddingVertical: space[1],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: el().isDark
                    ? el().cardActive
                    : el().recessed,
                }}
              >
                <NextText variant="caption" tone="muted" mono>
                  {sub()}
                </NextText>
              </View>
            )}
          </If>
          <If when={!subLabel() && wait()}>
            <View
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                backgroundColor: el().isDark ? el().cardActive : el().recessed,
              }}
            >
              <NextText variant="caption" tone="muted" mono>
                {wait()!}
              </NextText>
            </View>
          </If>
          <If when={!subLabel() && !wait() && props.showProps.usage && usage()}>
            <NextText variant="caption" tone="faint" mono>
              {usage()}
            </NextText>
          </If>
        </View>

        <If when={props.showProps.time}>
          <NextText variant="caption" tone="faint" mono>
            {taskCompactTime(props.task)}
          </NextText>
        </If>
      </View>
    </View>
  );
}

/**
 * Kanban Board view matching concept v73:
 * - `surface` lanes (272px wide) with uniform `canvas` cards
 * - Selected card has `1px var(--strong)` border + `--sh-float`
 */
export function NextTasksBoard(props: {
  columns: TaskBoardColumn[];
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  showProps: TaskDisplayProps;
  onCreateInLane: (status: BoardTaskStatus) => void;
}) {
  const c = colors();
  const text = useText();

  return (
    <Scroll
      testID="next-tasks-board"
      horizontal
      scrollbar={false}
      style={{
        ...grow,
        backgroundColor: c().canvas,
      }}
      contentStyle={{
        ...row,
        alignItems: "flex-start",
        gap: laneGap,
        paddingTop: space[8],
        paddingHorizontal: space[16],
        paddingBottom: space[16],
      }}
    >
      <Each of={props.columns} key={(col) => col.key}>
        {(col) => (
          <View
            testID={`next-board-col-${col().key}`}
            style={{
              width: laneWidth,
              flexShrink: 0,
              maxHeight: "100%",
              ...nextElevation(c()).surfaceStyle,
              borderRadius: radius.lg,
              padding: space[8],
              gap: space[8],
            }}
          >
            {/* Lane Header */}
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                paddingHorizontal: space[4],
                paddingVertical: space[2],
                flexShrink: 0,
              }}
            >
              <View style={{ ...row, gap: space[8] }}>
                <TaskGlyph status={col().key} />
                <NextText
                  variant="small"
                  tone="mutedInk"
                  weight={weight.strong}
                >
                  {col().label}
                </NextText>
                <NextText variant="caption" tone="faint" mono>
                  {String(col().items.length)}
                </NextText>
              </View>
              <View
                role="button"
                accessibilityLabel={text("nextNewTask")}
                onPress={() => props.onCreateInLane(col().key)}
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

            {/* Lane Cards */}
            <NextScroll
              style={{
                flexShrink: 1,
                minHeight: 0,
                marginHorizontal: -space[8],
              }}
              scrollbar={false}
            >
              <View
                style={{
                  gap: space[8],
                  paddingHorizontal: space[8],
                  paddingTop: space[2],
                  paddingBottom: space[4],
                }}
              >
                <Each of={col().items} key={(t) => t.id}>
                  {(t) => (
                    <BoardCard
                      task={t()}
                      active={props.selectedTaskId === t().id}
                      showProps={props.showProps}
                      onSelect={() => props.onSelectTask(t().id)}
                    />
                  )}
                </Each>
              </View>
            </NextScroll>
          </View>
        )}
      </Each>
    </Scroll>
  );
}
