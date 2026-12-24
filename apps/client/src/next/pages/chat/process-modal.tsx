import type {
  LogBlock,
  MessageView,
  SessionViewSections,
  TaskRunView,
  TranscriptSection,
  ViewCore,
} from "@eta/client-contracts";
import { logBlocks, savedTools } from "@eta/client-contracts";
import { fullOutputOf } from "@eta/client-contracts/tool-shape";
import {
  cleanup,
  computed,
  effect,
  keyboardFrame,
  safeArea,
  signal,
  View,
  windowSize,
} from "nsh";
import { uiText } from "../../../i18n";
import { followSession, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { ProcessDetails } from "../../../services/process-detail";
import { fencedCode } from "../../../shared/file-format";
import { activeReply } from "../../../shared/member-status";
import { messageTime } from "../../../shared/message-time";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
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
import { border, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextDetailSkeleton,
  NextMarkdown,
  nextModalEdges,
  NextPhonePage,
  NextStatusBanner,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { NextSpinner } from "./process-step";

const processPanelWidth = 960;
const processDesktopMinWidth = 1200;
const processDesktopMarginY = 100;
const modalAvatarSize = 24;
const timingBarHeight = 8;
const timingDotSize = 8;

type TimingSummary = NonNullable<ReturnType<typeof transcriptTiming>>;

/**
 * Color-coded proportional run timing bar + legend shared by `NextProcessModal`
 * and `MemberInspectModal`.
 */
export function NextRunTimingBar(props: {
  timing: TimingSummary;
  testID?: string;
}) {
  const c = colors();
  return (
    <View
      testID={props.testID ?? "next-process-timing"}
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
        <Each of={props.timing.segments} key={(seg) => seg.id}>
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
          of={(Object.keys(runKinds) as (keyof typeof runKinds)[]).filter(
            (k) => (props.timing.totals.get(k) ?? 0) > 0,
          )}
          key={(k) => k}
        >
          {(kind) => {
            const duration = () => props.timing.totals.get(kind()) ?? 0;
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
                <NextText variant="caption" tone="muted" mono>
                  {uiText(runKinds[kind()].label)}
                </NextText>
                <NextText variant="caption" tone="mutedInk" mono tabular>
                  {runDuration(duration())}
                </NextText>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}

/**
 * Expandable transcript log blocks (tool calls with input/output, thinking, errors, text)
 * shared between `NextProcessModal` and `MemberInspectModal`.
 */
export function NextTranscriptBlocks(props: {
  blocks: readonly LogBlock[];
  testID?: string;
  testIdPrefix?: string;
  showLabels?: boolean;
  defaultToolOpen?: boolean;
  isStepOpen: (id: string, defaultOpen: boolean) => boolean;
  onToggleStep: (id: string, defaultOpen: boolean) => void;
}) {
  const c = colors();
  const processDetail = ProcessDetails();
  const prefix = () => props.testIdPrefix ?? "next-modal-";

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: radius.md,
        ...nextElevation(c()).surfaceStyle,
        overflow: "hidden",
      }}
    >
      <Each of={props.blocks} key={(b) => b.id}>
        {(block, index) => {
          const entryType = block().type;
          const entryId = block().id;
          const dividerStyle = () => ({
            borderTopWidth: index() > 0 ? border.hair : 0,
            borderColor: c().border,
          });
          if (entryType === "tool") {
            const item = () => block() as Extract<LogBlock, { type: "tool" }>;
            const title = () => toolTitle(item());
            const output = () => fullOutputOf(item()) ?? item().output;
            const hasArgs = () => hasToolInput(item().input);
            const expandable = () =>
              Boolean(hasArgs() || output() || props.showLabels);
            const opened = () =>
              props.isStepOpen(entryId, Boolean(props.defaultToolOpen));
            const statusText = () =>
              item().status === "running"
                ? uiText("running")
                : item().status === "failed"
                  ? uiText("failed")
                  : uiText("done");
            const statusTone = () =>
              item().status === "failed"
                ? "red"
                : item().status === "running"
                  ? "blue"
                  : "green";
            return (
              <View
                testID={`${prefix()}step-${entryId}`}
                style={dividerStyle()}
              >
                <View
                  testID={`${prefix()}tool-${entryId}`}
                  role={expandable() ? "button" : undefined}
                  accessibilityLabel={
                    expandable()
                      ? `${title().name}${title().detail ? ` · ${title().detail}` : ""}`
                      : undefined
                  }
                  accessibilityState={
                    expandable() ? { expanded: opened() } : undefined
                  }
                  onPress={
                    expandable()
                      ? () =>
                          props.onToggleStep(
                            entryId,
                            Boolean(props.defaultToolOpen),
                          )
                      : undefined
                  }
                  hoverStyle={
                    expandable() ? { backgroundColor: c().selected } : undefined
                  }
                  focusVisibleStyle={
                    expandable() ? focusRing(c(), "inset") : undefined
                  }
                  style={{
                    ...row,
                    gap: space[8],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    cursor: expandable() ? "pointer" : "default",
                  }}
                >
                  <If
                    when={item().status === "running"}
                    else={
                      <KubaiIcon
                        name={item().status === "failed" ? "warning" : "check"}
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
                    {title().name}
                  </NextText>
                  <If when={title().detail}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      mono
                      lines={1}
                      style={{ flex: 1 }}
                    >
                      {title().detail}
                    </NextText>
                  </If>
                  <If when={!title().detail}>
                    <View style={{ flex: 1 }} />
                  </If>
                  <NextText variant="caption" tone={statusTone()} mono>
                    {statusText()}
                  </NextText>
                  <If when={expandable()}>
                    <KubaiIcon name={opened() ? "down" : "right"} sm />
                  </If>
                </View>

                <If when={opened() && expandable()}>
                  <View
                    style={{
                      gap: space[8],
                      paddingHorizontal: space[12],
                      paddingBottom: space[12],
                    }}
                  >
                    <If when={hasArgs()}>
                      <View style={{ gap: space[4] }}>
                        <If when={props.showLabels}>
                          <NextText variant="caption" tone="muted" mono>
                            {uiText("runInput")}
                          </NextText>
                        </If>
                        <NextMarkdown
                          variant="small"
                          mono
                          text={{
                            text: fencedCode(
                              toolInputText(item().input),
                              toolInputLanguage(item().name, item().input),
                            ),
                          }}
                        />
                      </View>
                    </If>
                    <If when={output()}>
                      <View style={{ gap: space[4] }}>
                        <If when={props.showLabels}>
                          <NextText variant="caption" tone="muted" mono>
                            {uiText("runOutput")}
                          </NextText>
                        </If>
                        <View
                          style={{
                            padding: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: c().selected,
                          }}
                        >
                          <NextText variant="caption" tone="mutedInk" mono>
                            {output() ?? ""}
                          </NextText>
                        </View>
                      </View>
                    </If>
                    <If when={!hasArgs() && !output() && props.showLabels}>
                      <NextText variant="caption" tone="muted" mono>
                        {uiText("noRunDetails")}
                      </NextText>
                    </If>
                  </View>
                </If>
              </View>
            );
          }

          if (entryType === "thinking") {
            const item = () =>
              block() as Extract<LogBlock, { type: "thinking" }>;
            const defaultOpen =
              props.defaultToolOpen ?? processDetail.detail() === "detailed";
            const opened = () => props.isStepOpen(entryId, defaultOpen);
            return (
              <View
                testID={`${prefix()}step-${entryId}`}
                style={dividerStyle()}
              >
                <View
                  testID={`${prefix()}thinking-${entryId}`}
                  role="button"
                  accessibilityLabel={uiText("runThinking")}
                  accessibilityState={{ expanded: opened() }}
                  onPress={() => props.onToggleStep(entryId, defaultOpen)}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <KubaiIcon name={opened() ? "down" : "right"} sm />
                    <NextText variant="caption" tone="muted" mono>
                      {uiText("runThinking")}
                    </NextText>
                  </NextChromeText>
                </View>
                <If when={opened()}>
                  <View
                    style={{
                      paddingHorizontal: space[12],
                      paddingBottom: space[12],
                    }}
                  >
                    <NextText variant="small" tone="mutedInk" mono>
                      {item().text}
                    </NextText>
                  </View>
                </If>
              </View>
            );
          }

          if (entryType === "error") {
            const item = () => block() as Extract<LogBlock, { type: "error" }>;
            return (
              <NextStatusBanner
                testID={`${prefix()}step-${entryId}`}
                tone="danger"
                flush="top"
                role="alert"
                lead={
                  item().aborted ? uiText("runStopped") : uiText("runFailed")
                }
                message={item().text || undefined}
                style={dividerStyle()}
              />
            );
          }

          const item = () =>
            block() as Extract<LogBlock, { type: "text" | "summary" | "user" }>;
          return (
            <View
              testID={`${prefix()}step-${entryId}`}
              style={{
                gap: space[4],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                ...dividerStyle(),
              }}
            >
              <If when={entryType === "summary" || entryType === "user"}>
                <NextText variant="caption" tone="muted" mono>
                  {uiText(entryType === "user" ? "runUser" : "runSummary")}
                </NextText>
              </If>
              <NextMarkdown variant="small" mono text={{ text: item().text }} />
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/**
 * Fixed dialog width matching Legacy `RunPanel` so content changes never resize the frame,
 * clamped to the `Modal` safe-area-padded region without double-subtracting outer margins.
 */
export function processModalWidth(): number {
  const w = windowSize().width;
  const root = safeArea();
  const edges = nextModalEdges(
    { ...root, bottom: Math.max(root.bottom, keyboardFrame().height) },
    w,
  );
  const avail = Math.max(0, w - edges.left - edges.right);
  return Math.min(processPanelWidth, avail);
}

/**
 * Fixed dialog height matching Legacy `RunPanel` so content changes never resize the frame,
 * subtracting `nextModalEdges` once to avoid status-bar or macOS traffic-light overflow.
 */
export function processModalHeight(): number {
  const { width, height } = windowSize();
  const root = safeArea();
  const edges = nextModalEdges(
    { ...root, bottom: Math.max(root.bottom, keyboardFrame().height) },
    width,
  );
  const avail = Math.max(0, height - edges.top - edges.bottom);
  return width >= processDesktopMinWidth
    ? Math.min(Math.max(0, height - processDesktopMarginY), avail)
    : avail;
}

/**
 * Full Process Detail Modal (`processOf`) for inspecting a live or completed agent turn:
 * header with agent/timing/thinking level, timing breakdown bar, and all steps
 * (thinking, intermediate notes, tool calls with expandable arguments & output, errors).
 */
export function NextProcessModal(props: {
  reply?: MessageView;
  taskRun?: TaskRunView;
  nextRunAt?: number;
  session?: string | null;
  senderName: string;
  avatarSeed: string;
  onClose: () => void;
}) {
  const host = useHost();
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

  const online = () => host.state().status === "open";
  const replyLive = () =>
    props.reply !== undefined && activeReply(props.reply.status);
  const running = () =>
    core()?.running === true &&
    (props.taskRun
      ? props.taskRun.status === "running"
      : !props.reply || replyLive());
  const stream = () =>
    running() || (!props.taskRun && !props.reply)
      ? core()?.streaming
      : undefined;

  effect(() => {
    if (!running() || !online()) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });

  const rows = computed(() => {
    const messages = transcript()?.messages ?? [];
    if (!messages.length) return [];
    if (props.taskRun) {
      const from = props.taskRun.startedAt ?? props.taskRun.createdAt;
      const until = props.nextRunAt ?? Infinity;
      return messages.filter((entry) => entry.at >= from && entry.at < until);
    }
    if (props.reply) {
      return (
        replyRun(
          messages,
          props.reply,
          replyLive(),
          savedTools(props.reply.data ?? {})[0]?.id,
        ) ?? []
      );
    }
    const briefing = messages.findLastIndex(
      (entry) => entry.message.role === "user",
    );
    return messages.slice(Math.max(0, briefing));
  });

  const blocks = computed<LogBlock[]>(() =>
    props.reply && !replyLive() && !rows().length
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
    const stamp =
      rows()[0]?.at ??
      props.taskRun?.startedAt ??
      props.taskRun?.createdAt ??
      props.reply?.createdAt;
    const parts = stamp !== undefined ? [messageTime(stamp, false)] : [];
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
    if (props.taskRun) {
      if (props.taskRun.error) return problemText(props.taskRun.error);
      return props.taskRun.status === "failed"
        ? uiText("runGenericFailure")
        : undefined;
    }
    const from = rows()[0]?.seq;
    const failed = systems()?.rows.findLast(
      (entry) =>
        entry.kind === "run_failed" && from !== undefined && entry.seq >= from,
    );
    if (failed)
      return failed.args.error
        ? problemText(failed.args.error)
        : uiText("runGenericFailure");
    return props.reply?.status === "failed"
      ? props.reply.text || uiText("runGenericFailure")
      : undefined;
  };

  const loadingTranscript = () =>
    blocks().length === 0 &&
    Boolean(target()) &&
    !host.state().missing[target()] &&
    !transcript() &&
    online();

  const emptyNotice = () => {
    if (blocks().length > 0 || loadingTranscript() || failure())
      return undefined;
    if (!target()) {
      if (props.taskRun) {
        return props.taskRun.status === "queued"
          ? uiText("awaitingTaskSession")
          : uiText("noLogEntriesYet");
      }
      return uiText("noRunTranscript");
    }
    if (host.state().missing[target()]) return uiText("sessionUnavailable");
    if (!transcript() && !online()) return uiText("offlineRunTranscript");
    if (running()) return uiText("waitingForAgent");
    return props.taskRun ? uiText("noRunRecords") : uiText("noRunTranscript");
  };

  const isStepOpen = (id: string, defaultOpen: boolean) => {
    const state = openMap()[id];
    return state !== undefined ? state : defaultOpen;
  };

  const toggleStep = (id: string, defaultOpen: boolean) => {
    const current = isStepOpen(id, defaultOpen);
    openMap.update((prev) => ({ ...prev, [id]: !current }));
  };

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  const content = () => (
    <View style={{ gap: space[12] }}>
      <If when={timing()}>
        {(t) => <NextRunTimingBar timing={t()} testID="next-process-timing" />}
      </If>

      <If when={blocks().length > 0}>
        <NextTranscriptBlocks
          testID="next-process-steps"
          blocks={blocks()}
          isStepOpen={isStepOpen}
          onToggleStep={toggleStep}
        />
      </If>

      <If when={loadingTranscript()}>
        <NextDetailSkeleton
          label={uiText("loadingRunTranscript")}
          style={{ padding: 0 }}
        />
      </If>

      <If when={emptyNotice()}>
        {(msg) => (
          <View testID="next-process-empty">
            <NextText variant="small" tone="muted" mono>
              {msg()}
            </NextText>
          </View>
        )}
      </If>

      <If when={failure()}>
        {(err) => (
          <NextStatusBanner
            testID="next-process-failure"
            tone="danger"
            role="alert"
            message={err()}
          />
        )}
      </If>
    </View>
  );

  return (
    <If
      when={isPhone()}
      else={
        <Modal
          testID="next-process-modal"
          title={uiText("processOf", { name: props.senderName })}
          subtitle={subtitle()}
          width={processModalWidth()}
          panelStyle={{
            height: processModalHeight(),
          }}
          headerLeading={
            <WinkfoldAvatar seed={props.avatarSeed} size={modalAvatarSize} />
          }
          onClose={props.onClose}
        >
          {content()}
        </Modal>
      }
    >
      <NextPhonePage
        testID="next-process-modal"
        headerTestID="next-process-phone-header"
        closeTestID="next-process-close-btn"
        title={uiText("processOf", { name: props.senderName })}
        subtitle={subtitle()}
        headerLeading={
          <WinkfoldAvatar seed={props.avatarSeed} size={modalAvatarSize} />
        }
        onClose={props.onClose}
      >
        {content()}
      </NextPhonePage>
    </If>
  );
}
