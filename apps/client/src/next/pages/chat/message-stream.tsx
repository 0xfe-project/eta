import type {
  ArtifactView,
  AttachmentView,
  BoardTaskView,
  MemberView,
  MessageView,
  TaskResults,
} from "@eta/client-contracts";
import type { MentionRef } from "@eta/client-contracts/composer-markdown";
import type { ScrollRef, ViewRef } from "nsh";
import {
  publishedRefs,
  savedArtifacts,
  savedSteps,
  uniqueArtifactRefs,
} from "@eta/client-contracts";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { mentionLabel } from "@eta/client-contracts/composer-target";
import { effect, platform, reduceMotion, signal, View } from "nsh";
import { useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  draftData,
  draftTitle,
  messageProcessSteps,
  taskExecutorId,
  taskStatusLabel,
} from "../../../shared/chat-helpers";
import { messageTime } from "../../../shared/message-time";
import { openArtifactInBrowser } from "../../../shared/preview-url";
import { animateFollow } from "../../../shared/scroll-follow";
import { colors, focusRing, isDarkCanvas, row } from "../../../shared/theme";
import { nextShadow, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextMarkdown,
  NextScroll,
  NextText,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 .chat-col max-width is 780px, bottom padding 136px clears docked composer
const chatColMaxWidth = 780;
const chatBottomPad = 136;
// design-value: concept v73 .att-tile fixed height is 102px for equal-height horizontal cards
const attachmentTileHeight = 102;
const attachmentTileBasis = 220;
const attachmentTileMax = 260;
// design-value: concept v73 .wf-av is 20px
const messageAvatarSize = 20;
// design-value: concept v73 user bubble max-width is 80%
const userBubbleMaxWidth = "80%";
// Threshold (px) from the bottom within which the stream stays auto-pinned.
const scrollPinThreshold = 64;

function attachedFiles(message: MessageView): AttachmentView[] {
  return Array.isArray(message.data?.attachments)
    ? (message.data.attachments as AttachmentView[])
    : [];
}

interface ResolvedAttachment {
  key: string;
  kind: "artifact" | "task" | "draft";
  typeLabel: string;
  pillText: string;
  pillTone: "blue" | "green" | "warning" | "red" | "muted";
  title: string;
  meta: string;
  artifact?: ArtifactView;
  artifactVersion?: number;
  task?: BoardTaskView;
  draftMessage?: MessageView;
  draftPending?: boolean;
}

function pillColors(
  tone: ResolvedAttachment["pillTone"],
  c: ReturnType<ReturnType<typeof colors>>,
) {
  switch (tone) {
    case "blue":
      return { bg: c.blueFill, fg: "blue" as const };
    case "green":
      return { bg: c.greenFill, fg: "green" as const };
    case "warning":
      return { bg: c.warningFill, fg: "warningInk" as const };
    case "red":
      return { bg: c.redFill, fg: "red" as const };
    default:
      return { bg: c.selected, fg: "mutedInk" as const };
  }
}

function taskPillTone(status: string): ResolvedAttachment["pillTone"] {
  switch (status) {
    case "in_progress":
      return "green";
    case "in_review":
      return "blue";
    case "blocked":
      return "red";
    default:
      return "muted";
  }
}

function AttachmentTile(props: {
  item: ResolvedAttachment;
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const hovered = signal(false);
  const busy = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  function attachContextMenu(node: ViewRef | null) {
    if (!node || platform.os !== "web") return;
    const item = props.item;
    if (item.kind !== "artifact" || !item.artifact) return;
    const artifact = item.artifact;
    const version = item.artifactVersion;
    const el = node as unknown as {
      addEventListener?: (
        type: string,
        fn: (e: {
          ctrlKey?: boolean;
          metaKey?: boolean;
          preventDefault?: () => void;
        }) => void,
      ) => void;
    };
    el.addEventListener?.("contextmenu", (event) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault?.();
        void host.action(() =>
          openArtifactInBrowser(host, artifact.id, version),
        );
      }
    });
  }

  async function confirmDraft() {
    const msg = props.item.draftMessage;
    if (!msg || busy()) return;
    busy.set(true);
    const data = draftData(msg);
    await host.action(() =>
      host.call<TaskResults["confirmDraft"]>("tasks", "confirmDraft", {
        conversationId: msg.conversationId,
        messageId: msg.id,
        edits: {
          title: draftTitle(msg),
          description: data.description ?? "",
          status: data.status ?? "todo",
        },
      }),
    );
    busy.set(false);
  }

  async function rejectDraft() {
    const msg = props.item.draftMessage;
    if (!msg || busy()) return;
    busy.set(true);
    await host.action(() =>
      host.call("tasks", "discardDraft", {
        conversationId: msg.conversationId,
        messageId: msg.id,
      }),
    );
    busy.set(false);
  }

  function handlePress() {
    const item = props.item;
    if (item.kind === "artifact" && item.artifact) {
      props.onOpenArtifact(item.artifact, item.artifactVersion);
    } else if (item.kind === "task" && item.task) {
      props.onOpenTask(item.task.id);
    }
  }

  const clickable = () => props.item.kind !== "draft";
  const pill = () => pillColors(props.item.pillTone, c());

  return (
    <View
      ref={attachContextMenu}
      testID={`next-att-tile-${props.item.kind}`}
      role={clickable() ? "button" : undefined}
      accessibilityLabel={props.item.title}
      onPress={clickable() ? handlePress : undefined}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      focusVisibleStyle={clickable() ? focusRing(c()) : undefined}
      style={{
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: attachmentTileBasis,
        maxWidth: attachmentTileMax,
        height: attachmentTileHeight,
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderRadius: radius.lg,
        backgroundColor: c().canvas,
        boxShadow: hovered() ? [...shadowSet().float] : [...shadowSet().btn],
        justifyContent: "space-between",
        gap: space[4],
        cursor: clickable() ? "pointer" : "default",
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[4], minWidth: 0 }}>
          <KubaiIcon
            name={props.item.kind === "artifact" ? "artifact" : "tasks"}
            sm
          />
          <NextText variant="caption" tone="muted" weight={weight.strong} mono>
            {props.item.typeLabel}
          </NextText>
        </View>
        <View
          style={{
            paddingVertical: space[1],
            paddingHorizontal: space[4],
            borderRadius: radius.sm,
            backgroundColor: pill().bg,
            flexShrink: 0,
          }}
        >
          <NextText variant="caption" tone={pill().fg} weight={weight.medium}>
            {props.item.pillText}
          </NextText>
        </View>
      </View>

      <NextText variant="small" weight={weight.strong} lines={2}>
        {props.item.title}
      </NextText>

      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <NextText variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
          {props.item.meta}
        </NextText>

        <If
          when={props.item.kind === "draft" && props.item.draftPending}
          else={
            <KubaiIcon
              name={props.item.kind === "artifact" ? "external" : "right"}
              sm
            />
          }
        >
          <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
            <View
              testID="next-draft-reject-btn"
              role="button"
              accessibilityLabel={text("nextDiscard")}
              onPress={() => void rejectDraft()}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                cursor: "pointer",
              }}
            >
              <NextText variant="caption" tone="muted">
                {text("nextDiscard")}
              </NextText>
            </View>
            <View
              testID="next-draft-confirm-btn"
              role="button"
              accessibilityLabel={text("nextConfirm")}
              onPress={() => void confirmDraft()}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[2],
                paddingHorizontal: space[8],
                borderRadius: radius.sm,
                backgroundColor: c().button,
                cursor: "pointer",
              }}
            >
              <NextText
                variant="caption"
                tone="buttonInk"
                weight={weight.strong}
              >
                {text("nextConfirm")}
              </NextText>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

function AgentMessageRow(props: {
  message: MessageView;
  mentionRefs: MentionRef[];
  attachments: ResolvedAttachment[];
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const stepsOpen = signal(false);

  const agent = () => host.agent(props.message.agentId);
  const senderName = () =>
    agent()?.name ??
    (props.message.author === "captain" ? "Captain" : text("nextAgent"));
  const avatarSeed = () =>
    props.message.author === "captain"
      ? "captain"
      : (props.message.agentId ?? senderName());
  const processInfo = () => messageProcessSteps(props.message);

  return (
    <View style={{ gap: space[8] }}>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <WinkfoldAvatar seed={avatarSeed()} size={messageAvatarSize} />
          <NextText variant="small" weight={weight.strong} lines={1}>
            {senderName()}
          </NextText>
          <If when={props.message.author === "captain"}>
            <View
              style={{
                paddingVertical: space[1],
                paddingHorizontal: space[4],
                borderRadius: radius.sm,
                backgroundColor: c().selected,
              }}
            >
              <NextText variant="caption" tone="mutedInk">
                Captain
              </NextText>
            </View>
          </If>
        </View>
        <NextText variant="caption" tone="faint" mono tabular>
          {messageTime(props.message.createdAt, false)}
        </NextText>
      </View>

      <If when={processInfo()}>
        {(proc) => (
          <View style={{ gap: space[4] }}>
            <View
              testID="next-process-strip"
              role="button"
              accessibilityLabel={text("nextProcess")}
              accessibilityState={{ expanded: stepsOpen() }}
              onPress={() => stepsOpen.set(!stepsOpen())}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                justifyContent: "space-between",
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().surface,
                cursor: "pointer",
              }}
            >
              <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
                <KubaiIcon name="check" sm />
                <NextText variant="small" tone="mutedInk" lines={1}>
                  {`${text("nextProcess")} · ${proc().count}${proc().summary ? ` · ${proc().summary}` : ""}`}
                </NextText>
              </View>
              <KubaiIcon name={stepsOpen() ? "down" : "right"} sm />
            </View>

            <If when={stepsOpen()}>
              <View
                style={{
                  gap: space[4],
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  backgroundColor: c().surface,
                }}
              >
                <Each of={proc().items}>
                  {(step) => (
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[12],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        mono
                        lines={1}
                        style={{ flex: 1 }}
                      >
                        {step().cmd}
                      </NextText>
                      <NextText
                        variant="caption"
                        tone={step().failed ? "red" : "green"}
                        mono
                      >
                        {step().res}
                      </NextText>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        )}
      </If>

      <If
        when={
          (props.message.text ?? "").trim() !== "" ||
          attachedFiles(props.message).length > 0
        }
      >
        <NextMarkdown
          text={{
            text: props.message.text ?? "",
            blocks: pasteBlocksOf(
              props.message.data ?? {},
              props.message.text ?? "",
            ),
            mentions: props.mentionRefs,
            files: attachedFiles(props.message),
          }}
        />
      </If>

      <If when={props.attachments.length > 0}>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            alignItems: "stretch",
            gap: space[8],
          }}
        >
          <Each of={props.attachments} key={(att) => att.key}>
            {(att) => (
              <AttachmentTile
                item={att()}
                onOpenArtifact={props.onOpenArtifact}
                onOpenTask={props.onOpenTask}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

/**
 * Desktop Chat message stream with centered 780px column, compact expandable process strip,
 * and equal-height horizontal attachment cards at message tail.
 */
export function NextMessageStream(props: {
  messages: MessageView[];
  members?: MemberView[];
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  let scrollRef: ScrollRef | undefined;
  let pinned = true;
  let viewportHeight = 0;
  let contentInnerHeight = 0;
  let hasInitialScrolled = false;
  let lastCount = 0;

  function scrollToBottom(animated: boolean) {
    if (!scrollRef || viewportHeight <= 0 || contentInnerHeight <= 0) return;
    const totalHeight = space[12] + contentInnerHeight + chatBottomPad;
    const targetY = Math.max(0, totalHeight - viewportHeight);
    scrollRef.scrollTo({ y: targetY, animated });
  }

  const mentionRefs = (): MentionRef[] => {
    const members = props.members ?? [];
    if (members.length === 0) return [];
    const named = members.map((m) => ({
      id: m.agentId,
      name: host.agent(m.agentId)?.name ?? m.agentId,
    }));
    return named.map((m) => ({
      id: m.id,
      label: mentionLabel(m, named),
    }));
  };

  effect(() => {
    const msgs = props.messages;
    if (msgs.length === 0) {
      pinned = true;
      hasInitialScrolled = false;
      lastCount = 0;
      return;
    }
    if (msgs.length > lastCount) {
      const newest = msgs[msgs.length - 1];
      if (newest?.author === "user") {
        pinned = true;
        scrollToBottom(hasInitialScrolled && animateFollow(reduceMotion()));
      }
    }
    lastCount = msgs.length;
  });

  function resolveAttachments(message: MessageView): ResolvedAttachment[] {
    const out: ResolvedAttachment[] = [];
    const data = message.data ?? {};

    const refs = uniqueArtifactRefs([
      ...savedArtifacts(data),
      ...publishedRefs(savedSteps({ thinking: message.thinking ?? "", data })),
    ]);
    for (const ref of refs) {
      const artifact = host.artifacts().find((a) => a.id === ref.artifactId);
      if (!artifact) continue;
      const version = ref.version ?? artifact.versions[0]?.number;
      const publisher = artifact.publisherAgentId
        ? (host.agent(artifact.publisherAgentId)?.name ?? "")
        : "";
      out.push({
        key: `art:${artifact.id}:${version ?? "latest"}`,
        kind: "artifact",
        typeLabel: text("nextArtifacts"),
        pillText: version !== undefined ? `v${version}` : "LIVE",
        pillTone: "blue",
        title: artifact.title,
        meta: publisher
          ? `${publisher} · ${messageTime(artifact.updatedAt, false)}`
          : messageTime(artifact.updatedAt, false),
        artifact,
        artifactVersion: version,
      });
    }

    const taskId = typeof data.taskId === "string" ? data.taskId : undefined;
    if (
      taskId &&
      (message.kind === "task_card" ||
        (message.kind === "message" &&
          message.author === "captain" &&
          typeof data.captainAssignmentId === "string"))
    ) {
      const task = host.tasks().find((t) => t.id === taskId);
      if (task) {
        const execId = taskExecutorId(task);
        const assignee = execId ? (host.agent(execId)?.name ?? "") : "";
        out.push({
          key: `task:${task.id}`,
          kind: "task",
          typeLabel: `#${task.number}`,
          pillText: taskStatusLabel(task.status),
          pillTone: taskPillTone(task.status),
          title: task.title,
          meta: assignee || text("nextUnassigned"),
          task,
        });
      }
    }

    if (message.kind === "task_draft") {
      const data = draftData(message);
      const discarded = data.discarded === true;
      const assigneeId = data.assignee || message.agentId;
      const assigneeName = assigneeId
        ? (host.agent(assigneeId)?.name ?? assigneeId)
        : text("nextUnassigned");
      out.push({
        key: `draft:${message.id}`,
        kind: "draft",
        typeLabel: text("nextTaskDraft"),
        pillText: discarded
          ? text("nextDraftDiscarded")
          : text("nextDraftPending"),
        pillTone: discarded ? "muted" : "warning",
        title: draftTitle(message),
        meta: assigneeName,
        draftMessage: message,
        draftPending: !discarded,
      });
    }

    return out;
  }

  return (
    <NextScroll
      ref={(node) => {
        scrollRef = node ?? undefined;
      }}
      testID="next-chat-stream"
      style={{ flex: 1, minHeight: 0 }}
      scrollEventThrottle={16}
      onLayout={(event) => {
        viewportHeight = event.bounds.size.height;
        if (pinned && props.messages.length > 0 && contentInnerHeight > 0) {
          scrollToBottom(false);
          hasInitialScrolled = true;
        }
      }}
      onScroll={(event) => {
        viewportHeight = event.size.height;
        pinned =
          event.contentSize.height - event.offset.y - event.size.height <
          scrollPinThreshold;
      }}
      contentStyle={{
        paddingTop: space[12],
        paddingHorizontal: space[20],
        paddingBottom: chatBottomPad,
      }}
    >
      <View
        onLayout={(event) => {
          contentInnerHeight = event.bounds.size.height;
          if (!pinned || props.messages.length === 0) return;
          scrollToBottom(hasInitialScrolled && animateFollow(reduceMotion()));
          if (viewportHeight > 0) {
            hasInitialScrolled = true;
          }
        }}
        style={{
          width: "100%",
          maxWidth: chatColMaxWidth,
          alignSelf: "center",
          gap: space[20],
        }}
      >
        <If
          when={props.messages.length > 0}
          else={
            <View style={{ paddingVertical: space[48], alignItems: "center" }}>
              <NextText variant="small" tone="muted">
                {text("nextNoMessagesYet")}
              </NextText>
            </View>
          }
        >
          <Each of={props.messages} key={(m) => m.id}>
            {(msg) => {
              const isUser = () => msg().author === "user";
              return (
                <If
                  when={isUser()}
                  else={
                    <AgentMessageRow
                      message={msg()}
                      mentionRefs={mentionRefs()}
                      attachments={resolveAttachments(msg())}
                      onOpenArtifact={props.onOpenArtifact}
                      onOpenTask={props.onOpenTask}
                    />
                  }
                >
                  <View
                    style={{
                      ...row,
                      justifyContent: "flex-end",
                    }}
                  >
                    <View
                      style={{
                        backgroundColor: c().surface,
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        maxWidth: userBubbleMaxWidth,
                      }}
                    >
                      <NextMarkdown
                        text={{
                          text: msg().text ?? "",
                          blocks: pasteBlocksOf(
                            msg().data ?? {},
                            msg().text ?? "",
                          ),
                          mentions: mentionRefs(),
                          files: attachedFiles(msg()),
                        }}
                      />
                    </View>
                  </View>
                </If>
              );
            }}
          </Each>
        </If>
      </View>
    </NextScroll>
  );
}
