import type { BoardTaskStatus } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { taskStatusLabel } from "../../../shared/chat-helpers";
import { ALL_TASK_STATUSES, taskStatusHint } from "../../../shared/task-facts";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextPopover, NextText, TaskGlyph } from "../../ui";

const minPopoverWidth = 176;

export interface NextTaskStatusPickerProps {
  status: BoardTaskStatus;
  onSelectStatus: (status: BoardTaskStatus) => unknown;
  buttonTestID: string;
  popoverTestID?: string;
  optionTestIdPrefix: string;
  /** `"inline"` (detail pane compact), `"card"` (chat docked header), or `"pill"` (detail modal). */
  variant?: "inline" | "card" | "pill";
  disabled?: boolean;
  /**
   * The tasks waiting for this one, which cancelling it would block: the cancelled option's
   * hint names them.
   */
  waitingCount?: number;
  /** Why the last change failed, said under the trigger until the menu opens again. */
  errorText?: string;
  /** Posts the failed change again. */
  onRetry?: () => void;
}

/**
 * Shared task status selector popover reused across Detail Pane, Detail Modal, and Chat Docked Detail.
 * Each option says what moving there does under its name; Blocked and Cancelled, the two that stop
 * work, come after a rule. A change that fails rolls back (the caller's optimistic update) and is
 * said under the trigger, with a Retry.
 */
export function NextTaskStatusPicker(props: NextTaskStatusPickerProps) {
  const c = colors();
  const el = () => nextElevation(c());
  const open = signal(false);

  const variant = () => props.variant ?? "card";

  const triggerStyle = () => {
    const v = variant();
    if (v === "inline") {
      return {
        ...row,
        gap: space[2],
        paddingVertical: space[2],
        paddingHorizontal: space[4],
        borderRadius: radius.md,
        cursor: props.disabled ? "default" : "pointer",
      } as const;
    }
    if (v === "pill") {
      return {
        ...row,
        gap: space[4],
        height: control.md,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        ...el().surfaceStyle,
        cursor: props.disabled ? "default" : "pointer",
      } as const;
    }
    return {
      ...row,
      gap: space[4],
      height: control.sm,
      paddingHorizontal: space[8],
      borderRadius: radius.md,
      ...el().cardStyle,
      cursor: props.disabled ? "default" : "pointer",
    } as const;
  };

  return (
    <View style={{ gap: space[4], minWidth: 0, flexShrink: 1 }}>
      <NextPopover
        open={open()}
        onOpenChange={(next) => {
          if (!props.disabled) open.set(next);
        }}
        popupStyle={{ padding: space[4], minWidth: minPopoverWidth }}
        trigger={
          <View
            testID={props.buttonTestID}
            role="button"
            accessibilityLabel={taskStatusLabel(props.status)}
            accessibilityState={{
              expanded: open(),
              disabled: Boolean(props.disabled),
            }}
            hoverStyle={
              props.disabled
                ? undefined
                : {
                    backgroundColor:
                      variant() === "inline"
                        ? c().selectedSoft
                        : el().cardHover,
                  }
            }
            focusVisibleStyle={focusRing(c())}
            style={triggerStyle()}
          >
            <If when={variant() !== "inline"}>
              <TaskGlyph status={props.status} />
            </If>
            <NextText variant="caption" weight={weight.medium}>
              {taskStatusLabel(props.status)}
            </NextText>
            <KubaiIcon name="down" sm tone="faint" />
          </View>
        }
      >
        <View testID={props.popoverTestID} style={{ gap: space[2] }}>
          <Each of={ALL_TASK_STATUSES}>
            {(st) => {
              const active = () => props.status === st();
              return (
                <>
                  {/* Blocked (and Cancelled after it) stop work: set off by a rule */}
                  <If when={st() === "blocked"}>
                    <View
                      style={{
                        height: 1,
                        marginVertical: space[2],
                        backgroundColor: c().border,
                      }}
                    />
                  </If>
                  <View
                    testID={`${props.optionTestIdPrefix}${st()}`}
                    role="button"
                    accessibilityState={{ selected: active() }}
                    onPress={() => {
                      open.set(false);
                      void props.onSelectStatus(st());
                    }}
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      gap: space[2],
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      backgroundColor: active()
                        ? el().cardActive
                        : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                      }}
                    >
                      <View style={{ ...row, gap: space[8] }}>
                        <TaskGlyph status={st()} />
                        <NextText
                          variant="small"
                          tone={active() ? "ink" : "mutedInk"}
                          weight={active() ? weight.strong : weight.regular}
                        >
                          {taskStatusLabel(st())}
                        </NextText>
                      </View>
                      <If when={active()}>
                        <KubaiIcon name="check" sm />
                      </If>
                    </View>
                    <NextText variant="caption" tone="muted" lines={2}>
                      {taskStatusHint(st(), props.waitingCount ?? 0)}
                    </NextText>
                  </View>
                </>
              );
            }}
          </Each>
        </View>
      </NextPopover>

      <If when={props.errorText}>
        {(message) => (
          <View
            testID={`${props.buttonTestID}-error`}
            style={{ ...row, gap: space[4], maxWidth: minPopoverWidth + 64 }}
          >
            <NextText
              variant="caption"
              tone="red"
              lines={2}
              style={{ flex: 1 }}
            >
              {message()}
            </NextText>
            <If when={props.onRetry}>
              {(retry) => (
                <View
                  role="button"
                  accessibilityLabel={uiText("retry")}
                  onPress={retry()}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    paddingVertical: space[2],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                    flexShrink: 0,
                  }}
                >
                  <NextText variant="caption" tone="red" weight={weight.medium}>
                    {uiText("retry")}
                  </NextText>
                </View>
              )}
            </If>
          </View>
        )}
      </If>
    </View>
  );
}
