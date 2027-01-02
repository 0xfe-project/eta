import type {
  AgentView,
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  CaptainOperationView,
  ConversationSummary,
  InteractionView,
  MessageView,
  RoutineSummary,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import type { NextInboxItem } from "../../src/shared/inbox-items";
import { WireError } from "@eta/client-contracts/wire";
import { keymap, mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Workspace } from "../../src/app/workspace";
import { Button } from "../../src/components";
import {
  NextProposalCard,
  NextQuestionCard,
  NextRoutineDraftCard,
  NextTaskDraftModal,
} from "../../src/next/pages/chat/decision-cards";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { NextInboxPreview } from "../../src/next/pages/inbox/inbox-preview";
import { NextTaskBackgroundList } from "../../src/next/pages/tasks/task-run-process";
import { NextTaskRunConfirm } from "../../src/next/pages/tasks/task-run-confirm";
import { TaskRunConfirm } from "../../src/pages/tasks/run-confirm";
import { Proposal, Question } from "../../src/pages/chat/approvals";
import { ArtifactPreview } from "../../src/pages/chat/artifacts/preview";
import { Message } from "../../src/pages/chat/message";
import { PanelTask } from "../../src/pages/chat/panel-task";
import { PendingBoard } from "../../src/pages/chat/pending-board";
import { TaskDraftDetail } from "../../src/pages/chat/task-draft-detail";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const now = Date.now();
const noop = () => {};

const group = {
  id: "group",
  projectId: "p1",
  kind: "group",
  name: "Launch",
  archived: false,
  stewardId: null,
  participants: [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 0, status: "idle" },
  ],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: now,
  updatedAt: now,
} satisfies ConversationSummary;

const message = (patch: Partial<MessageView>): MessageView => ({
  id: "m1",
  conversationId: "group",
  seq: 1,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {},
  createdAt: now,
  updatedAt: now,
  ...patch,
});

const taskDraft = message({
  id: "draft-1",
  kind: "task_draft",
  data: {
    title: "Ship it",
    description: "Do the thing",
    status: "todo",
    assignee: "ada",
  },
});

const routineDraft = message({
  id: "routine-draft-1",
  kind: "routine_draft",
  data: { name: "Nightly", brief: "Look at CI", scheduleText: "Daily" },
});

const working = message({ id: "reply-1", status: "working" });

const interaction = (
  patch: Partial<InteractionView> = {},
): InteractionView => ({
  id: "q1",
  sessionId: "s-ada",
  questionId: "c-q1",
  agentId: "ada",
  conversationId: "group",
  replyId: null,
  prompt: "Which way?",
  options: ["Left", "Right"],
  multi: false,
  status: "pending",
  answer: null,
  revision: 1,
  createdAt: now,
  updatedAt: now,
  ...patch,
});

const operation = {
  id: "op1",
  kind: "create_routine",
  status: "pending",
  requiresApproval: true,
  payload: { name: "Daily CI check", brief: "Look at CI" },
  createdAt: now,
  updatedAt: now,
} as unknown as CaptainOperationView;

const task = (patch: Partial<BoardTaskView> = {}) =>
  ({
    id: "t1",
    number: 7,
    title: "Fix the build",
    status: "in_review",
    createdBy: { kind: "user" },
    assigneeAgentId: "ada",
    conversationId: "group",
    runStatus: "succeeded",
    comments: 0,
    createdAt: now,
    updatedAt: now,
    ...patch,
  }) as unknown as BoardTaskView;

const routine = {
  id: "r1",
  name: "Nightly audit",
  enabled: true,
  unseenReports: 1,
  unseenFailures: 0,
  runs: [{ id: "run-1", status: "sent", startedAt: now }],
} as unknown as RoutineSummary;

const artifact = {
  id: "art-1",
  title: "Report",
  versions: [
    { number: 2, viewer: "iframe", shareUrl: null, archiveUrl: "/artifacts/a" },
    { number: 1, viewer: "iframe", shareUrl: null, archiveUrl: "/artifacts/a" },
  ],
} as unknown as ArtifactView;

const sharedArtifact = {
  ...artifact,
  id: "art-2",
  versions: [
    {
      number: 1,
      viewer: "iframe",
      shareUrl: "https://share.example.com/a",
      archiveUrl: "/artifacts/a",
    },
  ],
} as unknown as ArtifactView;

const inboxBase = {
  timestamp: now,
  agentId: "ada",
  conversationId: "group",
  taskId: null,
  routineId: null,
};

const inboxItems: Record<string, NextInboxItem> = {
  question: {
    ...inboxBase,
    id: "q:q1",
    group: "question",
    variant: "question",
    interaction: interaction(),
  },
  review: {
    ...inboxBase,
    id: "t:t1",
    group: "task",
    variant: "review",
    taskId: "t1",
    task: task(),
  },
  blocked: {
    ...inboxBase,
    id: "t:t2",
    group: "task",
    variant: "blocked",
    taskId: "t2",
    task: task({ id: "t2", status: "blocked" }),
  },
  draft: {
    ...inboxBase,
    id: "d:draft-1",
    group: "task",
    variant: "draft",
    message: taskDraft,
  },
  "routine-draft": {
    ...inboxBase,
    id: "rd:routine-draft-1",
    group: "other",
    variant: "routine_draft",
    message: routineDraft,
  },
  proposal: {
    ...inboxBase,
    id: "p:op1",
    group: "other",
    variant: "proposal",
    operation,
  },
  routine: {
    ...inboxBase,
    id: "r:r1",
    group: "other",
    variant: "routine",
    routineId: "r1",
    routine,
  },
};

const section = (sections: Record<string, unknown>) => ({
  version: 1,
  revisions: {},
  sections,
});

const answers: Record<string, unknown> = {
  "inbox.answer": { interaction: {}, answered: true },
  "tasks.moveAnswer": {
    answer: { ambiguous: false, stopsRuns: true, choices: [], causes: [] },
  },
  "tasks.update": { task: {} },
  "tasks.rerun": { task: {}, run: {} },
  "tasks.comment": { task: {}, activity: {} },
  "tasks.unarchive": { task: {} },
  "tasks.confirmDraft": {
    task: { number: 9, title: "Ship it", status: "todo" },
    message: { ...taskDraft, revision: 2 },
  },
  "tasks.discardDraft": { message: { ...taskDraft, revision: 2 } },
  "routines.confirmDraft": { message: { ...routineDraft, revision: 2 } },
  "routines.discardDraft": { message: { ...routineDraft, revision: 2 } },
  "routines.seen": { routine: {} },
  "captain.decideOperation": { operation: {} },
  "captain.direct": { identity: {}, conversationId: "captain-chat" },
  "conversations.stop": { stopped: [] },
  "conversations.moveToTask": {},
  "sessions.stopTask": { stopped: true },
  "artifacts.preview": { url: "/preview/abc", expiresAt: now + 100_000 },
  "artifacts.share": { artifact: {}, url: "https://share.example.com/a" },
  "artifacts.unshare": { artifact: {} },
};

const views = [
  ...Object.keys(inboxItems).map((name) => `inbox-${name}`),
  "n-proposal",
  "n-question",
  "n-draft-modal",
  "n-routine-card",
  "n-stream",
  "n-tiles",
  "l-sheet-question",
  "l-sheet-proposal",
  "l-question",
  "l-question-multi",
  "l-proposal",
  "l-board-routine-draft",
  "l-board-review",
  "l-board-report",
  "l-message-draft",
  "l-message-routine",
  "l-message-stop",
  "l-draft-detail",
  "l-panel",
  "l-artifact",
  "l-shared",
  "l-workspace",
  "n-background",
];

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "https://example.invalid" });
  const view = signal("");
  const revision = signal(1);

  host.subscriptionWire.set({
    subscribe: () => noop,
  } as unknown as Wire);

  const detail = {
    ...task({ archivedAt: now } as Partial<BoardTaskView>),
    description: "",
    artifacts: [],
    runs: [],
    dependsOn: [],
    subtasks: [],
  } as unknown as BoardTaskDetail;

  const background = {
    ...detail,
    runs: [
      {
        id: "run-1",
        sessionId: "s-ada",
        kind: "execute",
        status: "running",
        createdAt: now,
      },
    ],
    pending: {
      tasks: [
        {
          id: "bg-1",
          name: "dev server",
          status: "running",
          startedAt: now,
          detail: "",
        },
      ],
    },
  } as unknown as BoardTaskDetail;

  const load = (name: string) => {
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: ["tasks.moveAnswer", "captain.direct", "conversations.moveToTask"],
      targets: {
        ...state.targets,
        agents: section({
          list: [
            { id: "ada", name: "Ada", runtime: "eta" },
          ] as unknown as AgentView[],
        }),
        conversations: section({
          list: name === "l-workspace" ? [] : [group],
        }),
        tasks: section({ list: [task({ archivedAt: null })] }),
        "tasks.t2": section({
          task: { ...detail, id: "t2", status: "blocked", archivedAt: null },
          activity: [] as TaskActivityView[],
        }),
        "tasks.t1": section({
          task: detail,
          activity: [] as TaskActivityView[],
        }),
        routines: section({ list: [routine] }),
        "routines.r1": section({ runs: routine.runs }),
        artifacts: section({ list: [artifact, sharedArtifact] }),
        "conversations.group": section({
          info: group,
          members: group.participants,
          timeline: { messages: [], hasMore: false, held: [] },
        }),
      },
    }));
  };

  const calls = signal<string[]>([]);
  const sentArgs = signal<string[]>([]);
  const events = signal<string[]>([]);
  const tiles = [
    message({ id: "ask", author: "user", agentId: null, text: "Check" }),
    message({
      id: "drafted",
      seq: 2,
      text: "Here are the drafts",
      rootMessageId: "ask",
      replyToId: "ask",
    }),
    ...["draft-1", "draft-2"].map((id, index) => ({
      ...taskDraft,
      id,
      seq: 3 + index,
      rootMessageId: "ask",
      replyToId: "ask",
      data: { ...taskDraft.data, title: id, turnMessageId: "drafted" },
    })),
  ];
  const waiting: {
    op: string;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  host.call = (<T,>(target: string, action: string, args?: unknown) => {
    const op = `${target}.${action}`;
    if (!(op in answers)) return Promise.resolve({} as T);
    calls.update((all) => [...all, op]);
    sentArgs.update((all) => [...all, `${op} ${JSON.stringify(args)}`]);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        op,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }) as typeof host.call;

  const note = (event: string) => events.update((all) => [...all, event]);
  keymap.bind(
    {
      f8: () => {
        const next = waiting.shift();
        const plainMove =
          next?.op === "tasks.moveAnswer" && view() === "l-board-review";
        next?.resolve(
          plainMove
            ? { answer: { ambiguous: false, stopsRuns: false } }
            : answers[next.op],
        );
      },
      f9: () =>
        waiting.shift()?.reject(new WireError("server", "refused by host")),
      f1: () => {
        const next = waiting.shift();
        next?.resolve(answers[next.op]);
      },
      f4: () => {
        const next = waiting.shift();
        next?.resolve({
          message: { ...taskDraft, id: "draft-2", revision: 2 },
        });
      },
      f6: () => revision.update((value) => value + 1),
      f5: () => host.address.set({ origin: "https://example.invalid" }),
    },
    { when: "always" },
  );

  const is = (name: string) => view() === name;
  const inboxView = () =>
    view().startsWith("inbox-") ? view().slice("inbox-".length) : "";
  const updated = (value: MessageView) => note(`updated:${value.id}`);
  const member = group.participants[0]!;
  const messageProps = {
    additions: [],
    canInsert: false,
    onInsert: noop,
    phone: false,
    members: [member],
    onArtifact: noop,
    onWidgetDraft: noop,
    onTask: noop,
    onReadDraft: noop,
    registerAction: () => noop,
  };
  const board = {
    layout: "desktop" as const,
    questions: [],
    proposals: [],
    reviews: [],
    load: {
      status: () => "ready" as const,
      shown: () => "empty" as const,
      failure: () => undefined,
      retry: noop,
      retrying: () => false,
      why: () => "",
    },
  };

  return (
    <EtaQueryProvider host={host}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            <Each of={views}>
              {(name) => (
                <Button
                  label={`show ${name()}`}
                  onPress={() => {
                    load(name());
                    view.set(name());
                  }}
                />
              )}
            </Each>
          </View>
          <Text>{`calls: ${calls().join(" ")}`}</Text>
          <Text>{`sent: ${sentArgs().join(" ;; ")}`}</Text>
          <Text>{`events: ${events().join(" ")}`}</Text>
          <Text>{`row: ${host.tasks()[0]?.status ?? ""} ${host.tasks()[0]?.archivedAt == null ? "live" : "archived"}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join(" | ")}`}</Text>
          <View style={{ flex: 1 }}>
            <Each of={inboxView() ? [inboxView()] : []} key={(name) => name}>
              {(name) => (
                <NextInboxPreview
                  item={inboxItems[name()]!}
                  onOpenTarget={noop}
                  onOpenTaskPage={noop}
                  onOpenRoutines={noop}
                />
              )}
            </Each>
            <If when={is("n-proposal")}>
              <NextProposalCard operation={operation} />
            </If>
            <If when={is("n-question")}>
              <NextQuestionCard
                interaction={interaction({ id: `q${revision()}` })}
              />
            </If>
            <If when={is("n-draft-modal")}>
              <NextTaskDraftModal
                draft={{ ...taskDraft, revision: revision() }}
                onClose={() => note("closed")}
                onUpdated={updated}
              />
            </If>
            <If when={is("n-routine-card")}>
              <NextRoutineDraftCard
                draft={routineDraft}
                onEdit={noop}
                onUpdated={updated}
              />
            </If>
            <If when={is("n-stream")}>
              <NextMessageStream
                conversationId="group"
                messages={[{ ...working, id: `reply-${revision()}` }]}
                members={[{ ...member, status: "working" }]}
                onOpenArtifact={noop}
                onOpenTask={noop}
              />
            </If>
            <If when={is("n-tiles")}>
              <NextMessageStream
                conversationId="group"
                messages={tiles}
                members={[member]}
                onOpenArtifact={noop}
                onOpenTask={noop}
                onMessageUpdated={updated}
              />
            </If>
            <If when={is("l-sheet-question")}>
              <Question
                item={interaction()}
                sheet
                wide
                onDone={() => note("done")}
              />
            </If>
            <If when={is("l-sheet-proposal")}>
              <Proposal
                operation={operation}
                sheet
                wide
                onDone={() => note("done")}
              />
            </If>
            <If when={is("l-question")}>
              <Question item={interaction()} />
            </If>
            <If when={is("l-question-multi")}>
              <Question item={interaction({ multi: true })} />
            </If>
            <If when={is("l-proposal")}>
              <Proposal operation={operation} />
            </If>
            <If when={is("l-board-routine-draft")}>
              <PendingBoard {...board} routineDrafts={[routineDraft]} />
            </If>
            <If when={is("l-board-review")}>
              <PendingBoard {...board} reviews={[task()]} />
            </If>
            <If when={is("l-board-report")}>
              <PendingBoard {...board} reports={[routine]} />
            </If>
            <If when={is("l-message-draft")}>
              <Message item={taskDraft} {...messageProps} />
            </If>
            <If when={is("l-message-routine")}>
              <Message item={routineDraft} {...messageProps} />
            </If>
            <If when={is("l-message-stop")}>
              <Message item={working} {...messageProps} />
            </If>
            <If when={is("l-draft-detail")}>
              <TaskDraftDetail
                message={taskDraft}
                phone={false}
                onClose={() => note("closed")}
              />
            </If>
            <If when={is("l-panel")}>
              <PanelTask
                id="t1"
                layout="desktop"
                onClose={noop}
                onTask={noop}
                onArtifact={noop}
              />
            </If>
            <If when={is("l-artifact")}>
              <ArtifactPreview
                artifact={artifact}
                layout="desktop"
                onClose={noop}
              />
            </If>
            <If when={is("l-shared")}>
              <ArtifactPreview
                artifact={sharedArtifact}
                layout="desktop"
                onClose={noop}
              />
            </If>
            <If when={is("n-background")}>
              <NextTaskBackgroundList task={background} />
            </If>
            <If when={is("l-workspace")}>
              <Workspace
                layout="desktop"
                theme="system"
                onTheme={noop}
                paletteId="default"
                onPalette={noop}
                flavor="mocha"
                onFlavor={noop}
                chatWidth="standard"
                onChatWidth={noop}
                chatRail={false}
                onChatRail={noop}
                onFonts={noop}
                onConnect={noop}
                onboardingManaged
              />
            </If>
          </View>
          <NextTaskRunConfirm />
          <TaskRunConfirm layout="desktop" />
        </View>
      </Host.Provider>
    </EtaQueryProvider>
  );
}

mount(Fixture);
