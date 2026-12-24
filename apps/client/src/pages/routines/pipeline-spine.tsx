import type { PipelineSpineVM, SpineStepVM } from "../../shared/routines/spine";
import { signal, View } from "nsh";
import {
  ChromeText,
  colors,
  focusRing,
  Label,
  row,
  sizes,
} from "../../components";
import { border, control, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { MemberRun } from "../chat/run/member-run";
import { RunPanel } from "../chat/run/run-panel";
import { MonoKubaiIcon } from "./mono-kubai-icon";

// design-value: Prototype v5 .spine-step / .gate-stop indent is 28px
const spineIndentWidth = 28;
// design-value: Prototype v5 .spine-icon box is 18x18px centered on left: 8px vertical connector
const spineIconBoxSize = 18;
// design-value: Prototype v5 .spine-icon top offset is 9px (centers 18px icon in 36px .spine-head)
const spineIconTopOffset = 9;
// design-value: Prototype v5 .spine-icon glyph size is 15px
const spineIconGlyphSize = 15;
// design-value: Prototype v5 .spine-head horizontal padding is 10px
const spineHeadPadX = 10;
// design-value: Prototype v5 .spine-step::before connector starts at top: 26px
const spineConnectorTop = 26;
// design-value: Prototype v5 .spine-step::before extends 6px below to bridge gap: 4px between steps
const spineConnectorBottom = -6;
// design-value: Prototype v5 .gate-stop::before top/bottom offsets bridge surrounding spine connectors
const gateStopConnectorTop = -2;
const gateStopConnectorBottom = -4;
// design-value: Prototype v5 .spine-step.skipped opacity is 0.5
const skippedOpacity = 0.5;
// design-value: Prototype v5 chevron glyph in .spine-right is 13px
const spineChevronSize = 13;

function resolveStepAgentName(
  host: ReturnType<typeof useHost>,
  step: SpineStepVM,
): string {
  if (step.agentId) {
    const found = host.agent(step.agentId);
    if (found?.name) return found.name;
  }
  const head = step.title.split("·")[0]?.trim();
  return head || "Captain";
}

/**
 * Minimalist Legacy Pipeline Spine matching Prototype v5 `[data-ui="minimalist"]`:
 * - 1px solid / dashed vertical connector on `left: 8px`
 * - 36px `.spine-head` button
 * - Collapsed rows borderless; open `.spine-row.open` adds `1px solid border` with `0px` sharp corners
 * - Zero drop shadows, weights `400` and `600` only
 * - `"Inspect session"` opens Legacy `RunPanel` + `MemberRun` (`followSession`)
 */
export function PipelineSpine(props: {
  spine: PipelineSpineVM;
  phone?: boolean;
  testID?: string;
  idPrefix?: string;
}) {
  const host = useHost();
  const c = colors();

  const openOverrides = signal<Record<string, boolean>>({});
  const inspectingStep = signal<SpineStepVM | null>(null);

  const prefix = () => props.idPrefix ?? "legacy-routine-spine";

  const isStepOpen = (step: SpineStepVM): boolean => {
    const override = openOverrides()[step.id];
    return override !== undefined ? override : step.defaultExpanded;
  };

  const toggleStep = (step: SpineStepVM) => {
    if (!step.expandable) return;
    openOverrides.set({
      ...openOverrides(),
      [step.id]: !isStepOpen(step),
    });
  };

  const stepIconTone = (step: SpineStepVM) => {
    if (step.status === "failed") return "red" as const;
    if (step.status === "running") return "blue" as const;
    if (step.iconTone === "violet") return "ink" as const;
    return "mutedInk" as const;
  };

  return (
    <If when={props.spine.items.length > 0}>
      <View
        testID={props.testID ?? "legacy-routine-spine"}
        style={{ gap: space[4], width: "100%" }}
      >
        <Each
          of={props.spine.items}
          key={(item) => (item.type === "step" ? item.step.id : item.id)}
        >
          {(item) => (
            <If
              when={item().type === "gate-stop"}
              else={(() => {
                const entry = () =>
                  item() as {
                    type: "step";
                    step: SpineStepVM;
                    hasConnector: boolean;
                  };
                const step = () => entry().step;
                const open = () => isStepOpen(step());
                return (
                  <View
                    testID={`${prefix()}-item-${step().id}`}
                    style={{
                      position: "relative",
                      paddingLeft: spineIndentWidth,
                      opacity: step().status === "skipped" ? skippedOpacity : 1,
                    }}
                  >
                    <If when={entry().hasConnector}>
                      <View
                        style={{
                          position: "absolute",
                          left: space[8],
                          top: spineConnectorTop,
                          bottom: spineConnectorBottom,
                          width: border.hair,
                          ...(step().dashedConnector
                            ? {
                                borderLeftWidth: border.hair,
                                borderLeftColor: c().border,
                                borderStyle: "dashed",
                              }
                            : { backgroundColor: c().border }),
                        }}
                      />
                    </If>

                    <View
                      style={{
                        position: "absolute",
                        left: 0,
                        top: spineIconTopOffset,
                        width: spineIconBoxSize,
                        height: spineIconBoxSize,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <MonoKubaiIcon
                        name={step().icon}
                        size={spineIconGlyphSize}
                        tone={stepIconTone(step())}
                      />
                    </View>

                    <View
                      style={{
                        borderWidth: open() ? border.hair : 0,
                        borderColor: open() ? c().border : "transparent",
                        backgroundColor: open() ? c().surface : "transparent",
                        overflow: "hidden",
                      }}
                    >
                      <View
                        testID={`${prefix()}-step-${step().id}`}
                        role="button"
                        accessibilityLabel={`${step().title} ${step().durationLabel}`}
                        accessibilityState={{ expanded: open() }}
                        onPress={() => toggleStep(step())}
                        hoverStyle={
                          step().expandable
                            ? { backgroundColor: c().selectedSoft }
                            : undefined
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          height: sizes.sectionHeader,
                          paddingHorizontal: spineHeadPadX,
                          justifyContent: "space-between",
                          gap: space[12],
                          cursor: step().expandable ? "pointer" : "default",
                        }}
                      >
                        <ChromeText>
                          <Label
                            variant="small"
                            tone="ink"
                            weight={open() ? weight.strong : weight.regular}
                            lines={1}
                            style={{ flex: 1, minWidth: 0 }}
                          >
                            {step().title}
                          </Label>
                          <View
                            style={{
                              ...row,
                              gap: space[4],
                              flexShrink: 0,
                            }}
                          >
                            <Label
                              variant="caption"
                              tone={
                                step().status === "failed" ? "red" : "muted"
                              }
                              mono
                              tabular
                              lines={1}
                            >
                              {step().durationLabel}
                            </Label>
                            <If when={step().expandable}>
                              <MonoKubaiIcon
                                name={open() ? "down" : "right"}
                                size={spineChevronSize}
                                tone="muted"
                              />
                            </If>
                          </View>
                        </ChromeText>
                      </View>

                      <If when={open()}>
                        <View
                          testID={`${prefix()}-body-${step().id}`}
                          style={{
                            paddingTop: space[4],
                            paddingHorizontal: space[12],
                            paddingBottom: space[12],
                            gap: space[8],
                          }}
                        >
                          <If when={step().commands.length > 0}>
                            <View style={{ gap: space[2] }}>
                              <Each
                                of={step().commands.map((line, idx) => ({
                                  line,
                                  idx,
                                }))}
                                key={(rowItem) =>
                                  `${step().id}-cmd-${rowItem.idx}`
                                }
                              >
                                {(cmd) => (
                                  <Label variant="caption" tone="mutedInk" mono>
                                    {cmd().line}
                                  </Label>
                                )}
                              </Each>
                            </View>
                          </If>

                          <If when={step().preview}>
                            {(preview) => (
                              <View
                                style={{
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[12],
                                  borderWidth: border.hair,
                                  borderColor: c().border,
                                  backgroundColor: c().canvas,
                                }}
                              >
                                <Label variant="caption" tone="ink" mono>
                                  {preview()}
                                </Label>
                              </View>
                            )}
                          </If>

                          <If when={step().error}>
                            {(err) => (
                              <View
                                style={{
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[12],
                                  borderWidth: border.hair,
                                  borderColor: c().red,
                                  backgroundColor: c().redFill,
                                }}
                              >
                                <Label variant="caption" tone="red" mono>
                                  {err()}
                                </Label>
                              </View>
                            )}
                          </If>

                          <If when={step().skippedNote}>
                            {(note) => (
                              <Label variant="caption" tone="muted" mono>
                                {note()}
                              </Label>
                            )}
                          </If>

                          <If when={step().sessionId}>
                            <View style={{ ...row, paddingTop: space[2] }}>
                              <View
                                testID={`${prefix()}-session-${step().id}`}
                                role="button"
                                accessibilityLabel={
                                  step().status === "running"
                                    ? uiText("autoInspectLiveSession")
                                    : uiText("autoInspectSession")
                                }
                                onPress={() => inspectingStep.set(step())}
                                hoverStyle={{ backgroundColor: c().selected }}
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  ...row,
                                  height: control.sm,
                                  paddingHorizontal: space[8],
                                  gap: space[4],
                                  borderWidth: border.hair,
                                  borderColor: c().strong,
                                  backgroundColor: c().canvas,
                                  cursor: "pointer",
                                }}
                              >
                                <ChromeText>
                                  <MonoKubaiIcon
                                    name="external"
                                    size={icon.sm}
                                    tone="ink"
                                  />
                                  <Label variant="caption" tone="ink">
                                    {step().status === "running"
                                      ? uiText("autoInspectLiveSession")
                                      : uiText("autoInspectSession")}
                                  </Label>
                                </ChromeText>
                              </View>
                            </View>
                          </If>
                        </View>
                      </If>
                    </View>
                  </View>
                );
              })()}
            >
              {(() => {
                const stop = () =>
                  item() as {
                    type: "gate-stop";
                    id: string;
                    reason: string;
                    hasConnector: boolean;
                  };
                return (
                  <View
                    testID={`${prefix()}-gate-stop`}
                    style={{
                      position: "relative",
                      paddingTop: space[2],
                      paddingBottom: space[4],
                      paddingLeft: spineIndentWidth,
                    }}
                  >
                    <If when={stop().hasConnector}>
                      <View
                        style={{
                          position: "absolute",
                          left: space[8],
                          top: gateStopConnectorTop,
                          bottom: gateStopConnectorBottom,
                          width: border.hair,
                          backgroundColor: c().border,
                        }}
                      />
                    </If>
                    <Label
                      variant="small"
                      tone="warning"
                      weight={weight.strong}
                    >
                      {stop().reason}
                    </Label>
                  </View>
                );
              })()}
            </If>
          )}
        </Each>

        <If when={inspectingStep()}>
          {(step) => (
            <RunPanel
              title={resolveStepAgentName(host, step())}
              phone={Boolean(props.phone)}
              onClose={() => inspectingStep.set(null)}
            >
              <MemberRun
                session={step().sessionId}
                agentId={step().agentId ?? ""}
                executorName={resolveStepAgentName(host, step())}
                phone={Boolean(props.phone)}
                onClose={() => inspectingStep.set(null)}
              />
            </RunPanel>
          )}
        </If>
      </View>
    </If>
  );
}
