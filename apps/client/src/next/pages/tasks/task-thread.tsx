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
import type { ActivityTarget } from "../../../shared/task-activity";
import { signal, Text, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { follow, relativeTime, useHost } from "../../../services/host";
import { isBrowserPickerModifier } from "../../../shared/browsers";
import { resolveAgentAvatarSeed } from "../../../shared/etavatar";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import {
  activityTarget,
  activityTone,
  commentPreview,
  lineActor,
  resolveActivityTarget,
  rowKey,
  sentenceAround,
  taskActivitySentence,
  taskThread,
  unseenCount,
} from "../../../shared/task-activity";
import { isQuietCommentActivity } from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { avatar, control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextMarkdown, NextText, WinkfoldAvatar } from "../../ui";

// design-value: concept v73 user message bubble max-width in task thread is 86%
const userBubbleMaxWidth = "86%";
const compactAvatarSize = avatar.sm;

/**
 * Unified Next UI Task Activity Thread used by both `NextTaskDetailPane` and `DockedTaskDetail`.
 * Renders grouped non-comment updates, all activity kinds, clickable task/artifact links with
 * deleted-artifact fallback, quiet/note-only badges, comment attachments, and long-comment folding.
 */
export function NextTaskTimeline(props: {
  entries: TaskActivityView[];
  runs: TaskRunView[];
  createdBy: TaskActor;
  fallbackSeed?: string;
  compact?: boolean;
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
  const fonts = Fonts();
  const type = textFaces();
  const text = useText();

  follow(() => (props.onSelectTask ? "tasks" : undefined));
  follow(() => (props.onPreviewArtifact ? "artifacts" : undefined));

  const items = () => taskThread(props.entries, props.runs);

  const actorName = (actor: TaskActor) => {
    if (actor.kind === "user") return text("nextYou");
    if (actor.kind === "agent" && actor.agentId)
      return host.agent(actor.agentId)?.name ?? actor.agentId;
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

  const TargetSentence = (sentence: {
    target: ActivityTarget;
    parts: [string, string, string];
  }) => {
    const focused = signal(false);
    const resolved = () => resolve(sentence.target);
    const canOpen = () => {
      const r = resolved();
      if (!r || r === "gone") return false;
      return r.kind === "artifact"
        ? !!props.onPreviewArtifact
        : !!props.onSelectTask;
    };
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
      <If
        when={canOpen()}
        else={
          <NextText
            variant="caption"
            tone="muted"
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {`${sentence.parts[0]}${sentence.parts[1]}${sentence.parts[2]}`}
          </NextText>
        }
      >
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
          {sentence.parts[0]}
          <Text
            focusable={false}
            onPress={open}
            style={{
              color: focused() ? c().blue : c().ink,
              textDecorationLine: focused() ? "underline" : "none",
              textDecorationThickness: 1,
              cursor: "pointer",
            }}
          >
            {sentence.parts[1]}
          </Text>
          {sentence.parts[2]}
        </Text>
      </If>
    );
  };

  const ActivityLine = (line: { entry: TaskActivityView }) => {
    const actor = () => lineActor(line.entry, props.createdBy);
    const parts = () => sentenceAround(line.entry);
    const target = () => activityTarget(line.entry);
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
    const artifactChip = () => {
      if (line.entry.kind !== "artifact" || !props.onPreviewArtifact) {
        return undefined;
      }
      const t = target();
      if (!t || t.kind !== "artifact") return undefined;
      const r = resolve(t);
      if (!r || r === "gone" || r.kind !== "artifact") return undefined;
      return {
        target: t,
        artifact: r.artifact,
        version: r.version,
        title: r.artifact.title || t.title,
      };
    };

    const openArtifactChip = (
      chip: NonNullable<ReturnType<typeof artifactChip>>,
      event?: PressEvent,
    ) => {
      if (isBrowserPickerModifier(event?.modifiers)) {
        void host.action(() =>
          openArtifactInBrowser(host, chip.artifact.id, chip.version, {
            modifiers: event?.modifiers,
          }),
        );
        return;
      }
      props.onPreviewArtifact?.({
        id: chip.artifact.id,
        title: chip.artifact.title,
        version: chip.version,
      });
    };

    const el = () => nextElevation(c());

    return (
      <If
        when={artifactChip()}
        else={
          <View
            testID={`next-task-event-${line.entry.id}`}
            style={{ ...row, alignItems: "flex-start", gap: space[4] }}
          >
            <NextText
              variant="caption"
              tone="mutedInk"
              weight={weight.medium}
              style={{ flexShrink: 0 }}
            >
              {actorName(actor())}
            </NextText>
            <View
              style={{
                ...row,
                gap: space[4],
                flexWrap: "wrap",
                flex: 1,
                minWidth: 0,
              }}
            >
              <If
                when={parts()}
                else={
                  <NextText
                    variant="caption"
                    tone={activityTone(line.entry)}
                    style={{ flexShrink: 1, minWidth: 0 }}
                  >
                    {taskActivitySentence(line.entry)}
                  </NextText>
                }
              >
                {(part) => <TargetSentence target={target()!} parts={part()} />}
              </If>
              <If when={version()}>
                {(label) => (
                  <NextText variant="caption" tone="faint" mono>
                    {label()}
                  </NextText>
                )}
              </If>
              <If when={gone()}>
                <View testID={`next-task-artifact-deleted-${line.entry.id}`}>
                  <NextText variant="caption" tone="faint">
                    {uiText("activityArtifactDeleted")}
                  </NextText>
                </View>
              </If>
              <NextText variant="caption" tone="faint" mono>
                {relativeTime(line.entry.createdAt)}
              </NextText>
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
                      paddingHorizontal: space[4],
                      borderRadius: radius.sm,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="caption" tone="mutedInk">
                      {uiText("executionLog")}
                    </NextText>
                  </View>
                )}
              </If>
            </View>
          </View>
        }
      >
        {(chip) => (
          <View testID={`next-task-event-${line.entry.id}`}>
            <View
              testID={`next-task-artifact-${chip().target.artifactId}`}
              role="button"
              accessibilityLabel={uiText("activityOpenArtifact", {
                title: chip().title,
              })}
              onPress={(event) => openArtifactChip(chip(), event)}
              onContextMenu={(event) =>
                void host.action(() =>
                  openArtifactInBrowser(
                    host,
                    chip().artifact.id,
                    chip().version,
                    { modifiers: event.modifiers },
                  ),
                )
              }
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                minHeight: control.lg,
                paddingVertical: space[4],
                paddingHorizontal: space[8],
                gap: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="artifact" sm />
              <NextText
                variant="caption"
                tone="ink"
                weight={weight.medium}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {chip().title}
              </NextText>
              <If when={version()}>
                {(label) => (
                  <View
                    style={{
                      paddingVertical: space[1],
                      paddingHorizontal: space[4],
                      borderRadius: radius.sm,
                      backgroundColor: c().blueFill,
                      flexShrink: 0,
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="blue"
                      weight={weight.medium}
                      mono
                    >
                      {label()}
                    </NextText>
                  </View>
                )}
              </If>
              <NextText
                variant="caption"
                tone="faint"
                mono
                style={{ flexShrink: 0 }}
              >
                {relativeTime(line.entry.createdAt)}
              </NextText>
            </View>
          </View>
        )}
      </If>
    );
  };

  const UpdatesGroup = (fold: { entries: TaskActivityView[] }) => {
    const open = signal(false);
    const label = () =>
      uiText(fold.entries.length === 1 ? "oneTaskUpdate" : "taskUpdates", {
        count: fold.entries.length,
      });
    return (
      <View testID="next-task-updates-group" style={{ gap: space[4] }}>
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
            alignSelf: "flex-start",
            // A quiet caption toggle: its hover fill reaches past the chevron, which stays on the rail.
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
        <If when={open()}>
          <View style={{ gap: space[4], paddingLeft: space[12] }}>
            <Each of={fold.entries} key={(entry) => entry.id}>
              {(entry) => <ActivityLine entry={entry()} />}
            </Each>
          </View>
        </If>
      </View>
    );
  };

  const CommentMessage = (message: {
    entry: TaskActivityView;
    head: boolean;
  }) => {
    const full = signal(false);
    const isUser = () => message.entry.actor.kind === "user";
    const isQuiet = () => isQuietCommentActivity(message.entry);
    const body = () => message.entry.body ?? "";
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
                <NextText variant="caption" tone="faint" mono>
                  {relativeTime(message.entry.createdAt)}
                </NextText>
              </View>
            </If>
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
                    .map((id) => host.agent(id)?.name ?? id)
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
          </View>
        }
      >
        <View
          testID={`next-task-comment-${message.entry.id}`}
          style={{ alignItems: "flex-end" }}
        >
          <View
            style={{
              maxWidth: userBubbleMaxWidth,
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.lg,
              ...nextElevation(c()).surfaceStyle,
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
                    .map((id) => host.agent(id)?.name ?? id)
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
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                gap: space[4],
              }}
            >
              <If when={isQuiet()}>
                <View testID={`next-task-quiet-${message.entry.id}`}>
                  <NextText variant="caption" tone="faint">
                    {text("nextNoteOnlyShort")}
                  </NextText>
                </View>
              </If>
              <NextText variant="caption" tone="faint" mono>
                {relativeTime(message.entry.createdAt)}
              </NextText>
            </View>
          </View>
        </View>
      </If>
    );
  };

  return (
    <View testID="next-task-timeline" style={{ gap: space[8] }}>
      <Each
        of={items()}
        key={(item) =>
          item.kind === "updates"
            ? `u-${item.entries[0]!.id}`
            : `${rowKey(item.entry)}:${unseenCount(item.entry)}`
        }
      >
        {(item) => {
          const at = item();
          if (at.kind === "updates")
            return <UpdatesGroup entries={at.entries} />;
          if (at.kind === "message")
            return <CommentMessage entry={at.entry} head={at.head} />;
          return <ActivityLine entry={at.entry} />;
        }}
      </Each>
    </View>
  );
}
