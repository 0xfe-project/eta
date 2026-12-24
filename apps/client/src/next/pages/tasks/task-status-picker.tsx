import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { taskStatusLabel } from "../../../shared/chat-helpers";
import { reachableStatuses } from "../../../shared/task-facts";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextChromeText,
  NextPopover,
  NextText,
  TaskGlyph,
} from "../../ui";

const minPopoverWidth = 176;

export interface NextTaskStatusPickerProps {
  status: BoardTaskStatus;
  /** Its subtasks, when it has any: they decide its status. */
  subtasks: BoardTaskView["subtasks"];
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
}

/**
 * Shared task status selector popover reused across Detail Pane, Detail Modal, and Chat Docked Detail.
 * Each option says what moving there does under its name; Blocked and Cancelled, the two that stop
 * work, come after a rule.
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
            activeStyle={
              props.disabled ? undefined : { opacity: opacity.hover }
            }
            focusVisibleStyle={focusRing(c())}
            style={triggerStyle()}
          >
            <NextChromeText>
              <If when={variant() !== "inline"}>
                <TaskGlyph status={props.status} />
              </If>
              <NextText variant="caption" weight={weight.medium}>
                {taskStatusLabel(props.status)}
              </NextText>
              <KubaiIcon name="down" sm tone="faint" />
            </NextChromeText>
          </View>
        }
      >
        <View testID={props.popoverTestID} style={{ gap: space[2] }}>
          <Each of={reachableStatuses(props)}>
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
                    <NextChromeText>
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
                    </NextChromeText>
                  </View>
                </>
              );
            }}
          </Each>
        </View>
      </NextPopover>
    </View>
  );
}
