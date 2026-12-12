import type {
  LogBlock,
  MessageView,
  SessionViewSections,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import { logBlocks, savedTools } from "@eta/client-contracts";
import { fullOutputOf } from "@eta/client-contracts/tool-shape";
import { cleanup, computed, effect, signal, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import { followSession, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { ProcessDetails } from "../../../services/process-detail";
import { fencedCode } from "../../../shared/file-format";
import { activeReply } from "../../../shared/member-status";
import { messageTime } from "../../../shared/message-time";
import {
  formatRunLength,
  hasToolInput,
  savedRunLog,
  toolInputLanguage,
  toolInputText,
  toolTitle,
} from "../../../shared/process-helpers";
import {
  replyRun,
  runDuration,
  runKinds,
  transcriptTiming,
} from "../../../shared/run-timing";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextMarkdown,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextSpinner } from "./process-step";

const processPanelWidth = 960;
const processDesktopMinWidth = 1200;
const processNarrowMarginX = 144;
const processDesktopMarginY = 100;
const processNarrowMarginY = 48;
const modalAvatarSize = 24;
const timingBarHeight = 8;
const timingDotSize = 8;

/** Fixed dialog width matching Legacy `RunPanel` so content changes never resize the frame. */
export function processModalWidth(): number {
  const w = windowSize().width;
  return w >= processDesktopMinWidth
    ? processPanelWidth
    : Math.max(0, w - processNarrowMarginX);
}

/** Fixed dialog height matching Legacy `RunPanel` so content changes never resize the frame. */
export function processModalHeight(): number {
  const { width, height } = windowSize();
  return Math.max(
    0,
    height -
      (width >= processDesktopMinWidth
        ? processDesktopMarginY
        : processNarrowMarginY),
  );
}

/**
 * Full Process Detail Modal (`processOf`) for inspecting a live or completed agent turn:
 * header with agent/timing/thinking level, timing breakdown bar, and all steps
 * (thinking, intermediate notes, tool calls with expandable arguments & output, errors).
 */
export function NextProcessModal(props: {
  reply: MessageView;
  session?: string | null;
  senderName: string;
  avatarSeed: string;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const processDetail = ProcessDetails();
  const now = signal(Date.now());
  const openMap = signal<Record<string, boolean>>({});

  const target = () => (props.session ? `sessions.${props.session}` : "");
  followSession(() => props.session ?? undefined);

  const transcript = () =>
    target()
      ? host.section<TranscriptSection>(target(), "transcript")
      : undefined;
  const core = () =>
    target() ? host.section<ViewCore>(target(), "core") : undefined;
  const systems = () =>
    target()
      ? host.section<SessionViewSections["systems"]>(target(), "systems")
      : undefined;
  const modelSection = () =>
    target()
      ? host.section<SessionViewSections["model"]>(target(), "model")
      : undefined;

  const replyLive = () => activeReply(props.reply.status);
  const running = () => core()?.running === true && replyLive();
  const stream = () => (running() ? core()?.streaming : undefined);

  effect(() => {
    if (!running() || host.state().status !== "open") return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });

  const rows = computed(() => {
    const messages = transcript()?.messages ?? [];
    if (!messages.length) return [];
    return (
      replyRun(
        messages,
        props.reply,
        replyLive(),
        savedTools(props.reply.data ?? {})[0]?.id,
      ) ?? []
    );
  });

  const blocks = computed<LogBlock[]>(() =>
    !replyLive() && !rows().length
      ? savedRunLog(props.reply)
      : logBlocks(rows(), stream()),
  );

  const timing = computed(() =>
    transcriptTiming(rows(), stream(), running() ? now() : undefined),
  );

  const thinkingText = () => {
    const section = modelSection();
    if (!section) return undefined;
    const asked =
      section.thinkingAsked === undefined
        ? section.thinkingLevel === "off"
          ? null
          : section.thinkingLevel
        : section.thinkingAsked;
    if (asked === null) return uiText("defaultThinking");
    return asked === section.thinkingLevel
      ? uiText("runThinkingLevel", { level: asked })
      : uiText("runThinkingFellBack", { level: asked });
  };

  const subtitle = () => {
    const stamp = rows()[0]?.at ?? props.reply.createdAt;
    const parts = [messageTime(stamp, false)];
    const t = thinkingText();
    if (t) parts.push(t);
    const elapsed = timing()?.elapsed;
    if (elapsed && elapsed > 0) {
      parts.push(
        running()
          ? formatRunLength(elapsed, true)
          : uiText("runTook", { duration: formatRunLength(elapsed, false) }),
      );
    }
    return parts.join(" · ");
  };

  const failure = () => {
    if (running() || blocks().some((b) => b.type === "error")) return undefined;
    const from = rows()[0]?.seq;
    const failed = systems()?.rows.findLast(
      (entry) =>
        entry.kind === "run_failed" && from !== undefined && entry.seq >= from,
    );
    if (failed)
      return failed.args.error
        ? problemText(failed.args.error)
        : uiText("runGenericFailure");
    return props.reply.status === "failed"
      ? props.reply.text || uiText("runGenericFailure")
      : undefined;
  };

  const isStepOpen = (id: string, defaultOpen: boolean) => {
    const state = openMap()[id];
    return state !== undefined ? state : defaultOpen;
  };

  const toggleStep = (id: string, defaultOpen: boolean) => {
    const current = isStepOpen(id, defaultOpen);
    openMap.update((prev) => ({ ...prev, [id]: !current }));
  };

  return (
    <Modal
      testID="next-process-modal"
      title={uiText("processOf", { name: props.senderName })}
      subtitle={subtitle()}
      width={processModalWidth()}
      panelStyle={{
        height: processModalHeight(),
        maxHeight: "100%",
      }}
      headerLeading={
        <WinkfoldAvatar seed={props.avatarSeed} size={modalAvatarSize} />
      }
      onClose={props.onClose}
    >
      <View style={{ gap: space[12] }}>
        <If when={timing()}>
          {(t) => (
            <View
              testID="next-process-timing"
              style={{
                gap: space[8],
                padding: space[12],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
              }}
            >
              <View
                style={{
                  ...row,
                  height: timingBarHeight,
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  overflow: "hidden",
                }}
              >
                <Each of={t().segments} key={(seg) => seg.id}>
                  {(seg) => (
                    <View
                      style={{
                        width: `${Math.max(1, seg().to - seg().from)}%`,
                        height: timingBarHeight,
                        backgroundColor: runKinds[seg().kind].color,
                      }}
                    />
                  )}
                </Each>
              </View>
              <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
                <Each
                  of={(
                    Object.keys(runKinds) as (keyof typeof runKinds)[]
                  ).filter((k) => (t().totals.get(k) ?? 0) > 0)}
                  key={(k) => k}
                >
                  {(kind) => {
                    const duration = () => t().totals.get(kind()) ?? 0;
                    return (
                      <View style={{ ...row, gap: space[4] }}>
                        <View
                          style={{
                            width: timingDotSize,
                            height: timingDotSize,
                            borderRadius: radius.pill,
                            backgroundColor: runKinds[kind()].color,
                          }}
                        />
                        <NextText variant="caption" tone="muted">
                          {uiText(runKinds[kind()].label)}
                        </NextText>
                        <NextText
                          variant="caption"
                          tone="mutedInk"
                          mono
                          tabular
                        >
                          {runDuration(duration())}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          )}
        </If>

        <View style={{ gap: space[8] }}>
          <Each of={blocks()} key={(b) => b.id}>
            {(block) => {
              const entry = block();
              if (entry.type === "tool") {
                const { name, detail } = toolTitle(entry);
                const output = fullOutputOf(entry) ?? entry.output;
                const hasArgs = hasToolInput(entry.input);
                const expandable = Boolean(hasArgs || output);
                const opened = () => isStepOpen(entry.id, false);
                return (
                  <View
                    style={{
                      borderRadius: radius.md,
                      ...nextElevation(c()).surfaceStyle,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      testID={`next-modal-tool-${entry.id}`}
                      role={expandable ? "button" : undefined}
                      accessibilityLabel={
                        expandable
                          ? `${name}${detail ? ` · ${detail}` : ""}`
                          : undefined
                      }
                      accessibilityState={
                        expandable ? { expanded: opened() } : undefined
                      }
                      onPress={
                        expandable
                          ? () => toggleStep(entry.id, false)
                          : undefined
                      }
                      hoverStyle={
                        expandable
                          ? { backgroundColor: c().selected }
                          : undefined
                      }
                      focusVisibleStyle={
                        expandable ? focusRing(c()) : undefined
                      }
                      style={{
                        ...row,
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        cursor: expandable ? "pointer" : "default",
                      }}
                    >
                      <If
                        when={entry.status === "running"}
                        else={
                          <KubaiIcon
                            name={
                              entry.status === "failed" ? "warning" : "check"
                            }
                            sm
                          />
                        }
                      >
                        <NextSpinner />
                      </If>
                      <NextText
                        variant="small"
                        weight={weight.medium}
                        mono
                        style={{ flexShrink: 0 }}
                      >
                        {name}
                      </NextText>
                      <If when={detail}>
                        <NextText
                          variant="caption"
                          tone="muted"
                          mono
                          lines={1}
                          style={{ flex: 1 }}
                        >
                          {detail}
                        </NextText>
                      </If>
                      <If when={!detail}>
                        <View style={{ flex: 1 }} />
                      </If>
                      <If when={expandable}>
                        <KubaiIcon name={opened() ? "down" : "right"} sm />
                      </If>
                    </View>

                    <If when={opened() && expandable}>
                      <View
                        style={{
                          gap: space[8],
                          paddingHorizontal: space[12],
                          paddingBottom: space[12],
                        }}
                      >
                        <If when={hasArgs}>
                          <NextMarkdown
                            variant="small"
                            text={{
                              text: fencedCode(
                                toolInputText(entry.input),
                                toolInputLanguage(entry.name, entry.input),
                              ),
                            }}
                          />
                        </If>
                        <If when={output}>
                          <View
                            style={{
                              padding: space[8],
                              borderRadius: radius.sm,
                              backgroundColor: c().selected,
                            }}
                          >
                            <NextText variant="caption" tone="mutedInk" mono>
                              {output ?? ""}
                            </NextText>
                          </View>
                        </If>
                      </View>
                    </If>
                  </View>
                );
              }

              if (entry.type === "thinking") {
                const defaultOpen = processDetail.detail() === "detailed";
                const opened = () => isStepOpen(entry.id, defaultOpen);
                return (
                  <View
                    style={{
                      borderRadius: radius.md,
                      ...nextElevation(c()).surfaceStyle,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      testID={`next-modal-thinking-${entry.id}`}
                      role="button"
                      accessibilityLabel={uiText("runThinking")}
                      accessibilityState={{ expanded: opened() }}
                      onPress={() => toggleStep(entry.id, defaultOpen)}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        gap: space[4],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name={opened() ? "down" : "right"} sm />
                      <NextText variant="caption" tone="muted">
                        {uiText("runThinking")}
                      </NextText>
                    </View>
                    <If when={opened()}>
                      <View
                        style={{
                          paddingHorizontal: space[12],
                          paddingBottom: space[12],
                        }}
                      >
                        <NextText variant="small" tone="mutedInk">
                          {entry.text}
                        </NextText>
                      </View>
                    </If>
                  </View>
                );
              }

              if (entry.type === "error") {
                return (
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="small" tone="red">
                      {[
                        entry.aborted
                          ? uiText("runStopped")
                          : uiText("runFailed"),
                        entry.text,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </NextText>
                  </View>
                );
              }

              return (
                <View style={{ gap: space[4], paddingVertical: space[4] }}>
                  <If when={entry.type === "summary" || entry.type === "user"}>
                    <NextText variant="caption" tone="muted">
                      {uiText(entry.type === "user" ? "runUser" : "runSummary")}
                    </NextText>
                  </If>
                  <NextMarkdown variant="small" text={{ text: entry.text }} />
                </View>
              );
            }}
          </Each>
        </View>

        <If when={failure()}>
          {(err) => (
            <View
              style={{
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().redFill,
              }}
            >
              <NextText variant="small" tone="red">
                {err()}
              </NextText>
            </View>
          )}
        </If>
      </View>
    </Modal>
  );
}
