import type {
  AgentView,
  ConversationSummary,
  ConversationWatchView,
  MachineView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import { WireError } from "@eta/client-contracts/wire";
import { keymap, mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import {
  ArchiveGroup,
  RenameGroup,
  ResetConversationContext,
} from "../../src/navigation/group-actions";
import {
  NextArchiveGroupModal,
  NextRenameGroupModal,
  NextResetConversationContextModal,
} from "../../src/next/navigation/group-actions";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { NextHeldMessages } from "../../src/next/pages/chat/held-messages";
import { MemberInspectModal } from "../../src/next/pages/chat/member-inspect-modal";
import { NextMembersTab } from "../../src/next/pages/chat/members-tab";
import { NextNewConversation } from "../../src/next/pages/chat/new-conversation";
import { NextReplyWatches } from "../../src/next/pages/chat/reply-watches";
import { ComposerRecipients } from "../../src/pages/chat/composer-recipients";
import { Conversation } from "../../src/pages/chat/conversation";
import { HeldMessages } from "../../src/pages/chat/held-messages";
import { ConversationMembers } from "../../src/pages/chat/member-list";
import { InviteAgents } from "../../src/pages/chat/members";
import { RemoveMember } from "../../src/pages/chat/remove-member";
import { ReplyWatches } from "../../src/pages/chat/reply-watches";
import { BackgroundTasks } from "../../src/pages/chat/run/background-tasks";
import { NewConversation } from "../../src/pages/new-conversation";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const now = Date.now();

const members: MemberView[] = [
  { agentId: "ada", sessionId: "s-ada", lastSeq: 0, status: "idle" },
  { agentId: "bo", sessionId: null, lastSeq: 0, status: "idle" },
];

const summary = (patch: Partial<ConversationSummary> = {}) =>
  ({
    id: "group",
    projectId: "p1",
    kind: "group",
    name: "Launch",
    archived: false,
    stewardId: "bo",
    participants: members,
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: null,
    createdAt: now,
    updatedAt: now,
    ...patch,
  }) satisfies ConversationSummary;

const held = {
  id: "h1",
  conversationId: "group",
  seq: 1,
  kind: "message",
  author: "user",
  agentId: null,
  text: "earlier",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: ["ada"],
  rootMessageId: null,
  replyToId: null,
  data: { woke: ["ada"] },
  createdAt: now,
  updatedAt: now,
} as unknown as MessageView;

const later = {
  ...held,
  id: "h2",
  seq: 2,
  text: "later",
} as unknown as MessageView;

const pair: MemberView[] = [
  members[0]!,
  { agentId: "bo", sessionId: "s-bo", lastSeq: 0, status: "idle" },
];

const busyPair: MemberView[] = pair.map((member) => ({
  ...member,
  status: "working",
}));

const watch = {
  id: "w1",
  agentId: "ada",
  mode: "timer",
  summary: "the build",
  nextCheckAt: now + 3_600_000,
  deadlineAt: now + 3_600_000,
} as unknown as ConversationWatchView;

const machine = {
  id: "m1",
  name: "studio",
  kind: "primary",
  status: "online",
  os: "linux",
  platform: "linux-x64",
} as unknown as MachineView;

const section = (sections: Record<string, unknown>) => ({
  version: 1,
  revisions: {},
  sections,
});

const answers: Record<string, unknown> = {
  "conversations.invite": { conversation: {} },
  "conversations.remove": { conversation: {} },
  "conversations.stop": { stopped: [] },
  "conversations.releaseSession": { released: true },
  "conversations.setSteward": { conversation: {} },
  "conversations.cancelWatch": { cancelled: true },
  "conversations.recall": { recalled: true },
  "conversations.update": { conversation: {} },
  "conversations.resetContext": { cleared: 1 },
  "conversations.send": { held: [] },
  "conversations.create": { conversation: { id: "c-new" } },
  "projects.create": { project: { id: "p-new" } },
  "projects.createManaged": {
    project: { id: "p-managed", path: "/home/dev/.eta/group/q2-plan" },
    existed: false,
  },
  "places.mkdir": { path: "/work/fresh", display: "/work/fresh" },
  "sessions.compact": { session: "s-ada", compacted: true },
  "sessions.stopTask": { stopped: true },
};

const places: Record<string, unknown> = {
  "places.capabilities": {
    flavor: "posix",
    home: "/home/dev",
    git: true,
    gh: "missing",
    mkdir: true,
    cloneParent: { path: "/work", display: "/work" },
  },
  "places.resolve": {
    path: "/work/fresh",
    display: "/work/fresh",
    exists: true,
    directory: true,
  },
  "places.search": { matches: [] },
  "places.list": {
    path: "/work",
    display: "/work",
    parent: null,
    crumbs: [{ name: "work", path: "/work", display: "/work" }],
    entries: [],
    truncated: false,
    drives: [],
  },
};

const views = [
  "l-list",
  "l-invite",
  "l-remove",
  "l-rename",
  "l-archive",
  "l-reset",
  "l-held",
  "l-watch",
  "l-recipients",
  "l-bg",
  "l-new",
  "l-chat",
  "l-pair",
  "n-working",
  "n-members",
  "n-held",
  "n-watch",
  "n-inspect",
  "n-rename",
  "n-archive",
  "n-reset",
  "n-new",
  "n-chat",
];

const noop = () => {};

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const view = signal("");
  const open = signal(true);

  const load = (name: string) => {
    const archived = name.endsWith("-chat");
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: [
        "conversations.create",
        "conversations.invite",
        "conversations.releaseSession",
        "conversations.update",
        "conversations.resetContext",
        "places.resolve",
        "places.search",
        "places.list",
        "places.capabilities",
        "places.mkdir",
        "projects.createManaged",
      ],
      targets: {
        ...state.targets,
        agents: section({
          list: [
            { id: "ada", name: "Ada", runtime: "acp.fake" },
            { id: "bo", name: "Bo", runtime: "eta", model: "north:shared" },
            { id: "cy", name: "Cy", runtime: "eta", model: "south:shared" },
            { id: "dee", name: "Dee", runtime: "eta", model: "north:shared" },
          ] as unknown as AgentView[],
        }),
        machines: section({ list: [machine] }),
        projects: section({ list: [] }),
        places: section({
          recent: [
            {
              machineId: "m1",
              path: "/work/fresh",
              display: "/work/fresh",
              name: "Fresh",
              projectId: null,
              parent: { path: "/work", display: "/work" },
            },
          ],
        }),
        conversations: section({ list: [summary({ archived })] }),
        "conversations.group": section({
          info: summary({ archived }),
          members,
          timeline: { messages: [], hasMore: false, held: [] },
        }),
        "sessions.s-ada": section({
          tasks: [],
          background: [
            {
              id: "bg-1",
              name: "dev server",
              status: "running",
              startedAt: now,
              detail: "",
            },
          ],
        }),
      },
    }));
  };
  host.subscriptionWire.set({
    subscribe: () => noop,
  } as unknown as Wire);

  const calls = signal<string[]>([]);
  const sentArgs = signal<string[]>([]);
  const events = signal<string[]>([]);
  const timeouts = signal<string[]>([]);
  const waiting: {
    op: string;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  host.call = (<T,>(
    target: string,
    action: string,
    args?: unknown,
    options?: { timeoutMs?: number },
  ) => {
    const op = `${target}.${action}`;
    if (!(op in answers)) return Promise.resolve((places[op] ?? {}) as T);
    calls.update((all) => [...all, op]);
    if (op === "sessions.compact")
      timeouts.update((all) => [...all, String(options?.timeoutMs)]);
    sentArgs.update((all) => [...all, `${op} ${JSON.stringify(args)}`]);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        op,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }) as typeof host.call;

  const hostProject = (path: string) =>
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        projects: section({
          list: [
            {
              id: "p-new",
              kind: "project",
              archived: false,
              machineId: "m1",
              path,
              name: "Fresh",
              display: path,
            },
          ],
        }),
      },
    }));

  const note = (event: string) => events.update((all) => [...all, event]);
  const close = () => {
    note(`${view()}:closed`);
    open.set(false);
  };
  const resolve = (value?: unknown) => {
    const next = waiting.shift();
    next?.resolve(value ?? answers[next.op]);
  };
  const refuse = () =>
    waiting.shift()?.reject(new WireError("server", "refused"));
  keymap.bind(
    {
      f7: () => resolve({ recalled: false, stopped: false, released: false }),
      f8: () => resolve(),
      f9: refuse,
      f5: () => hostProject("/private/work/fresh"),
      f6: () => hostProject("/work/fresh"),
    },
    { when: "always" },
  );

  const is = (name: string) => view() === name && open();
  const chat = {
    onTask: noop,
    onRelatedTask: noop,
    onAccessLost: noop,
    onRoutines: noop,
    onCloseTask: noop,
  };
  const busyGroup = () =>
    summary({ participants: [{ ...members[0]!, status: "working" }] });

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
                    open.set(true);
                  }}
                />
              )}
            </Each>
          </View>
          <Text>{`calls: ${calls().join(" ")}`}</Text>
          <Text>{`sent: ${sentArgs().join(" ;; ")}`}</Text>
          <Text>{`events: ${events().join(" ")}`}</Text>
          <Text>{`timeouts: ${timeouts().join(" ")}`}</Text>
          <Text>{`row: ${host.conversations()[0]?.archived ?? ""}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join(" | ")}`}</Text>
          <Text>{`tones: ${activeToasts()
            .map((toast) => toast.tone)
            .join(" ")}`}</Text>
          <If when={is("l-list")}>
            <ConversationMembers
              members={members}
              group
              info={summary()}
              expandedSession=""
              onToggleSteps={noop}
              onInspect={noop}
              onInvite={noop}
              onRemove={noop}
            />
          </If>
          <If when={is("l-pair")}>
            <ConversationMembers
              members={pair}
              group
              info={summary({ participants: pair })}
              expandedSession=""
              onToggleSteps={noop}
              onInspect={noop}
              onInvite={noop}
              onRemove={noop}
            />
          </If>
          <If when={is("n-working")}>
            <NextMembersTab
              conversationId="group"
              conversationName="Launch"
              isGroup
              archived={false}
              stewardId="bo"
              members={busyPair}
              tasks={[]}
              onOpenTask={noop}
              onOpenCaptain={noop}
            />
          </If>
          <If when={is("l-invite")}>
            <InviteAgents
              conversationId="group"
              members={members}
              layout="desktop"
              onClose={close}
            />
          </If>
          <If when={is("l-remove")}>
            <RemoveMember
              info={summary()}
              members={members}
              phone={false}
              agentId="ada"
              onClose={close}
            />
          </If>
          <If when={is("l-rename")}>
            <RenameGroup group={summary()} phone={false} onClose={close} />
          </If>
          <If when={is("l-archive")}>
            <ArchiveGroup
              group={busyGroup()}
              phone={false}
              onClose={close}
              onArchived={(id) => note(`archived:${id}`)}
            />
          </If>
          <If when={is("l-reset")}>
            <ResetConversationContext
              conversation={summary()}
              onClose={close}
            />
          </If>
          <If when={is("l-held")}>
            <HeldMessages
              messages={[held, later]}
              conversationId="group"
              phone={false}
              sending={[]}
              onPullBack={() => note("pulled")}
              onRetry={noop}
              onEdit={noop}
              onDiscard={noop}
              onSettled={() => note("settled")}
            />
          </If>
          <If when={is("l-watch")}>
            <ReplyWatches
              conversationId="group"
              messageId="r1"
              watches={[watch]}
              phone={false}
            />
          </If>
          <If when={is("l-recipients")}>
            <ComposerRecipients
              phone={false}
              tablet={false}
              members={[
                { ...members[0]!, status: "working", activeReplyId: "r1" },
                members[1]!,
              ]}
              mentions={null}
              recipients={["ada"]}
              running={["ada"]}
              names="Ada"
              waitsFor=""
              onChangeMentions={noop}
              onToggleRecipient={noop}
              conversationId="group"
            />
          </If>
          <If when={is("l-bg")}>
            <BackgroundTasks session="s-ada" phone={false} inset={0} />
          </If>
          <If when={is("l-new")}>
            <NewConversation
              layout="desktop"
              onClose={close}
              onOpen={(id) => note(`opened:${id}`)}
            />
          </If>
          <If when={is("l-chat")}>
            <Conversation id="group" layout="desktop" {...chat} />
          </If>
          <If when={is("n-members")}>
            <NextMembersTab
              conversationId="group"
              conversationName="Launch"
              isGroup
              archived={false}
              stewardId="bo"
              members={members}
              tasks={[]}
              onOpenTask={noop}
              onOpenCaptain={noop}
            />
          </If>
          <If when={is("n-held")}>
            <NextHeldMessages
              messages={[held, later]}
              sending={[]}
              conversationId="group"
              onPullBack={() => note("pulled")}
              onRetry={noop}
              onEdit={noop}
              onDiscard={noop}
              onSettled={() => note("settled")}
            />
          </If>
          <If when={is("n-watch")}>
            <NextReplyWatches
              conversationId="group"
              messageId="r1"
              watches={[watch]}
            />
          </If>
          <If when={is("n-inspect")}>
            <MemberInspectModal member={members[0]!} onClose={close} />
          </If>
          <If when={is("n-rename")}>
            <NextRenameGroupModal group={summary()} onClose={close} />
          </If>
          <If when={is("n-archive")}>
            <NextArchiveGroupModal
              group={busyGroup()}
              onClose={close}
              onArchived={(id) => note(`archived:${id}`)}
            />
          </If>
          <If when={is("n-reset")}>
            <NextResetConversationContextModal
              conversation={summary()}
              onClose={close}
            />
          </If>
          <If when={is("n-new")}>
            <NextNewConversation
              onClose={close}
              onOpen={(id) => note(`opened:${id}`)}
            />
          </If>
          <If when={is("n-chat")}>
            <NextChatPage conversationId="group" onNavigateCaptain={noop} />
          </If>
          <NotificationHost />
        </View>
      </Host.Provider>
    </EtaQueryProvider>
  );
}

mount(Fixture);
