import type {
  AgentView,
  BoardTaskView,
  ConversationSummary,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import { colorScheme, host as nshHost, mount, signal, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { AttachmentTileRefProbe } from "../../src/next/pages/chat/message-stream";
import { NextInboxPreview } from "../../src/next/pages/inbox/inbox-preview";
import { NextText } from "../../src/next/ui";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { createHost, Host } from "../../src/services/host";
import { buildInboxItems } from "../../src/shared/inbox-items";
import { palette, Palette, row } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";

const now = Date.now();

interface ProbeEntry {
  mounts: number;
  unmounts: number;
  firstNode: ViewRef | null;
  latestNode: ViewRef | null;
  sameRef: boolean;
}

function Fixture() {
  const etaHost = createHost();
  const viewMode = signal<"chat" | "inbox">("chat");
  const dockedTaskId = signal("");
  const openedTaskId = signal("");
  const inflight = signal("none");
  const lastEdits = signal("none");
  const probeEntries = signal<string[]>([]);

  const probeMap = new Map<string, ProbeEntry>();
  function formatProbe(): string[] {
    return [...probeMap.entries()].map(
      ([k, v]) =>
        `${k}:m=${v.mounts},u=${v.unmounts},same=${String(v.sameRef)}`,
    );
  }

  function recordProbe(key: string, node: ViewRef | null) {
    const prev = probeMap.get(key) ?? {
      mounts: 0,
      unmounts: 0,
      firstNode: null,
      latestNode: null,
      sameRef: true,
    };
    if (node) {
      const first = prev.firstNode ?? node;
      probeMap.set(key, {
        mounts: prev.mounts + 1,
        unmounts: prev.unmounts,
        firstNode: first,
        latestNode: node,
        sameRef: prev.sameRef && Object.is(first, node),
      });
    } else {
      probeMap.set(key, {
        ...prev,
        unmounts: prev.unmounts + 1,
        latestNode: null,
      });
    }
    queueMicrotask(() => probeEntries.set(formatProbe()));
  }

  const conv: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "drafts-group",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 6,
        status: "idle",
      },
      {
        agentId: "gold",
        sessionId: "sess-gold",
        lastSeq: 6,
        status: "idle",
      },
    ],
    lastSeq: 6,
    readSeq: 6,
    unread: 0,
    preview: "Drafts waiting",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const initialMessages: MessageView[] = [
    {
      id: "m-user-1",
      conversationId: "conv-1",
      seq: 1,
      author: "user",
      agentId: null,
      kind: "message",
      text: "Please draft tasks for review.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 40_000,
      updatedAt: now - 40_000,
    },
    {
      id: "m-agent-1",
      conversationId: "conv-1",
      seq: 2,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Here is the confirmable draft:",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {},
      createdAt: now - 30_000,
      updatedAt: now - 30_000,
    },
    {
      id: "draft-confirm",
      conversationId: "conv-1",
      seq: 3,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {
        title: "Confirm draft in-place",
        description: "Verify single AttachmentTile across Wire delta gap",
        assignee: "gold",
        status: "todo",
        turnMessageId: "m-agent-1",
      },
      createdAt: now - 29_000,
      updatedAt: now - 29_000,
    },
    {
      id: "m-agent-2",
      conversationId: "conv-1",
      seq: 4,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "Here is the discardable draft:",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {},
      createdAt: now - 25_000,
      updatedAt: now - 25_000,
    },
    {
      id: "draft-discard",
      conversationId: "conv-1",
      seq: 5,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {
        title: "Discard draft in-place",
        description: "Verify discard spinner and settled transition",
        assignee: "neon",
        status: "todo",
        turnMessageId: "m-agent-2",
      },
      createdAt: now - 24_000,
      updatedAt: now - 24_000,
    },
    {
      id: "m-agent-3",
      conversationId: "conv-1",
      seq: 6,
      author: "agent",
      agentId: "neon",
      kind: "message",
      text: "And a modal/inbox draft:",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {},
      createdAt: now - 20_000,
      updatedAt: now - 20_000,
    },
    {
      id: "draft-modal",
      conversationId: "conv-1",
      seq: 7,
      author: "agent",
      agentId: "neon",
      kind: "task_draft",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-user-1",
      replyToId: "m-user-1",
      data: {
        title:
          "Redesign NextTaskDraftModal into document-first Linear-style review layout with full wrapping heading",
        description: [
          "## Overview",
          "Replace the form-heavy dialog with a clean document-first review surface:",
          "",
          "- Minimal top bar with compact eyebrow and Preview / Edit toggle",
          "- Full wrapping bold heading directly above a quiet inline metadata row",
          "- Unboxed scrollable Markdown body occupying 65%+ of the modal viewport",
          "- Consolidated decision footer with status segmented control and primary Confirm",
          "",
          "## Verification",
          "- Verify Desktop (`1280x800`), Tablet (`840x900`), and Phone (`390x844`)",
          "- Verify Light and Dark palettes with zero overflow or clipped buttons",
        ].join("\n"),
        assignee: "neon",
        workspace: "worktree",
        base: "origin/main",
        status: "todo",
        turnMessageId: "m-agent-3",
      },
      createdAt: now - 19_000,
      updatedAt: now - 19_000,
    },
  ];

  const agents = [
    {
      id: "neon",
      name: "Neon",
      model: "claude-sonnet-4",
    },
    {
      id: "gold",
      name: "Gold",
      model: "claude-sonnet-4",
    },
  ] as unknown as AgentView[];

  const members: MemberView[] = conv.participants;

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  etaHost.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      agents: list(agents),
      tasks: {
        sections: {
          list: [] as BoardTaskView[],
          drafts: [
            initialMessages[2]!,
            initialMessages[4]!,
            initialMessages[6]!,
          ],
        },
        revisions: {},
        version: 0,
      },
      artifacts: list([]),
      machines: list([]),
      inbox: list([]),
      captain: {
        sections: { operations: [] },
        revisions: {},
        version: 0,
      },
      routines: list([]),
      "conversations.conv-1": {
        sections: {
          info: {
            id: "conv-1",
            kind: "group",
            name: "drafts-group",
            archived: false,
            stewardId: "neon",
          },
          timeline: {
            messages: initialMessages,
            held: [],
            hasMore: false,
          },
          members: list(members),
        },
        revisions: {},
        version: 1,
      },
    },
  }));

  let pendingConfirm:
    | {
        messageId: string;
        confirmedMsg: MessageView;
        confirmedTask: BoardTaskView;
        resolve: (value: unknown) => void;
      }
    | undefined;
  let lastConfirmed:
    | {
        messageId: string;
        confirmedMsg: MessageView;
        confirmedTask: BoardTaskView;
      }
    | undefined;
  let pendingDiscard:
    | {
        messageId: string;
        discardedMsg: MessageView;
        resolve: (value: unknown) => void;
      }
    | undefined;

  function taskMetaFor(msgId: string) {
    if (msgId === "draft-confirm") return { id: "task-901", number: 901 };
    if (msgId === "draft-discard") return { id: "task-902", number: 902 };
    return { id: "task-903", number: 903 };
  }

  etaHost.call = (async (target: string, action: string, args?: unknown) => {
    const record = (args ?? {}) as Record<string, unknown>;
    if (target === "tasks" && action === "confirmDraft") {
      const msgId = String(record.messageId ?? "");
      const edits = (record.edits ?? {}) as Record<string, unknown>;
      const tl = etaHost.state().targets["conversations.conv-1"]?.sections
        .timeline as { messages: MessageView[] } | undefined;
      const old = tl?.messages.find((m) => m.id === msgId);
      if (!old) return {};
      const meta = taskMetaFor(msgId);
      const title =
        typeof edits.title === "string" && edits.title.trim()
          ? edits.title.trim()
          : String(old.data.title ?? msgId);
      const status = typeof edits.status === "string" ? edits.status : "todo";
      const branch = typeof edits.branch === "string" ? `:${edits.branch}` : "";
      lastEdits.set(`${msgId}:${status}:${title}${branch}`);
      const assigneeId =
        typeof old.data.assignee === "string"
          ? old.data.assignee
          : (old.agentId ?? "neon");
      const confirmedMsg: MessageView = {
        ...old,
        kind: "task_card",
        revision: old.revision + 1,
        data: {
          taskId: meta.id,
          number: meta.number,
          title,
          status,
          runStatus: null,
          conversationId: "conv-1",
          comments: 0,
          summary: "",
          artifacts: [],
          turnMessageId: old.data.turnMessageId,
        },
      };
      const confirmedTask = {
        id: meta.id,
        number: meta.number,
        title,
        status,
        createdBy: { kind: "agent", agentId: "neon" },
        assigneeAgentId: assigneeId,
        conversationId: "conv-1",
        runStatus: null,
        runStartedAt: null,
        comments: 0,
        createdAt: now,
        updatedAt: now,
      } as unknown as BoardTaskView;

      inflight.set(`confirm:${msgId}`);
      return await new Promise<unknown>((resolve) => {
        pendingConfirm = {
          messageId: msgId,
          confirmedMsg,
          confirmedTask,
          resolve,
        };
      });
    }

    if (target === "tasks" && action === "discardDraft") {
      const msgId = String(record.messageId ?? "");
      const tl = etaHost.state().targets["conversations.conv-1"]?.sections
        .timeline as { messages: MessageView[] } | undefined;
      const old = tl?.messages.find((m) => m.id === msgId);
      if (!old) return {};
      const discardedMsg: MessageView = {
        ...old,
        revision: old.revision + 1,
        data: { ...old.data, discarded: true },
      };
      inflight.set(`discard:${msgId}`);
      return await new Promise<unknown>((resolve) => {
        pendingDiscard = {
          messageId: msgId,
          discardedMsg,
          resolve,
        };
      });
    }

    if (target === "tasks" && action === "get") {
      const taskId = String(record.taskId ?? "");
      return {
        task: {
          id: taskId,
          number: 901,
          title: "Confirm draft in-place",
          status: "todo",
          createdBy: { kind: "agent", agentId: "neon" },
          assigneeAgentId: "gold",
          conversationId: "conv-1",
          runStatus: null,
          comments: 0,
          runs: [],
          subtasks: [],
          dependsOnDetails: [],
          createdAt: now,
          updatedAt: now,
        },
        events: [],
      };
    }

    return {};
  }) as typeof etaHost.call;

  function resolveConfirmOnly() {
    if (!pendingConfirm) return;
    const item = pendingConfirm;
    pendingConfirm = undefined;
    lastConfirmed = {
      messageId: item.messageId,
      confirmedMsg: item.confirmedMsg,
      confirmedTask: item.confirmedTask,
    };
    inflight.set("none");
    item.resolve({
      task: {
        ...item.confirmedTask,
        runs: [],
        subtasks: [],
        dependsOnDetails: [],
      },
      message: item.confirmedMsg,
    });
  }

  function pushConvAfterConfirm() {
    if (!lastConfirmed) return;
    const { messageId, confirmedMsg } = lastConfirmed;
    etaHost.state.update((s) => {
      const convTarget = s.targets["conversations.conv-1"]!;
      const tl = convTarget.sections.timeline as {
        messages: MessageView[];
        held: MessageView[];
        hasMore: boolean;
      };
      const tasksTarget = s.targets.tasks!;
      const curDrafts = (tasksTarget.sections.drafts as MessageView[]) ?? [];
      return {
        ...s,
        targets: {
          ...s.targets,
          tasks: {
            ...tasksTarget,
            sections: {
              ...tasksTarget.sections,
              drafts: curDrafts.filter((d) => d.id !== messageId),
            },
          },
          "conversations.conv-1": {
            ...convTarget,
            sections: {
              ...convTarget.sections,
              timeline: {
                ...tl,
                messages: tl.messages.map((m) =>
                  m.id === messageId ? confirmedMsg : m,
                ),
              },
            },
          },
        },
      };
    });
  }

  function pushTaskListCatchup() {
    if (!lastConfirmed) return;
    const task: BoardTaskView = {
      ...lastConfirmed.confirmedTask,
      status: "in_progress",
    };
    etaHost.state.update((s) => {
      const tasksTarget = s.targets.tasks!;
      const curList = (tasksTarget.sections.list as BoardTaskView[]) ?? [];
      return {
        ...s,
        targets: {
          ...s.targets,
          tasks: {
            ...tasksTarget,
            sections: {
              ...tasksTarget.sections,
              list: [...curList.filter((t) => t.id !== task.id), task],
            },
          },
          [`tasks.${task.id}`]: {
            sections: {
              task: {
                ...task,
                runs: [],
                subtasks: [],
                dependsOnDetails: [],
              },
              activity: [],
            },
            revisions: {},
            version: 1,
          },
        },
      };
    });
  }

  function resolveDiscardOnly() {
    if (!pendingDiscard) return;
    const item = pendingDiscard;
    pendingDiscard = undefined;
    inflight.set("none");
    item.resolve({ message: item.discardedMsg });
  }

  nshHost.on("resolve-confirm", resolveConfirmOnly);
  nshHost.on("push-conv-confirm", pushConvAfterConfirm);
  nshHost.on("push-task-confirm", pushTaskListCatchup);
  nshHost.on("resolve-discard", resolveDiscardOnly);
  nshHost.on("set-view", (mode) => {
    viewMode.set(mode === "inbox" ? "inbox" : "chat");
  });

  const inboxItem = () => {
    const drafts =
      (etaHost.state().targets.tasks?.sections.drafts as
        | MessageView[]
        | undefined) ?? [];
    const items = buildInboxItems({
      pending: [],
      tasks: [],
      drafts,
      operations: [],
      routines: [],
    });
    return (
      items.find((it) => it.id === "d:draft-modal") ?? {
        id: "d:draft-modal",
        group: "task" as const,
        variant: "draft" as const,
        title: "Modal and Inbox draft",
        conversationId: "conv-1",
        taskId: null,
        routineId: null,
        agentId: "neon",
        timestamp: now,
        message: initialMessages[6]!,
      }
    );
  };

  const c = () => palette(colorScheme());

  return (
    <Host.Provider value={etaHost}>
      <EtaQueryProvider host={etaHost}>
        <Palette.Provider value={c}>
          <AttachmentTileRefProbe.Provider value={recordProbe}>
            <View style={{ flex: 1, height: "100%" }}>
              <View
                testID="test-status-bar"
                style={{
                  ...row,
                  gap: space[12],
                  paddingHorizontal: space[8],
                  paddingVertical: space[2],
                }}
              >
                <NextText variant="caption">
                  {`inflight:${inflight()}`}
                </NextText>
                <NextText variant="caption">{`edits:${lastEdits()}`}</NextText>
                <NextText variant="caption">
                  {`opened:${openedTaskId()}`}
                </NextText>
                <View testID="probe-summary" style={{ ...row, gap: space[8] }}>
                  <Each of={probeEntries()}>
                    {(entry) => (
                      <NextText variant="caption">{entry()}</NextText>
                    )}
                  </Each>
                </View>
              </View>

              <If
                when={viewMode() === "chat"}
                else={
                  <NextInboxPreview
                    item={inboxItem()}
                    onOpenTarget={() => {}}
                    onOpenTaskPage={() => {}}
                    onOpenRoutines={() => {}}
                  />
                }
              >
                <NextChatPage
                  conversationId="conv-1"
                  dockedTaskId={dockedTaskId()}
                  onDockedTaskChange={(tid) => {
                    openedTaskId.set(tid);
                    dockedTaskId.set(tid);
                  }}
                  onNavigateCaptain={() => {}}
                />
              </If>
            </View>
          </AttachmentTileRefProbe.Provider>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
