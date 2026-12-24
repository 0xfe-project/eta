import type {
  AcpMachineList,
  BackgroundTaskView,
  ContextReading,
  LogBlock,
  MemberSpend,
  MemberView,
  SessionCompaction,
  StoredTask,
  TranscriptSection,
  ViewCore,
  ViewDiagnostics,
} from "@eta/client-contracts";
import type { ContextFoldItem } from "../../../shared/member-context";
import { displaySpend, logBlocks } from "@eta/client-contracts";
import {
  cleanup,
  Clipboard,
  computed,
  effect,
  signal,
  View,
  windowSize,
} from "nsh";
import { formatLocale, uiText, useText } from "../../../i18n";
import { follow, followSession, useHost } from "../../../services/host";
import { contextUsagePercent } from "../../../shared/chat-helpers";
import {
  contextSummaryLine,
  parseContextTools,
  parsePromptBlocks,
  resolveRuntimeLabel,
} from "../../../shared/member-context";
import { activeReply, memberStatus } from "../../../shared/member-status";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  BG_TASK_STATUS_KEYS,
  formatBackgroundElapsed,
} from "../../../shared/process-helpers";
import { transcriptTiming } from "../../../shared/run-timing";
import { useStopBackgroundTask } from "../../../shared/session-actions";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { showToast } from "../../../shared/toast-store";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextDetailSkeleton,
  NextPhonePage,
  NextText,
  SegControl,
  WinkfoldAvatar,
} from "../../ui";
import {
  NextRunTimingBar,
  NextTranscriptBlocks,
  processModalHeight,
  processModalWidth,
} from "./process-modal";

// design-value: header avatar (32px desktop, 24px phone) matches Next UI Inspect modal identity scale
const inspectAvatarSize = 32;
const inspectPhoneAvatarSize = 24;
const dotSize = 6;

/**
 * Full-parity Member Inspect dialog (`Trace` + `Context` segmented tabs):
 * - Trace tab: localized metrics, live background tasks with `sessions.stopTask` Stop control,
 *   steps checklist, proportional run timing bar, and full latest-run transcript with Expand/Collapse All.
 * - Context tab: compaction/window summary, system prompt blocks, and registered tools with Copy.
 */
export function MemberInspectModal(props: {
  member: MemberView;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();

  const tab = signal<"trace" | "context">("trace");
  const now = signal(Date.now());
  const expandAll = signal(false);
  const stepOpenMap = signal<Record<string, boolean>>({});
  const contextFoldOpen = signal<Record<string, boolean>>({});
  const copiedKey = signal("");
  const retryContextTick = signal(0);

  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copyTimer));

  const sessionId = () => props.member.sessionId ?? undefined;
  const stops = useStopBackgroundTask(sessionId);
  const sessionTarget = () =>
    sessionId() ? `sessions.${sessionId()}` : undefined;

  followSession(() => {
    retryContextTick();
    return sessionId();
  });

  const agent = () => host.agent(props.member.agentId);
  const name = () => agent()?.name ?? props.member.agentId;
  const runtime = () => agent()?.runtime ?? "eta";
  const externalRuntime = () => runtime() !== "eta";
  follow(() => (runtime().startsWith("acp.") ? "acp" : undefined));

  const working = () => activeReply(props.member.status);
  const statusLabel = () => memberStatus(props.member.status);

  const ctxReading = () => {
    const t = sessionTarget();
    return t ? host.section<ContextReading>(t, "context") : undefined;
  };
  const ctxPct = () => contextUsagePercent(ctxReading(), sessionId());
  const spend = () => {
    const t = sessionTarget();
    return t ? host.section<MemberSpend>(t, "spend") : undefined;
  };
  const model = () => {
    const t = sessionTarget();
    return (
      (t ? host.section<{ id: string }>(t, "model")?.id : undefined) ??
      agent()?.model ??
      uiText("defaultModel")
    );
  };
  const core = () => {
    const t = sessionTarget();
    return t ? host.section<ViewCore>(t, "core") : undefined;
  };
  const steps = () => {
    const t = sessionTarget();
    return t ? host.list<StoredTask>(t, "tasks") : [];
  };
  const backgroundTasks = (): BackgroundTaskView[] => {
    const t = sessionTarget();
    return t
      ? (host.section<BackgroundTaskView[] | undefined>(t, "background") ?? [])
      : [];
  };

  const transcript = () => {
    const t = sessionTarget();
    return t ? host.section<TranscriptSection>(t, "transcript") : undefined;
  };
  const running = () => working() || core()?.running === true;
  /** Why no step is shown: only a session that was read can be said to have none. */
  const emptyNotice = () => {
    const target = sessionTarget();
    if (target && !transcript()) {
      if (host.state().missing[target]) return uiText("sessionUnavailable");
      return uiText(
        host.state().status === "open"
          ? "loadingEllipsis"
          : "offlineRunTranscript",
      );
    }
    return uiText(running() ? "waitingForAgent" : "noRunTranscript");
  };
  const stream = () => (running() ? core()?.streaming : undefined);

  effect(() => {
    if (!running() && backgroundTasks().length === 0) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });

  const latestRunRows = computed(() => {
    const messages = transcript()?.messages ?? [];
    if (!messages.length) return [];
    const briefing = messages.findLastIndex(
      (entry) => entry.message.role === "user",
    );
    return messages.slice(Math.max(0, briefing));
  });

  const blocks = computed<LogBlock[]>(() =>
    latestRunRows().length ? logBlocks(latestRunRows(), stream()) : [],
  );

  const timing = computed(() => {
    const rows = latestRunRows();
    if (!rows.length) return undefined;
    return transcriptTiming(rows, stream(), running() ? now() : undefined);
  });

  function copyItemText(key: string, value: string) {
    if (!value) return;
    void Clipboard.writeText(value)
      .then(() => {
        copiedKey.set(key);
        clearTimeout(copyTimer);
        copyTimer = setTimeout(() => copiedKey.set(""), 1500);
        showToast({ title: uiText("copied") });
      })
      .catch(() => undefined);
  }

  // Context tab state & parsed blocks/tools
  const promptSection = () => {
    const t = sessionTarget();
    return t
      ? (host.section<ViewDiagnostics>(t, "prompt") ?? undefined)
      : undefined;
  };
  const toolsSection = () => {
    const t = sessionTarget();
    return t ? host.section<unknown[]>(t, "tools") : undefined;
  };
  const compactionSection = () => {
    const t = sessionTarget();
    return t ? host.section<SessionCompaction>(t, "compaction") : undefined;
  };
  const branchSection = () => {
    const t = sessionTarget();
    return t
      ? host.section<{ compactionEpoch?: number }>(t, "branch")
      : undefined;
  };

  const contextArrived = () => {
    const t = sessionTarget();
    return Boolean(t) && host.state().targets[t!] !== undefined;
  };
  const contextFailed = () => {
    const t = sessionTarget();
    return Boolean(t) && Boolean(host.state().missing[t!]);
  };
  const loadingContext = () =>
    !externalRuntime() &&
    Boolean(sessionTarget()) &&
    !contextFailed() &&
    !contextArrived();

  const contextNotice = () => {
    if (externalRuntime()) {
      return uiText("contextOtherRuntime", {
        name: name(),
        runtime: resolveRuntimeLabel(
          runtime(),
          host.section<Record<string, AcpMachineList>>("acp", "machines") ?? {},
        ),
      });
    }
    if (!sessionTarget()) return uiText("contextNoPrompt");
    if (contextFailed()) return uiText("contextReadFailed");
    return "";
  };

  const contextSummary = () =>
    contextSummaryLine(
      ctxReading(),
      sessionId(),
      compactionSection(),
      branchSection()?.compactionEpoch,
    );

  const promptBlocks = computed(() =>
    parsePromptBlocks(promptSection()?.sections),
  );
  const contextTools = computed(() => parseContextTools(toolsSection()));

  function renderFoldSection(sectionProps: {
    testID: string;
    title: string;
    caption?: string;
    items: ContextFoldItem[];
    emptyText: string;
  }) {
    return (
      <View testID={sectionProps.testID} style={{ gap: space[8] }}>
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <NextText variant="caption" tone="muted" weight={weight.strong}>
            {sectionProps.title}
          </NextText>
          <If when={sectionProps.caption}>
            {(cap) => (
              <NextText variant="caption" tone="faint" mono>
                {cap()}
              </NextText>
            )}
          </If>
        </View>
        <If
          when={sectionProps.items.length > 0}
          else={
            <View
              style={{
                padding: space[12],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <NextText variant="small" tone="muted">
                {sectionProps.emptyText}
              </NextText>
            </View>
          }
        >
          <View style={{ gap: space[4] }}>
            <Each of={sectionProps.items} key={(item) => item.key}>
              {(item) => {
                const opened = () => contextFoldOpen()[item().key] === true;
                const isCopied = () => copiedKey() === item().key;
                return (
                  <View
                    style={{
                      borderRadius: radius.md,
                      ...nextElevation(c()).surfaceStyle,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                      }}
                    >
                      <View
                        testID={`next-context-toggle-${item().key}`}
                        role="button"
                        accessibilityLabel={item().name}
                        accessibilityState={{ expanded: opened() }}
                        onPress={() =>
                          contextFoldOpen.update((prev) => ({
                            ...prev,
                            [item().key]: !opened(),
                          }))
                        }
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          flex: 1,
                          minWidth: 0,
                          gap: space[8],
                          borderRadius: radius.sm,
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <KubaiIcon name={opened() ? "down" : "right"} sm />
                          <NextText
                            variant="small"
                            weight={weight.medium}
                            mono
                            style={{ flexShrink: 0 }}
                          >
                            {item().name}
                          </NextText>
                          <If when={item().brief}>
                            {(brief) => (
                              <NextText
                                variant="caption"
                                tone="muted"
                                lines={1}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {brief()}
                              </NextText>
                            )}
                          </If>
                          <If when={!item().brief}>
                            <View style={{ flex: 1 }} />
                          </If>
                          <If when={item().meta}>
                            {(meta) => (
                              <NextText
                                variant="caption"
                                tone="faint"
                                mono
                                style={{ flexShrink: 0 }}
                              >
                                {meta()}
                              </NextText>
                            )}
                          </If>
                        </NextChromeText>
                      </View>
                      <If when={item().body}>
                        <View
                          testID={`next-context-copy-${item().key}`}
                          role="button"
                          accessibilityLabel={uiText("copyBlock", {
                            name: item().name,
                          })}
                          onPress={() => copyItemText(item().key, item().body)}
                          hoverStyle={{ backgroundColor: c().selected }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.sm,
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            ...nextElevation(c()).cardStyle,
                            ...row,
                            gap: space[4],
                            flexShrink: 0,
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <KubaiIcon
                              name={isCopied() ? "check" : "copy"}
                              sm
                              tone={isCopied() ? "green" : "muted"}
                            />
                            <NextText
                              variant="caption"
                              tone={isCopied() ? "green" : "muted"}
                            >
                              {isCopied()
                                ? uiText("copied")
                                : uiText("copyAction")}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </If>
                    </View>
                    <If when={opened()}>
                      <View
                        style={{
                          paddingHorizontal: space[12],
                          paddingBottom: space[12],
                        }}
                      >
                        <View
                          style={{
                            padding: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: c().selected,
                          }}
                        >
                          <NextText variant="caption" tone="mutedInk" mono>
                            {item().body || uiText("noRunDetails")}
                          </NextText>
                        </View>
                      </View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    );
  }

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  const inspectTabs = (marginRight?: number) => (
    <SegControl<"trace" | "context">
      testID="next-inspect-tabs"
      accessibilityLabel={uiText("inspectRun")}
      value={tab()}
      options={[
        { value: "trace", label: uiText("inspectTrace") },
        { value: "context", label: uiText("inspectContext") },
      ]}
      onChange={tab.set}
      style={marginRight ? { marginRight } : undefined}
    />
  );

  const inspectBody = () => (
    <View style={{ gap: space[16] }}>
      <If
        when={tab() === "trace"}
        else={
          <View testID="next-inspect-context-view" style={{ gap: space[12] }}>
            <If when={contextSummary()}>
              {(line) => (
                <View
                  style={{
                    padding: space[12],
                    borderRadius: radius.md,
                    ...nextElevation(c()).surfaceStyle,
                  }}
                >
                  <NextText variant="small" tone="mutedInk">
                    {line()}
                  </NextText>
                </View>
              )}
            </If>

            <If
              when={!loadingContext() && !contextNotice()}
              else={
                <If
                  when={loadingContext()}
                  else={
                    <View
                      style={{
                        padding: space[16],
                        borderRadius: radius.md,
                        ...nextElevation(c()).surfaceStyle,
                        gap: space[12],
                        alignItems: "flex-start",
                      }}
                    >
                      <NextText variant="small" tone="muted">
                        {contextNotice()}
                      </NextText>
                      <If when={contextFailed()}>
                        <View
                          testID="next-context-retry"
                          role="button"
                          accessibilityLabel={uiText("retry")}
                          onPress={() => retryContextTick.update((n) => n + 1)}
                          hoverStyle={{ backgroundColor: c().selected }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.sm,
                            paddingHorizontal: space[12],
                            borderRadius: radius.sm,
                            ...nextElevation(c()).cardStyle,
                            ...row,
                            gap: space[4],
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <KubaiIcon name="refresh" sm tone="blue" />
                            <NextText variant="caption" tone="ink">
                              {uiText("retry")}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </If>
                    </View>
                  }
                >
                  <NextDetailSkeleton
                    label={uiText("contextReading")}
                    style={{ padding: 0 }}
                  />
                </If>
              }
            >
              {renderFoldSection({
                testID: "next-inspect-prompt-section",
                title: uiText("contextPrompt"),
                caption: promptSection()
                  ? uiText("contextPromptSummary", {
                      stable: promptSection()!.stableChars.toLocaleString(),
                      adaptive: promptSection()!.adaptiveChars.toLocaleString(),
                      count: promptBlocks().length,
                    })
                  : undefined,
                items: promptBlocks(),
                emptyText: uiText("contextNoPrompt"),
              })}
              {renderFoldSection({
                testID: "next-inspect-tools-section",
                title: uiText("contextTools"),
                caption: uiText("contextToolCount", {
                  count: contextTools().length,
                }),
                items: contextTools(),
                emptyText: uiText("contextNoTools"),
              })}
            </If>
          </View>
        }
      >
        <If
          when={sessionId()}
          else={
            <View
              style={{
                padding: space[16],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
                alignItems: "center",
              }}
            >
              <NextText variant="small" tone="muted">
                {uiText("memberNoConversation")}
              </NextText>
            </View>
          }
        >
          <View
            testID="next-inspect-metrics"
            style={{
              ...row,
              flexWrap: "wrap",
              gap: space[12],
              padding: space[12],
              borderRadius: radius.md,
              ...nextElevation(c()).surfaceStyle,
            }}
          >
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                {uiText("inspectMetricContext")}
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {ctxPct() !== null ? `${ctxPct()}%` : "—"}
              </NextText>
            </View>
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                {uiText("inspectMetricInputOutput")}
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {`${displaySpend(spend()?.input, formatLocale())} / ${displaySpend(spend()?.output, formatLocale())}`}
              </NextText>
            </View>
            <View style={{ gap: space[2], minWidth: 0 }}>
              <NextText variant="caption" tone="muted">
                {uiText("inspectMetricCache")}
              </NextText>
              <NextText variant="small" weight={weight.strong} mono tabular>
                {displaySpend(spend()?.cache, formatLocale())}
              </NextText>
            </View>
          </View>

          <If when={backgroundTasks().length > 0}>
            <View testID="next-inspect-background" style={{ gap: space[8] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {uiText("backgroundWork", {
                  count: backgroundTasks().length,
                })}
              </NextText>
              <View style={{ gap: space[4] }}>
                <Each of={backgroundTasks()} key={(t) => t.id}>
                  {(bg) => (
                    <View
                      testID={`next-bg-task-${bg().id}`}
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <NextText
                          variant="small"
                          weight={weight.medium}
                          mono
                          lines={1}
                        >
                          {bg().name}
                        </NextText>
                        <NextText variant="caption" tone="muted" mono lines={1}>
                          {[
                            uiText(BG_TASK_STATUS_KEYS[bg().status]),
                            formatBackgroundElapsed(now() - bg().startedAt),
                            bg().detail,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </NextText>
                      </View>
                      <View
                        testID={`next-bg-stop-${bg().id}`}
                        role="button"
                        accessibilityLabel={`${uiText("stopBackgroundTask")} · ${bg().name}`}
                        accessibilityState={{
                          disabled: stops.asked(bg().id),
                        }}
                        onPress={() => stops.stop(bg().id)}
                        hoverStyle={{ backgroundColor: c().redFill }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: control.sm,
                          paddingHorizontal: space[12],
                          borderRadius: radius.sm,
                          ...nextElevation(c()).cardStyle,
                          ...row,
                          gap: space[4],
                          flexShrink: 0,
                          opacity: stops.asked(bg().id) ? opacity.disabled : 1,
                          cursor: stops.asked(bg().id) ? "default" : "pointer",
                        }}
                      >
                        <NextChromeText>
                          <KubaiIcon name="stop" sm tone="red" />
                          <NextText
                            variant="caption"
                            tone="red"
                            weight={weight.medium}
                          >
                            {stops.asked(bg().id)
                              ? uiText("stopping")
                              : uiText("stopBackgroundTask")}
                          </NextText>
                        </NextChromeText>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={steps().length > 0}>
            <View style={{ gap: space[8] }}>
              <NextText variant="caption" tone="muted" weight={weight.strong}>
                {`${text("nextSteps")} (${steps().filter((s) => s.status === "completed").length}/${steps().length})`}
              </NextText>
              <View style={{ gap: space[4] }}>
                <Each of={steps()} key={(s) => s.id}>
                  {(st) => (
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.sm,
                        ...nextElevation(c()).surfaceStyle,
                      }}
                    >
                      <View
                        style={{
                          width: dotSize,
                          height: dotSize,
                          borderRadius: radius.pill,
                          backgroundColor:
                            st().status === "completed"
                              ? c().green
                              : st().status === "in_progress"
                                ? c().blue
                                : c().faint,
                        }}
                      />
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        mono
                        style={{ flex: 1 }}
                      >
                        {st().content}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            </View>
          </If>

          <If when={timing()}>
            {(t) => (
              <NextRunTimingBar timing={t()} testID="next-inspect-timing" />
            )}
          </If>

          <If
            when={blocks().length > 0}
            else={
              <View
                style={{
                  padding: space[12],
                  borderRadius: radius.md,
                  ...nextElevation(c()).surfaceStyle,
                }}
              >
                <NextText variant="small" tone="muted" mono>
                  {emptyNotice()}
                </NextText>
              </View>
            }
          >
            <View style={{ gap: space[8] }}>
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                }}
              >
                <NextText variant="caption" tone="muted" weight={weight.strong}>
                  {working() ? text("nextProcess") : text("nextLastReply")}
                </NextText>
                <View
                  testID="next-inspect-expand-all"
                  role="button"
                  accessibilityLabel={uiText(
                    expandAll() ? "collapseDetails" : "expandDetails",
                  )}
                  onPress={() => {
                    const next = !expandAll();
                    expandAll.set(next);
                    stepOpenMap.set({});
                  }}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    ...row,
                    gap: space[4],
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <KubaiIcon
                      name={expandAll() ? "down" : "right"}
                      sm
                      tone="muted"
                    />
                    <NextText variant="caption" tone="muted">
                      {uiText(
                        expandAll() ? "collapseDetails" : "expandDetails",
                      )}
                    </NextText>
                  </NextChromeText>
                </View>
              </View>
              <NextTranscriptBlocks
                blocks={blocks()}
                testIdPrefix="next-inspect-"
                showLabels
                defaultToolOpen={expandAll()}
                isStepOpen={(id, def) => {
                  const v = stepOpenMap()[id];
                  return v !== undefined ? v : def;
                }}
                onToggleStep={(id, def) => {
                  const cur = stepOpenMap()[id] ?? def;
                  stepOpenMap.update((prev) => ({ ...prev, [id]: !cur }));
                }}
              />
            </View>
          </If>
        </If>
      </If>
    </View>
  );

  return (
    <If
      when={isPhone()}
      else={
        <Modal
          testID="next-member-inspect-modal"
          title={name()}
          subtitle={`${statusLabel()} · ${model()}`}
          width={processModalWidth()}
          panelStyle={{
            height: processModalHeight(),
          }}
          headerLeading={
            <WinkfoldAvatar
              id={props.member.agentId}
              size={inspectAvatarSize}
            />
          }
          headerActions={inspectTabs(space[4])}
          onClose={props.onClose}
        >
          {inspectBody()}
        </Modal>
      }
    >
      <NextPhonePage
        testID="next-member-inspect-modal"
        headerTestID="next-inspect-phone-header"
        closeTestID="next-inspect-close-btn"
        title={name()}
        subtitle={`${statusLabel()} · ${model()}`}
        headerLeading={
          <WinkfoldAvatar
            id={props.member.agentId}
            size={inspectPhoneAvatarSize}
          />
        }
        subHeader={
          <View
            style={{
              paddingHorizontal: space[16],
              paddingVertical: space[8],
            }}
          >
            {inspectTabs()}
          </View>
        }
        onClose={props.onClose}
      >
        {inspectBody()}
      </NextPhonePage>
    </If>
  );
}
