import type {
  PipelineSpineVM,
  SpineStepVM,
} from "../../../shared/routines/spine";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import {
  colors,
  focusRing,
  nextElevation,
  nextIconHues,
  row,
} from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextChromeText, NextText } from "../../ui";
import { NextProcessModal } from "../chat/process-modal";
import { AutoButton } from "./automations-controls";

// design-value: Prototype v5 .spine-step / .gate-stop indent is 28px
const spineIndentWidth = 28;
// design-value: Prototype v5 .spine-icon box is 18x18px centered on left: 8px vertical connector
const spineIconBoxSize = 18;
// design-value: Prototype v5 .spine-icon top offset is 9px (centers 18px icon in 36px .spine-head)
const spineIconTopOffset = 9;
// design-value: Prototype v5 .spine-icon glyph size is 15px
const spineIconGlyphSize = 15;
// design-value: Prototype v5 .spine-head height is 36px
const spineHeadHeight = 36;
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
 * Borderless tonal Pipeline Spine matching Prototype v5 (`5767ed2e-8b17-4073-9a65-536d4823e5aa` v5):
 * - 1px solid / dashed vertical connector on `left: 8px`
 * - 36px `.spine-head` button
 * - Open step uses tonal `recessed` background with zero outer border
 * - Amber `.gate-stop` banner on short-circuited guards
 * - `"Inspect session"` trigger opening `NextProcessModal` (`followSession`)
 */
export function PipelineSpine(props: {
  spine: PipelineSpineVM;
  testID?: string;
  idPrefix?: string;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const hues = () => nextIconHues(el().isDark);

  const openOverrides = signal<Record<string, boolean>>({});
  const inspectingStep = signal<SpineStepVM | null>(null);

  const prefix = () => props.idPrefix ?? "next-auto-spine";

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

  const stepIconColor = (step: SpineStepVM): string => {
    if (step.status === "failed") return c().red;
    if (step.status === "running") return c().blue;
    if (step.iconTone === "violet") return hues().violet;
    return hues().darkSlate;
  };

  return (
    <If when={props.spine.items.length > 0}>
      <View
        testID={props.testID ?? "next-auto-spine"}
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
                      <KubaiIcon
                        name={step().icon}
                        size={spineIconGlyphSize}
                        color={stepIconColor(step())}
                      />
                    </View>

                    <View
                      style={{
                        borderRadius: radius.lg,
                        borderCurve: "continuous",
                        backgroundColor: open() ? el().recessed : "transparent",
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
                          height: spineHeadHeight,
                          paddingHorizontal: spineHeadPadX,
                          justifyContent: "space-between",
                          gap: space[12],
                          borderRadius: radius.lg,
                          cursor: step().expandable ? "pointer" : "default",
                        }}
                      >
                        <NextChromeText>
                          <NextText
                            variant="small"
                            tone="ink"
                            weight={weight.medium}
                            lines={1}
                            style={{ flex: 1, minWidth: 0 }}
                          >
                            {step().title}
                          </NextText>
                          <View
                            style={{
                              ...row,
                              gap: space[4],
                              flexShrink: 0,
                              opacity:
                                step().status === "skipped" ? opacity.muted : 1,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone={
                                step().status === "failed" ? "red" : "muted"
                              }
                              mono
                              tabular
                              lines={1}
                            >
                              {step().durationLabel}
                            </NextText>
                            <If when={step().expandable}>
                              <KubaiIcon
                                name={open() ? "down" : "right"}
                                size={spineChevronSize}
                                tone="muted"
                              />
                            </If>
                          </View>
                        </NextChromeText>
                      </View>

                      <If when={open()}>
                        <View
                          testID={`${prefix()}-body-${step().id}`}
                          style={{
                            paddingTop: space[2],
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
                                  <NextText
                                    variant="caption"
                                    tone="mutedInk"
                                    mono
                                  >
                                    {cmd().line}
                                  </NextText>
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
                                  borderRadius: radius.md,
                                  backgroundColor: c().canvas,
                                }}
                              >
                                <NextText variant="caption" tone="ink" mono>
                                  {preview()}
                                </NextText>
                              </View>
                            )}
                          </If>

                          <If when={step().error}>
                            {(err) => (
                              <View
                                style={{
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[12],
                                  borderRadius: radius.md,
                                  backgroundColor: c().canvas,
                                }}
                              >
                                <NextText variant="caption" tone="red" mono>
                                  {err()}
                                </NextText>
                              </View>
                            )}
                          </If>

                          <If when={step().skippedNote}>
                            {(note) => (
                              <NextText variant="caption" tone="muted" mono>
                                {note()}
                              </NextText>
                            )}
                          </If>

                          <If when={step().sessionId}>
                            <View style={{ ...row, paddingTop: space[2] }}>
                              <AutoButton
                                testID={`${prefix()}-session-${step().id}`}
                                variant="secondary"
                                compact
                                icon="external"
                                label={
                                  step().status === "running"
                                    ? uiText("autoInspectLiveSession")
                                    : uiText("autoInspectSession")
                                }
                                onPress={() => inspectingStep.set(step())}
                              />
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
                    <NextText
                      variant="small"
                      tone="warning"
                      weight={weight.medium}
                    >
                      {stop().reason}
                    </NextText>
                  </View>
                );
              })()}
            </If>
          )}
        </Each>

        <If when={inspectingStep()}>
          {(step) => (
            <NextProcessModal
              session={step().sessionId}
              senderName={resolveStepAgentName(host, step())}
              avatarSeed={resolveAgentAvatarSeed(
                host,
                step().agentId ?? undefined,
              )}
              onClose={() => inspectingStep.set(null)}
            />
          )}
        </If>
      </View>
    </If>
  );
}
