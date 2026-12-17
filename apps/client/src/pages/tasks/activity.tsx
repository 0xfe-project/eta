import type {
  ArtifactView,
  AttachmentView,
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskRunView,
} from "@eta/client-contracts";
import type { ActivityTarget } from "../../shared/task-activity";
import { signal, Text, View } from "nsh";
import {
  Caption,
  colors,
  focusRing,
  fontFamily,
  Fonts,
  Icon,
  Label,
  Markdown,
  row,
  textFaces,
  textStyle,
} from "../../components";
import { AgentFace, UserFace } from "../../components/agent-face";
import { EmptyState } from "../../components/empty-state";
import { chatText, shownFiles } from "../../components/eta-editor";
import { canHover, touchScreen } from "../../components/menu";
import { densityDefaults } from "../../components/theme";
import { icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import {
  activityTarget,
  activityTone,
  commentPreview,
  dependencyIcon,
  resolveActivityTarget,
  rowKey,
  sentenceAround,
  lineActor as sharedLineActor,
  taskActivitySentence,
  taskThread,
  unseenCount,
  watchIcon,
} from "../../shared/task-activity";
import { taskMoment } from "./facts";

export function TaskActivity(props: {
  entries: TaskActivityView[];
  runs: TaskRunView[];
  /** Who a run's events read as when the host wrote them: the task's maker, as on the web. */
  createdBy: TaskActor;
  /** The heading over the thread; the chat panel has its own "N replies" rule instead. */
  heading?: "desktop" | "tablet" | "phone";
  /** The space between a face and its text; a line's text starts at 20 + this. */
  gap?: number;
  onLog?: (run: TaskRunView) => void;
  /** Go to another task the timeline names, the way its task links go there. */
  onTask?: (id: string) => void;
  /** Open an artifact the timeline names, at the version the entry was written for. */
  onArtifact?: (artifact: ArtifactView, version?: number) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  // What a named task or artifact is now: one gone, or out of this board's reach, cannot be opened.
  follow(() => (props.onTask ? "tasks" : undefined));
  follow(() => (props.onArtifact ? "artifacts" : undefined));
  /** An author's face: the density's (24 in a task's page, 16 in the side panel). */
  const face = densityDefaults();
  const gap = () => props.gap ?? 8;
  const indent = () => face().avatar + gap();
  const name = (actor: TaskActor) =>
    host.agent(actor.agentId)?.name ??
    (actor.kind === "user" ? uiText("taskMe") : "Eta");
  const lineActor = (entry: TaskActivityView) =>
    sharedLineActor(entry, props.createdBy);
  const runOf = (entry: TaskActivityView) =>
    entry.runId ? props.runs.find((run) => run.id === entry.runId) : undefined;
  const items = () => taskThread(props.entries, props.runs);
  /** What a target is now: open it, it is gone, or nothing is known yet (the lists are loading). */
  const resolve = (
    target: ActivityTarget,
  ): { open: () => void } | "gone" | undefined => {
    const resolved = resolveActivityTarget(target, {
      artifacts: host.section<ArtifactView[]>("artifacts", "list"),
      tasks: host.section<BoardTaskView[]>("tasks", "list"),
      archivedTasks: host.list<BoardTaskView>("tasks", "archived"),
    });
    if (resolved === undefined || resolved === "gone") return resolved;
    if (resolved.kind === "artifact") {
      const open = props.onArtifact;
      if (!open) return undefined;
      return { open: () => open(resolved.artifact, resolved.version) };
    }
    const open = props.onTask;
    if (!open) return undefined;
    return { open: () => open(resolved.taskId) };
  };
  /**
   * A sentence around a named target, rendered as one inline paragraph so quotes and trailing
   * words wrap continuously with the title. While the target can be opened, the paragraph carries
   * the link role, label and keyboard focus ring, and the title span highlights on hover or focus.
   */
  const TargetSentence = (sentence: {
    target: ActivityTarget;
    parts: [string, string, string];
  }) => {
    const focused = signal(false);
    const state = () => resolve(sentence.target);
    const label = () =>
      sentence.target.kind === "artifact"
        ? uiText("activityOpenArtifact", { title: sentence.parts[1] })
        : uiText("activityOpenTask", {
            number: sentence.target.number,
            title: sentence.target.title || `#${sentence.target.number}`,
          });
    return (
      <If
        when={typeof state() === "object" ? state() : undefined}
        else={
          <Label
            variant="caption"
            tone="muted"
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {`${sentence.parts[0]}${sentence.parts[1]}${sentence.parts[2]}`}
          </Label>
        }
      >
        {(target) => {
          const open = () => (target() as { open: () => void }).open();
          return (
            <Text
              role="link"
              accessibilityLabel={label()}
              onPress={open}
              onFocus={() => focused.set(true)}
              onBlur={() => focused.set(false)}
              focusVisibleStyle={focusRing(c())}
              hitSlop={
                touchScreen
                  ? { top: 12, bottom: 12, left: 6, right: 6 }
                  : undefined
              }
              style={{
                fontFamily: fontFamily(fonts().interface),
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
                hoverStyle={
                  canHover
                    ? { color: c().blue, textDecorationLine: "underline" }
                    : undefined
                }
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
          );
        }}
      </If>
    );
  };
  const Line = (line: { entry: TaskActivityView }) => {
    const mark = () =>
      line.entry.kind === "dependency"
        ? dependencyIcon(line.entry)
        : line.entry.kind === "watch"
          ? watchIcon(line.entry)
          : line.entry.kind === "artifact"
            ? { name: "appWindow" as const, tone: "muted" as const }
            : undefined;
    const run = () => runOf(line.entry);
    const parts = () => sentenceAround(line.entry);
    /** An artifact deleted since says so; a task gone is only no longer a link. */
    const gone = () => {
      const target = activityTarget(line.entry);
      return target?.kind === "artifact" && resolve(target) === "gone";
    };
    return (
      <View style={{ ...row, alignItems: "flex-start", gap: space[4] }}>
        <View
          style={{
            ...row,
            gap: space[4],
            flexShrink: 0,
            minHeight: type("caption").line,
          }}
        >
          <Label variant="caption" tone="muted">
            {name(lineActor(line.entry))}
          </Label>
          <If when={mark()}>
            {(glyph) => (
              <Icon name={glyph().name} size={icon.sm} tone={glyph().tone} />
            )}
          </If>
        </View>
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
              <Label
                variant="caption"
                tone={activityTone(line.entry)}
                style={{ flexShrink: 1, minWidth: 0 }}
              >
                {taskActivitySentence(line.entry)}
              </Label>
            }
          >
            {(part) => (
              <TargetSentence
                target={activityTarget(line.entry)!}
                parts={part()}
              />
            )}
          </If>
          <If when={gone()}>
            <Label variant="caption" tone="faint">
              {uiText("activityArtifactDeleted")}
            </Label>
          </If>
          <Label variant="caption" tone="muted">
            {taskMoment(line.entry.createdAt)}
          </Label>
          <If when={props.onLog && run()}>
            {(item) => (
              <View
                role="button"
                accessibilityLabel={uiText("executionLog")}
                onPress={() => props.onLog?.(item())}
                style={{ cursor: "pointer" }}
              >
                <Label variant="caption">{uiText("executionLog")}</Label>
              </View>
            )}
          </If>
        </View>
      </View>
    );
  };
  const Updates = (fold: { entries: TaskActivityView[] }) => {
    const open = signal(false);
    const label = () =>
      uiText(fold.entries.length === 1 ? "oneTaskUpdate" : "taskUpdates", {
        count: fold.entries.length,
      });
    return (
      <View
        style={{ gap: space[4], paddingTop: space[8], paddingLeft: indent() }}
      >
        <View
          role="button"
          accessibilityLabel={label()}
          accessibilityState={{ expanded: open() }}
          onPress={() => open.set(!open())}
          style={{
            ...row,
            gap: space[4],
            alignSelf: "flex-start",
            cursor: "pointer",
          }}
        >
          <Icon
            name={open() ? "down" : "right"}
            size={icon.sm}
            tone={open() ? "ink" : "muted"}
          />
          <Label variant="caption" tone={open() ? "ink" : "muted"}>
            {label()}
          </Label>
        </View>
        <If when={open()}>
          <Each of={fold.entries} key={(entry) => entry.id}>
            {(entry) => <Line entry={entry()} />}
          </Each>
        </If>
      </View>
    );
  };
  // A comment's files as a chat message shows them: a file saves, a picture opens large, and
  // pictures are chips or cards as Settings › Appearance › Images in messages says.
  const shown = [shownFiles()];
  const Message = (message: { entry: TaskActivityView; head: boolean }) => {
    const full = signal(false);
    const body = () => message.entry.body ?? "";
    const long = () => body().length > commentPreview;
    const files = () =>
      Array.isArray(message.entry.data.attachments)
        ? (message.entry.data.attachments as AttachmentView[])
        : [];
    /** The agents its pictures went to as files only: their models take no images. */
    const unseenBy = () =>
      Array.isArray(message.entry.data.imagesUnseenBy)
        ? (message.entry.data.imagesUnseenBy as string[])
        : [];
    return (
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          gap: gap(),
          paddingTop: message.head ? space[12] : space[4],
        }}
      >
        <View style={{ width: face().avatar, flexShrink: 0 }}>
          <If when={message.head}>
            <If
              when={message.entry.actor.kind === "agent"}
              else={<UserFace size={face().avatar} />}
            >
              <AgentFace
                id={message.entry.actor.agentId}
                size={face().avatar}
              />
            </If>
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <If when={message.head}>
            <View style={{ ...row, gap: space[8], alignItems: "baseline" }}>
              <Label variant="small" weight={weight.strong}>
                {name(message.entry.actor)}
              </Label>
              <Label variant="caption" tone="muted">
                {taskMoment(message.entry.createdAt)}
              </Label>
            </View>
          </If>
          <If when={body()}>
            <Markdown
              value={
                full() || !long()
                  ? body()
                  : `${body().slice(0, commentPreview)}…`
              }
              variant="small"
            />
          </If>
          <If when={files().length > 0}>
            <chatText.View
              text={{ text: "", files: files() }}
              plugins={shown}
              variant="small"
              label={uiText("commentFiles")}
            />
          </If>
          <If when={unseenBy().length > 0}>
            <Label variant="caption" tone="muted">
              {uiText("commentImagesUnseen", {
                names: unseenBy()
                  .map((id) => host.agent(id)?.name ?? id)
                  .join(", "),
              })}
            </Label>
          </If>
          <If when={long()}>
            <View
              role="button"
              onPress={() => full.set(!full())}
              style={{ alignSelf: "flex-start", cursor: "pointer" }}
            >
              <Label variant="caption" tone="muted">
                {full() ? uiText("collapseFullText") : uiText("expandFullText")}
              </Label>
            </View>
          </If>
        </View>
      </View>
    );
  };
  return (
    <View>
      <If when={props.heading === "phone"}>
        <Caption text={uiText("activity")} />
      </If>
      <If when={props.heading === "desktop" || props.heading === "tablet"}>
        <Label weight={weight.strong} style={{ paddingBottom: space[4] }}>
          {uiText("activity")}
        </Label>
      </If>
      <Each
        of={items()}
        key={(item) =>
          item.kind === "updates"
            ? `u-${item.entries[0]!.id}`
            : // A row is drawn once per key: a comment the host later says more about (its
              // pictures were not shown to an agent) is drawn again. A comment sent from here is
              // keyed by its client id, so the host's row takes the place of the one on its way.
              `${rowKey(item.entry)}:${unseenCount(item.entry)}`
        }
      >
        {(item) => {
          const at = item();
          if (at.kind === "updates") return <Updates entries={at.entries} />;
          if (at.kind === "message")
            return <Message entry={at.entry} head={at.head} />;
          return (
            <View style={{ paddingTop: space[8], paddingLeft: indent() }}>
              <Line entry={at.entry} />
            </View>
          );
        }}
      </Each>
      <If when={props.heading && !items().length}>
        <EmptyState
          size="row"
          status="empty"
          loading={null}
          error={null}
          empty={{ title: uiText("noActivityYet") }}
          style={{ paddingHorizontal: 0 }}
        />
      </If>
    </View>
  );
}
