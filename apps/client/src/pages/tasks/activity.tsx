import type {
  ArtifactView,
  AttachmentView,
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskRunView,
} from "@eta/client-contracts";
import type {
  ActivityDotTone,
  ActivityTarget,
} from "../../shared/task-activity";
import { signal, Text, View } from "nsh";
import {
  Caption,
  ChromeText,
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
import { border, icon, radius, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, relativeTime, useHost } from "../../services/host";
import {
  activityDotTone,
  activityTarget,
  activityTone,
  commentPreview,
  resolveActivityTarget,
  rowKey,
  segmentTaskThread,
  sentenceAround,
  lineActor as sharedLineActor,
  taskActivitySentence,
  taskThread,
  unseenCount,
} from "../../shared/task-activity";
import { taskMoment } from "./facts";

const stepperRailWidth = space[16];
// design-value: 7px semantic stepper dot per approved prototype 5c9727cf-5658-4cda-a5d4-e155856f8bc9 v1
const stepperDotSize = 7;
// design-value: 1.5px hollow stepper ring per approved prototype 5c9727cf-5658-4cda-a5d4-e155856f8bc9 v1
const hollowDotBorder = 1.5;
// design-value: 6px top rail segment centers the 7px dot on the 14px first caption line
const stepperTopRail = 6;
const stepperBottomRailMin = space[4];

export function TaskActivity(props: {
  entries: TaskActivityView[];
  runs: TaskRunView[];
  /**
   * The task's executor, for a host that does not say who works in a run. A run's events read as
   * the agent that ran them, never as the task's maker or last commenter.
   */
  executorAgentId?: string | null;
  /** The heading over the thread; the chat panel has its own "N replies" rule instead. */
  heading?: "desktop" | "tablet" | "phone";
  /** The space between a face and its text in comment rows. */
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
  const name = (actor: TaskActor) =>
    host.agent(actor.agentId)?.name ??
    (actor.kind === "user" ? uiText("taskMe") : "Eta");
  const lineActor = (entry: TaskActivityView) =>
    sharedLineActor(entry, {
      runs: props.runs,
      executorAgentId: props.executorAgentId,
    });
  const runOf = (entry: TaskActivityView) =>
    entry.runId ? props.runs.find((run) => run.id === entry.runId) : undefined;
  const items = () => taskThread(props.entries, props.runs);
  const segments = () => segmentTaskThread(items());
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
  const StepperRail = (rail: {
    id: string;
    first: boolean;
    last: boolean;
    dotTone?: ActivityDotTone;
    hollow?: boolean;
  }) => (
    <View
      testID={`task-rail-${rail.id}`}
      accessibilityElementsHidden
      style={{
        width: stepperRailWidth,
        flexShrink: 0,
        alignItems: "center",
      }}
    >
      <View
        testID={`task-rail-top-${rail.id}`}
        style={{
          width: border.hair,
          height: stepperTopRail,
          backgroundColor: rail.first ? "transparent" : c().border,
        }}
      />
      <View
        testID={`task-dot-${rail.id}`}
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
        testID={`task-rail-bottom-${rail.id}`}
        style={{
          width: border.hair,
          flex: 1,
          minHeight: stepperBottomRailMin,
          backgroundColor: rail.last ? "transparent" : c().border,
        }}
      />
    </View>
  );

  /**
   * A sentence around a named target, rendered as one inline paragraph so actor, quotes, and
   * trailing words wrap continuously in a single right column. While the target can be opened,
   * the paragraph carries the link role, label and keyboard focus ring, and the title span
   * highlights on hover or focus.
   */
  const TargetSentence = (sentence: {
    actor: string;
    target: ActivityTarget;
    parts: [string, string, string];
    open: () => void;
  }) => {
    const focused = signal(false);
    const label = () =>
      sentence.target.kind === "artifact"
        ? uiText("activityOpenArtifact", { title: sentence.parts[1] })
        : uiText("activityOpenTask", {
            number: sentence.target.number,
            title: sentence.target.title || `#${sentence.target.number}`,
          });
    return (
      <Text
        role="link"
        accessibilityLabel={label()}
        onPress={sentence.open}
        onFocus={() => focused.set(true)}
        onBlur={() => focused.set(false)}
        focusVisibleStyle={focusRing(c())}
        hitSlop={
          touchScreen ? { top: 12, bottom: 12, left: 6, right: 6 } : undefined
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
        <Text
          focusable={false}
          style={{ color: c().ink, fontWeight: weight.strong }}
        >
          {sentence.actor}
        </Text>{" "}
        {sentence.parts[0]}
        <Text
          focusable={false}
          onPress={sentence.open}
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
  };
  const Line = (line: {
    entry: TaskActivityView;
    first: boolean;
    last: boolean;
  }) => {
    const run = () => runOf(line.entry);
    const parts = () => sentenceAround(line.entry);
    const target = () => activityTarget(line.entry);
    const resolved = () => {
      const t = target();
      return t ? resolve(t) : undefined;
    };
    const openable = () => {
      const r = resolved();
      return typeof r === "object" ? r : undefined;
    };
    /** An artifact deleted since says so; a task gone is only no longer a link. */
    const gone = () => target()?.kind === "artifact" && resolved() === "gone";
    return (
      <View
        testID={`task-event-${line.entry.id}`}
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
              when={parts() && openable() ? openable() : undefined}
              else={
                <Text
                  testID={
                    gone()
                      ? `task-artifact-deleted-${line.entry.id}`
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
                  <Text
                    focusable={false}
                    style={{ color: c().ink, fontWeight: weight.strong }}
                  >
                    {name(lineActor(line.entry))}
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
              {(found) => (
                <TargetSentence
                  actor={name(lineActor(line.entry))}
                  target={target()!}
                  parts={parts()!}
                  open={() => (found() as { open: () => void }).open()}
                />
              )}
            </If>
            <Label
              variant="caption"
              tone="faint"
              mono
              tabular
              style={{ flexShrink: 0 }}
            >
              {relativeTime(line.entry.createdAt)}
            </Label>
          </View>
          <If when={props.onLog && run()}>
            {(item) => (
              <View
                testID={`task-event-log-${line.entry.id}`}
                role="button"
                accessibilityLabel={uiText("executionLog")}
                onPress={() => props.onLog?.(item())}
                hoverStyle={
                  canHover ? { backgroundColor: c().selected } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{ alignSelf: "flex-start", cursor: "pointer" }}
              >
                <ChromeText>
                  <Label variant="caption" tone="muted">
                    {uiText("executionLog")}
                  </Label>
                </ChromeText>
              </View>
            )}
          </If>
        </View>
      </View>
    );
  };
  const Updates = (fold: {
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
      <View testID="task-updates-group" style={{ flexDirection: "column" }}>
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
                testID="task-updates-toggle"
                role="button"
                accessibilityLabel={label()}
                accessibilityState={{ expanded: open() }}
                onPress={() => open.set(!open())}
                hoverStyle={
                  canHover ? { backgroundColor: c().selected } : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  gap: space[4],
                  flexShrink: 1,
                  minWidth: 0,
                  cursor: "pointer",
                }}
              >
                <ChromeText>
                  <Icon
                    name={open() ? "down" : "right"}
                    size={icon.sm}
                    tone={open() ? "ink" : "muted"}
                  />
                  <Label variant="caption" tone={open() ? "ink" : "muted"}>
                    {label()}
                  </Label>
                </ChromeText>
              </View>
              <Label
                variant="caption"
                tone="faint"
                mono
                tabular
                style={{ flexShrink: 0 }}
              >
                {relativeTime(fold.entries.at(-1)!.createdAt)}
              </Label>
            </View>
          </View>
        </View>
        <If when={open()}>
          <Each of={fold.entries} key={(entry) => entry.id}>
            {(entry, idx) => (
              <Line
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
        testID={`task-comment-${message.entry.id}`}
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
                  .map(
                    (id) => host.agent(id)?.name ?? uiText("taskDeletedAgent"),
                  )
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
              <ChromeText>
                <Label variant="caption" tone="muted">
                  {full()
                    ? uiText("collapseFullText")
                    : uiText("expandFullText")}
                </Label>
              </ChromeText>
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
        of={segments()}
        key={(segment) =>
          segment.kind === "stepper"
            ? `s-${segment.id}`
            : // A row is drawn once per key: a comment the host later says more about (its
              // pictures were not shown to an agent) is drawn again. A comment sent from here is
              // keyed by its client id, so the host's row takes the place of the one on its way.
              `${rowKey(segment.entry)}:${unseenCount(segment.entry)}`
        }
      >
        {(segment) => {
          const at = segment();
          if (at.kind === "message")
            return <Message entry={at.entry} head={at.head} />;
          return (
            <View
              testID={`task-stepper-${at.id}`}
              style={{
                flexDirection: "column",
                paddingTop: space[8],
                paddingBottom: space[4],
              }}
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
                      <Updates
                        entries={s.entries}
                        isFirst={isFirst()}
                        isLast={isLast()}
                      />
                    );
                  return (
                    <Line entry={s.entry} first={isFirst()} last={isLast()} />
                  );
                }}
              </Each>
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
