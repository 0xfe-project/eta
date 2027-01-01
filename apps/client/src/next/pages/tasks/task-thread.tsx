import type {
  ArtifactView,
  AttachmentView,
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskRunView,
} from "@eta/client-contracts";
import type { PressEvent } from "nsh";
import type { BrowserModifiers } from "../../../shared/browsers";
import type {
  ActivityDotTone,
  ActivityTarget,
} from "../../../shared/task-activity";
import { signal, Text, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  activityDotTone,
  activityTarget,
  activityTone,
  commentPreview,
  lineActor,
  resolveActivityTarget,
  rowKey,
  segmentTaskThread,
  sentenceAround,
  taskActivitySentence,
  taskThread,
  unseenCount,
} from "../../../shared/task-activity";
import { isQuietCommentActivity } from "../../../shared/task-facts";
import { parseInlineWhiteboard } from "../../../shared/task-whiteboard";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { avatar, border, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextMarkdown, NextText, WinkfoldAvatar } from "../../ui";
import { TaskWhiteboardView } from "./task-whiteboard-view";

// design-value: concept v73 user message bubble max-width in task thread is 86%
const userBubbleMaxWidth = "86%";
const compactAvatarSize = avatar.sm;
const stepperRailWidth = space[16];
// design-value: 7px semantic stepper dot per approved prototype 5c9727cf-5658-4cda-a5d4-e155856f8bc9 v1
const stepperDotSize = 7;
// design-value: 1.5px hollow stepper ring per approved prototype 5c9727cf-5658-4cda-a5d4-e155856f8bc9 v1
const hollowDotBorder = 1.5;
// design-value: 6px top rail segment centers the 7px dot on the 14px first caption line
const stepperTopRail = 6;
const stepperBottomRailMin = space[4];

/**
 * Unified Next UI Task Activity Thread used by both `NextTaskDetailPane` and `DockedTaskDetail`.
 * Renders grouped non-comment updates, all activity kinds, clickable task/artifact links with
 * deleted-artifact fallback, quiet/note-only badges, comment attachments, and long-comment folding.
 */
export function NextTaskTimeline(props: {
  entries: TaskActivityView[];
  runs: TaskRunView[];
  /**
   * The task's executor, for a host that does not say who works in a run. A run's events read as
   * the agent that ran them, never as the task's maker or last commenter.
   */
  executorAgentId?: string | null;
  fallbackSeed?: string;
  compact?: boolean;
  bubbleVariant?: "surface" | "card";
  onSelectTask?: (taskId: string) => void;
  onPreviewArtifact?: (artifact: {
    id: string;
    title: string;
    version?: number;
  }) => void;
  onInspectRun?: (run: TaskRunView) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  // design-value: fallback width for inline comment whiteboards before first layout measurement
  const defaultCompactTimelineW = 292;
  const defaultWideTimelineW = 520;
  const timelineWidth = signal(
    props.compact ? defaultCompactTimelineW : defaultWideTimelineW,
  );
  const userBubbleStyle = () =>
    props.bubbleVariant === "card" ? el().cardStyle : el().surfaceStyle;
  const fonts = Fonts();
  const type = textFaces();
  const text = useText();

  follow(() => (props.onSelectTask ? "tasks" : undefined));
  follow(() => (props.onPreviewArtifact ? "artifacts" : undefined));

  const items = () => taskThread(props.entries, props.runs);
  const segments = () => segmentTaskThread(items());

  const actorName = (actor: TaskActor) => {
    if (actor.kind === "user") return text("nextYou");
    if (actor.kind === "agent" && actor.agentId)
      return host.agent(actor.agentId)?.name ?? uiText("taskDeletedAgent");
    return "Eta";
  };

  const actorSeed = (actor: TaskActor) =>
    actor.kind === "agent" && actor.agentId
      ? resolveAgentAvatarSeed(host, actor.agentId)
      : (props.fallbackSeed ?? "agent");

  const runOf = (entry: TaskActivityView) =>
    entry.runId ? props.runs.find((run) => run.id === entry.runId) : undefined;

  const resolve = (target: ActivityTarget) =>
    resolveActivityTarget(target, {
      artifacts: host.section<ArtifactView[]>("artifacts", "list"),
      tasks: host.section<BoardTaskView[]>("tasks", "list"),
      archivedTasks: host.list<BoardTaskView>("tasks", "archived"),
    });

  const StepperRail = (rail: {
    id: string;
    first: boolean;
    last: boolean;
    dotTone?: ActivityDotTone;
    hollow?: boolean;
  }) => (
    <View
      testID={`next-task-rail-${rail.id}`}
      accessibilityElementsHidden
      style={{
        width: stepperRailWidth,
        flexShrink: 0,
        alignItems: "center",
      }}
    >
      <View
        testID={`next-task-rail-top-${rail.id}`}
        style={{
          width: border.hair,
          height: stepperTopRail,
          backgroundColor: rail.first ? "transparent" : c().border,
        }}
      />
      <View
        testID={`next-task-dot-${rail.id}`}
        style={{
          width: stepperDotSize,
          height: stepperDotSize,
          borderRadius: radius.pill,
          marginVertical: space[2],
          flexShrink: 0,
          ...(rail.hollow
            ? {
                backgroundColor: "transparent",
                borderWidth: hollowDotBorder,
                borderColor: c().muted,
              }
            : { backgroundColor: c()[rail.dotTone ?? "faint"] }),
        }}
      />
      <View
        testID={`next-task-rail-bottom-${rail.id}`}
        style={{
          width: border.hair,
          flex: 1,
          minHeight: stepperBottomRailMin,
          backgroundColor: rail.last ? "transparent" : c().border,
        }}
      />
    </View>
  );

  const TargetSentence = (sentence: {
    actor: string;
    target: ActivityTarget;
    parts: [string, string, string];
    version?: string;
  }) => {
    const focused = signal(false);
    const resolved = () => resolve(sentence.target);
    const testID = () =>
      sentence.target.kind === "artifact"
        ? `next-task-artifact-${sentence.target.artifactId}`
        : undefined;
    const openInBrowser = (modifiers?: BrowserModifiers | null) => {
      const r = resolved();
      if (!r || r === "gone" || r.kind !== "artifact") return;
      void host.action(() =>
        openArtifactInBrowser(host, r.artifact.id, r.version, { modifiers }),
      );
    };
    const open = (event?: PressEvent) => {
      const r = resolved();
      if (!r || r === "gone") return;
      if (r.kind === "artifact") {
        // Option/Alt+click opens the artifact in a browser instead of the preview.
        if (isBrowserPickerModifier(event?.modifiers)) {
          openInBrowser(event?.modifiers);
          return;
        }
        props.onPreviewArtifact?.({
          id: r.artifact.id,
          title: r.artifact.title,
          version: r.version,
        });
      } else {
        props.onSelectTask?.(r.taskId);
      }
    };
    const label = () =>
      sentence.target.kind === "artifact"
        ? uiText("activityOpenArtifact", { title: sentence.parts[1] })
        : uiText("activityOpenTask", {
            number: sentence.target.number,
            title: sentence.target.title || `#${sentence.target.number}`,
          });

    return (
      <Text
        testID={testID()}
        role="link"
        accessibilityLabel={label()}
        onPress={open}
        onContextMenu={
          sentence.target.kind === "artifact"
            ? (event) => openInBrowser(event.modifiers)
            : undefined
        }
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        hoverStyle={{ backgroundColor: c().selectedSoft }}
        focusVisibleStyle={focusRing(c())}
        style={{
          borderRadius: radius.sm,
          fontFamily: fontFamily(fonts().interface, nextSansFont),
          ...textStyle(type("caption")),
          fontWeight: weight.regular,
          color: c().muted,
          flexShrink: 1,
          minWidth: 0,
        }}
      >
        <Text
          focusable={false}
          style={{ color: c().ink, fontWeight: weight.medium }}
        >
          {sentence.actor}
        </Text>{" "}
        {sentence.parts[0]}
        <Text
          focusable={false}
          onPress={open}
          style={{
            color: focused() ? c().blue : c().ink,
            fontWeight: weight.medium,
            textDecorationLine: focused() ? "underline" : "none",
            textDecorationThickness: 1,
            cursor: "pointer",
          }}
        >
          {sentence.parts[1]}
        </Text>
        {sentence.parts[2]}
        <If when={sentence.version}>
          {(v) => (
            <>
              {" "}
              <Text
                focusable={false}
                style={{
                  fontFamily: fontFamily(fonts().mono, nextMonoFont),
                  color: c().faint,
                }}
              >
                {v()}
              </Text>
            </>
          )}
        </If>
      </Text>
    );
  };

  const ActivityLine = (line: {
    entry: TaskActivityView;
    first: boolean;
    last: boolean;
  }) => {
    const actor = () =>
      lineActor(line.entry, {
        runs: props.runs,
        executorAgentId: props.executorAgentId,
      });
    const parts = () => sentenceAround(line.entry);
    const target = () => activityTarget(line.entry);
    const canOpen = () => {
      const t = target();
      if (!t) return false;
      const r = resolve(t);
      if (!r || r === "gone") return false;
      return r.kind === "artifact"
        ? !!props.onPreviewArtifact
        : !!props.onSelectTask;
    };
    const gone = () => {
      const t = target();
      return t?.kind === "artifact" && resolve(t) === "gone";
    };
    const run = () => runOf(line.entry);
    // The version an artifact line was written for, read like its time: faint mono.
    const version = () => {
      const t = target();
      return t?.kind === "artifact" && t.version !== undefined
        ? `v${t.version}`
        : undefined;
    };

    return (
      <View
        testID={`next-task-event-${line.entry.id}`}
        style={{
          flexDirection: "row",
          alignItems: "stretch",
          gap: space[8],
        }}
      >
        <StepperRail
          id={line.entry.id}
          first={line.first}
          last={line.last}
          dotTone={activityDotTone(line.entry)}
        />
        <View
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: space[4],
            gap: space[2],
          }}
        >
          <View
            style={{
              ...row,
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <If
              when={parts() && canOpen() ? parts() : undefined}
              else={
                <Text
                  testID={
                    gone()
                      ? `next-task-artifact-deleted-${line.entry.id}`
                      : undefined
                  }
                  style={{
                    fontFamily: fontFamily(fonts().interface, nextSansFont),
                    ...textStyle(type("caption")),
                    fontWeight: weight.regular,
                    color: c().muted,
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  <Text
                    focusable={false}
                    style={{ color: c().ink, fontWeight: weight.medium }}
                  >
                    {actorName(actor())}
                  </Text>{" "}
                  <Text
                    focusable={false}
                    style={{
                      color: c()[parts() ? "muted" : activityTone(line.entry)],
                    }}
                  >
                    {parts()
                      ? `${parts()![0]}${parts()![1]}${parts()![2]}`
                      : taskActivitySentence(line.entry)}
                  </Text>
                  <If when={version()}>
                    {(v) => (
                      <>
                        {" "}
                        <Text
                          focusable={false}
                          style={{
                            fontFamily: fontFamily(fonts().mono, nextMonoFont),
                            color: c().faint,
                          }}
                        >
                          {v()}
                        </Text>
                      </>
                    )}
                  </If>
                  <If when={gone()}>
                    {() => (
                      <>
                        {" "}
                        <Text focusable={false} style={{ color: c().faint }}>
                          {uiText("activityArtifactDeleted")}
                        </Text>
                      </>
                    )}
                  </If>
                </Text>
              }
            >
              {(part) => (
                <TargetSentence
                  actor={actorName(actor())}
                  target={target()!}
                  parts={part()}
                  version={version()}
                />
              )}
            </If>
            <NextText
              variant="caption"
              tone="faint"
              mono
              tabular
              style={{ flexShrink: 0 }}
            >
              {relativeTime(line.entry.createdAt)}
            </NextText>
          </View>
          <If when={props.onInspectRun && run()}>
            {(item) => (
              <View
                testID={`next-task-event-log-${line.entry.id}`}
                role="button"
                accessibilityLabel={uiText("executionLog")}
                onPress={() => props.onInspectRun?.(item())}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: space[4],
                  marginLeft: -space[4],
                  borderRadius: radius.sm,
                  cursor: "pointer",
                }}
              >
                <NextText variant="caption" tone="muted">
                  {uiText("executionLog")}
                </NextText>
              </View>
            )}
          </If>
        </View>
      </View>
    );
  };

  const UpdatesGroup = (fold: {
    entries: TaskActivityView[];
    isFirst: boolean;
    isLast: boolean;
  }) => {
    const open = signal(false);
    const label = () =>
      uiText(fold.entries.length === 1 ? "oneTaskUpdate" : "taskUpdates", {
        count: fold.entries.length,
      });
    return (
      <View
        testID="next-task-updates-group"
        style={{ flexDirection: "column" }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "stretch",
            gap: space[8],
          }}
        >
          <StepperRail
            id={`u-${fold.entries[0]!.id}`}
            first={fold.isFirst}
            last={fold.isLast && !open()}
            hollow
          />
          <View
            style={{
              flex: 1,
              minWidth: 0,
              paddingVertical: space[4],
            }}
          >
            <View
              style={{
                ...row,
                alignItems: "flex-start",
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View
                testID="next-task-updates-toggle"
                role="button"
                accessibilityLabel={label()}
                accessibilityState={{ expanded: open() }}
                onPress={() => open.set(!open())}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  flexShrink: 1,
                  minWidth: 0,
                  // A quiet caption toggle: its hover fill reaches past the chevron, keeping text on the rail.
                  paddingHorizontal: space[4],
                  marginLeft: -space[4],
                  borderRadius: radius.sm,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon
                  name={open() ? "down" : "right"}
                  sm
                  tone={open() ? "ink" : "muted"}
                />
                <NextText variant="caption" tone={open() ? "ink" : "muted"}>
                  {label()}
                </NextText>
              </View>
              <NextText
                variant="caption"
                tone="faint"
                mono
                tabular
                style={{ flexShrink: 0 }}
              >
                {relativeTime(fold.entries.at(-1)!.createdAt)}
              </NextText>
            </View>
          </View>
        </View>
        <If when={open()}>
          <Each of={fold.entries} key={(entry) => entry.id}>
            {(entry, idx) => (
              <ActivityLine
                entry={entry()}
                first={false}
                last={fold.isLast && idx() === fold.entries.length - 1}
              />
            )}
          </Each>
        </If>
      </View>
    );
  };

  const CommentMessage = (message: {
    entry: TaskActivityView;
    head: boolean;
  }) => {
    const full = signal(false);
    const showRaw = signal(false);
    const isUser = () => message.entry.actor.kind === "user";
    const isQuiet = () => isQuietCommentActivity(message.entry);
    const body = () => message.entry.body ?? "";
    const commentWhiteboard = () =>
      isUser() ? null : parseInlineWhiteboard(body());
    const long = () => body().length > commentPreview;
    const shownBody = () =>
      full() || !long() ? body() : `${body().slice(0, commentPreview)}…`;
    const files = () =>
      Array.isArray(message.entry.data.attachments)
        ? (message.entry.data.attachments as AttachmentView[])
        : [];
    const unseenBy = () =>
      Array.isArray(message.entry.data.imagesUnseenBy)
        ? (message.entry.data.imagesUnseenBy as string[])
        : [];
    const avatarSize = () => (props.compact ? compactAvatarSize : avatar.md);

    return (
      <If
        when={isUser()}
        else={
          <View
            testID={`next-task-comment-${message.entry.id}`}
            style={{ gap: space[4] }}
          >
            <If when={message.head}>
              <View style={{ ...row, justifyContent: "space-between" }}>
                <View style={{ ...row, gap: space[8] }}>
                  <WinkfoldAvatar
                    seed={actorSeed(message.entry.actor)}
                    size={avatarSize()}
                    shape="rounded"
                  />
                  <NextText
                    variant={props.compact ? "caption" : "small"}
                    weight={weight.strong}
                  >
                    {actorName(message.entry.actor)}
                  </NextText>
                  <If when={isQuiet()}>
                    <View testID={`next-task-quiet-${message.entry.id}`}>
                      <NextText variant="caption" tone="faint">
                        {text("nextNoteOnlyShort")}
                      </NextText>
                    </View>
                  </If>
                </View>
                <View style={{ ...row, gap: space[8] }}>
                  <If when={commentWhiteboard()}>
                    <View
                      testID={`next-task-comment-wb-toggle-${message.entry.id}`}
                      role="button"
                      onPress={() => showRaw.set(!showRaw())}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[4],
                        borderRadius: radius.sm,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" tone="muted">
                        {showRaw()
                          ? uiText("taskViewWhiteboard")
                          : uiText("taskViewRaw")}
                      </NextText>
                    </View>
                  </If>
                  <NextText variant="caption" tone="faint" mono>
                    {relativeTime(message.entry.createdAt)}
                  </NextText>
                </View>
              </View>
            </If>
            <If
              when={showRaw() ? null : commentWhiteboard()}
              else={
                <View style={{ gap: space[4] }}>
                  <If when={body() || files().length > 0}>
                    <NextMarkdown
                      text={{ text: shownBody(), files: files() }}
                      variant="small"
                      selectable
                    />
                  </If>
                  <If when={long()}>
                    <View
                      role="button"
                      onPress={() => full.set(!full())}
                      style={{ alignSelf: "flex-start", cursor: "pointer" }}
                    >
                      <NextText variant="caption" tone="muted">
                        {full()
                          ? uiText("collapseFullText")
                          : uiText("expandFullText")}
                      </NextText>
                    </View>
                  </If>
                </View>
              }
            >
              {(wbModel) => (
                <View style={{ gap: space[4] }}>
                  <TaskWhiteboardView
                    model={wbModel()}
                    panelWidth={timelineWidth() + space[32]}
                    surface="chat-inline"
                  />
                  <If when={files().length > 0}>
                    <NextMarkdown
                      text={{ text: "", files: files() }}
                      variant="small"
                    />
                  </If>
                </View>
              )}
            </If>
            <If when={unseenBy().length > 0}>
              <NextText variant="caption" tone="muted">
                {uiText("commentImagesUnseen", {
                  names: unseenBy()
                    .map(
                      (id) =>
                        host.agent(id)?.name ?? uiText("taskDeletedAgent"),
                    )
                    .join(", "),
                })}
              </NextText>
            </If>
          </View>
        }
      >
        <View
          testID={`next-task-comment-${message.entry.id}`}
          style={{ alignItems: "flex-end" }}
        >
          <View
            testID={`next-task-comment-bubble-${message.entry.id}`}
            style={{
              maxWidth: userBubbleMaxWidth,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.lg,
              ...userBubbleStyle(),
              gap: space[4],
            }}
          >
            <If when={body() || files().length > 0}>
              <NextMarkdown
                text={{ text: shownBody(), files: files() }}
                variant="small"
                selectable
              />
            </If>
            <If when={unseenBy().length > 0}>
              <NextText variant="caption" tone="muted">
                {uiText("commentImagesUnseen", {
                  names: unseenBy()
                    .map(
                      (id) =>
                        host.agent(id)?.name ?? uiText("taskDeletedAgent"),
                    )
                    .join(", "),
                })}
              </NextText>
            </If>
            <If when={long()}>
              <View
                role="button"
                onPress={() => full.set(!full())}
                style={{ alignSelf: "flex-start", cursor: "pointer" }}
              >
                <NextText variant="caption" tone="muted">
                  {full()
                    ? uiText("collapseFullText")
                    : uiText("expandFullText")}
                </NextText>
              </View>
            </If>
            <If when={isQuiet()}>
              <View testID={`next-task-quiet-${message.entry.id}`}>
                <NextText variant="caption" tone="faint">
                  {text("nextNoteOnlyShort")}
                </NextText>
              </View>
            </If>
          </View>
        </View>
      </If>
    );
  };

  return (
    <View
      testID="next-task-timeline"
      onLayout={(event) => {
        const w = Math.round(event.bounds.size.width);
        if (w > 0 && Math.abs(w - timelineWidth()) >= 2) {
          timelineWidth.set(w);
        }
      }}
      style={{ gap: space[8] }}
    >
      <Each
        of={segments()}
        key={(segment) =>
          segment.kind === "stepper"
            ? `s-${segment.id}`
            : `${rowKey(segment.entry)}:${unseenCount(segment.entry)}`
        }
      >
        {(segment) => {
          const at = segment();
          if (at.kind === "message")
            return <CommentMessage entry={at.entry} head={at.head} />;
          return (
            <View
              testID={`next-task-stepper-${at.id}`}
              style={{ flexDirection: "column" }}
            >
              <Each
                of={at.steps}
                key={(step) =>
                  step.kind === "updates"
                    ? `u-${step.entries[0]!.id}`
                    : step.entry.id
                }
              >
                {(step, index) => {
                  const s = step();
                  const isFirst = () => index() === 0;
                  const isLast = () => index() === at.steps.length - 1;
                  if (s.kind === "updates")
                    return (
                      <UpdatesGroup
                        entries={s.entries}
                        isFirst={isFirst()}
                        isLast={isLast()}
                      />
                    );
                  return (
                    <ActivityLine
                      entry={s.entry}
                      first={isFirst()}
                      last={isLast()}
                    />
                  );
                }}
              </Each>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
