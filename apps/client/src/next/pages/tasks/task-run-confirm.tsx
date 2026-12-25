import { cleanup, computed, effect, signal, View } from "nsh";
import { uiText } from "../../../i18n";
import {
  isPrimaryTaskRunConfirmHost,
  pendingTaskRunConfirm,
  registerTaskRunConfirmHost,
  resolveTaskRunConfirm,
  taskMoveCauseKey,
} from "../../../shared/task-run-confirm";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";

const confirmModalWidth = 440;
const radioOuterSize = space[16];
const radioInnerSize = space[8];

/**
 * Shared confirmation modal for ambiguous/run-stopping task moves (`tasks.moveAnswer`)
 * and destructive task reruns across Tasks, Board, Inbox, and Chat Tasks surfaces.
 */
export function NextTaskRunConfirm() {
  const c = colors();
  const el = () => nextElevation(c());
  const reg = registerTaskRunConfirmHost();
  cleanup(reg.dispose);

  const selectedKey = signal<"start" | "only" | "keep" | "stop" | undefined>(
    undefined,
  );

  effect(() => {
    const req = pendingTaskRunConfirm();
    if (req?.kind === "move") {
      selectedKey.set(req.options[0]?.key);
    } else {
      selectedKey.set(undefined);
    }
  });

  const activeRequest = computed(() =>
    isPrimaryTaskRunConfirmHost(reg.token) ? pendingTaskRunConfirm() : null,
  );

  const cancel = () => {
    resolveTaskRunConfirm({ confirmed: false, choices: {} });
  };

  return (
    <If when={activeRequest()}>
      {(reqAccessor) => {
        const req = () => reqAccessor();
        const isMove = () => req().kind === "move";
        const moveReq = () => {
          const current = req();
          return current.kind === "move" ? current : null;
        };

        const title = () => {
          const m = moveReq();
          if (m) {
            return uiText("moveTaskTitle", {
              number: m.task.number,
              status: m.targetStatusLabel,
            });
          }
          return uiText("rerunTitle", { number: req().task.number });
        };

        const submitLabel = () => {
          const m = moveReq();
          if (m) {
            return m.answer.stopsRuns
              ? uiText("moveAndStop")
              : uiText("moveTaskConfirm");
          }
          return uiText("rerun");
        };

        const submitMove = () => {
          const m = moveReq();
          if (!m) {
            resolveTaskRunConfirm({ confirmed: true, choices: {} });
            return;
          }
          const chosen = m.options.find((opt) => opt.key === selectedKey());
          resolveTaskRunConfirm({
            confirmed: true,
            choices: chosen?.choices ?? {},
          });
        };

        const optionTitle = (
          key: "start" | "only" | "keep" | "stop",
          agent: string,
          continues?: boolean,
        ) => {
          switch (key) {
            case "start":
              return continues
                ? uiText("moveContinueRun", { agent })
                : uiText("moveStartRun", { agent });
            case "only":
              return uiText("moveOnlyStatus");
            case "keep":
              return uiText("moveKeepRun");
            case "stop":
              return uiText("moveStopRun");
          }
        };

        const optionDetail = (
          key: "start" | "only" | "keep" | "stop",
          agent: string,
          continues?: boolean,
        ) => {
          switch (key) {
            case "start":
              return continues
                ? uiText("moveContinueRunDetail")
                : uiText("moveStartRunDetail", { agent });
            case "only":
              return uiText("moveOnlyStatusDetail", { agent });
            case "keep":
              return uiText("moveKeepRunDetail");
            case "stop":
              return uiText("moveStopRunDetail");
          }
        };

        return (
          <Modal
            testID={req().testID ?? "next-task-run-confirm-modal"}
            title={title()}
            width={confirmModalWidth}
            onClose={cancel}
            footer={
              <View
                style={{ ...row, justifyContent: "flex-end", gap: space[8] }}
              >
                <View
                  testID="next-run-confirm-cancel"
                  role="button"
                  accessibilityLabel={uiText("cancel")}
                  onPress={cancel}
                  hoverStyle={{ backgroundColor: el().cardHover }}
                  activeStyle={{
                    backgroundColor: el().cardHover,
                    opacity: opacity.hover,
                  }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    ...el().cardGhostStyle,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" tone="ink" weight={weight.medium}>
                    {uiText("cancel")}
                  </NextText>
                </View>
                <View
                  testID={req().submitTestID ?? "next-task-run-confirm-submit"}
                  role="button"
                  accessibilityLabel={submitLabel()}
                  onPress={submitMove}
                  hoverStyle={{ opacity: opacity.hover }}
                  activeStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor:
                      moveReq()?.answer.stopsRuns || !isMove()
                        ? c().red
                        : c().button,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {submitLabel()}
                  </NextText>
                </View>
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <If
                when={moveReq()}
                else={
                  <NextText variant="body" tone="mutedInk">
                    {uiText("rerunBody", { agent: req().executorName })}
                  </NextText>
                }
              >
                {(m) => (
                  <View style={{ gap: space[12] }}>
                    <If
                      when={
                        m().answer.stopsRuns && m().answer.causes.length > 0
                      }
                    >
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        weight={weight.medium}
                      >
                        {uiText("moveStops")}
                      </NextText>
                    </If>
                    <If when={m().answer.causes.length > 0}>
                      <View style={{ gap: space[4] }}>
                        <Each of={m().answer.causes} key={(cause) => cause}>
                          {(cause) => (
                            <NextText variant="body" tone="mutedInk">
                              {uiText(taskMoveCauseKey(cause()), {
                                agent: m().executorName,
                              })}
                            </NextText>
                          )}
                        </Each>
                      </View>
                    </If>
                    <If when={m().options.length > 0}>
                      <View style={{ gap: space[8] }}>
                        <Each of={m().options} key={(opt) => opt.key}>
                          {(opt) => {
                            const selected = () => selectedKey() === opt().key;
                            return (
                              <View
                                testID={`next-run-confirm-opt-${opt().key}`}
                                role="radio"
                                accessibilityLabel={optionTitle(
                                  opt().key,
                                  m().executorName,
                                  opt().continuesRun,
                                )}
                                accessibilityState={{ selected: selected() }}
                                onPress={() => selectedKey.set(opt().key)}
                                hoverStyle={{ backgroundColor: el().cardHover }}
                                activeStyle={{
                                  backgroundColor: el().cardHover,
                                  opacity: opacity.hover,
                                }}
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  ...row,
                                  alignItems: "flex-start",
                                  gap: space[12],
                                  padding: space[12],
                                  borderRadius: radius.md,
                                  borderWidth: border.hair,
                                  borderStyle: "solid",
                                  borderColor: selected()
                                    ? c().ink
                                    : c().border,
                                  backgroundColor: selected()
                                    ? el().cardActive
                                    : el().card,
                                  cursor: "pointer",
                                }}
                              >
                                <View
                                  style={{
                                    width: radioOuterSize,
                                    height: radioOuterSize,
                                    borderRadius: radius.pill,
                                    borderWidth: border.hair,
                                    borderStyle: "solid",
                                    borderColor: selected()
                                      ? c().ink
                                      : c().mutedInk,
                                    alignItems: "center",
                                    justifyContent: "center",
                                    marginTop: space[2],
                                    flexShrink: 0,
                                  }}
                                >
                                  <If when={selected()}>
                                    <View
                                      style={{
                                        width: radioInnerSize,
                                        height: radioInnerSize,
                                        borderRadius: radius.pill,
                                        backgroundColor: c().ink,
                                      }}
                                    />
                                  </If>
                                </View>
                                <View style={{ flex: 1, gap: space[2] }}>
                                  <NextText
                                    variant="small"
                                    tone="ink"
                                    weight={weight.strong}
                                  >
                                    {optionTitle(
                                      opt().key,
                                      m().executorName,
                                      opt().continuesRun,
                                    )}
                                  </NextText>
                                  <NextText variant="caption" tone="muted">
                                    {optionDetail(
                                      opt().key,
                                      m().executorName,
                                      opt().continuesRun,
                                    )}
                                  </NextText>
                                </View>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </If>
                  </View>
                )}
              </If>
            </View>
          </Modal>
        );
      }}
    </If>
  );
}
