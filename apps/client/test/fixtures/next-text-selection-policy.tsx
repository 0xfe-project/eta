import type {
  BoardTaskDetail,
  CaptainOperationView,
  LogEntry,
  MarketPreview,
  TaskActivityView,
} from "@eta/client-contracts";
import type { NextInboxItem } from "../../src/shared/inbox-items";
import type { PipelineSpineVM } from "../../src/shared/routines/spine";
import type { TextSelectableProbeEntry } from "../../src/shared/text-selectable";
import { mount, Scroll, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NextEditorSkinScope } from "../../src/app/editor-skin";
import { PipelineSpine } from "../../src/next/pages/automations/pipeline-spine";
import { NextProposalCard } from "../../src/next/pages/chat/decision-cards";
import { NextInboxPreview } from "../../src/next/pages/inbox/inbox-preview";
import { PluginTrustPreviewBody } from "../../src/next/pages/plugins/market-preview-modal";
import { NextLogRow } from "../../src/next/pages/settings/diagnostics-logs";
import {
  SetButton,
  SetRow,
  SetSection,
} from "../../src/next/pages/settings/settings-primitives";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import {
  Modal,
  NextChromeText,
  NextDisclosure,
  NextFileTreeRow,
  NextPopover,
  NextSelect,
  NextText,
  SegControl,
} from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { TextSelectableProbe } from "../../src/shared/text-selectable";
import { palette, Palette } from "../../src/shared/theme";
import { Button } from "../../src/ui/button";
import { Modal as LegacyModal } from "../../src/ui/dialog";
import { Tabs } from "../../src/ui/tabs";
import { ChromeText, Label } from "../../src/ui/text";

const now = Date.now();

const sampleTaskDetail: BoardTaskDetail = {
  id: "task-sel-1",
  number: 1783,
  title: "Selectable task headline",
  description: "Detailed task description ready for drag selection.",
  status: "in_review",
  conversationId: "conv-1",
  projectId: null,
  parentId: null,
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "neon",
  workspace: { mode: "local", path: null, base: null, branch: null },
  dependsOn: [],
  dependents: [],
  subtasks: { total: 0, done: 0, inProgress: 0, blocked: 0 },
  waitingOn: [],
  runs: [],
  runStatus: null,
  artifacts: [],
  comments: 1,
  archivedAt: null,
  archivedBy: null,
  createdAt: now - 600_000,
  updatedAt: now - 60_000,
} as unknown as BoardTaskDetail;

const sampleActivity: TaskActivityView[] = [
  {
    id: "act-1",
    taskId: "task-sel-1",
    kind: "comment",
    actor: { kind: "agent", agentId: "neon" },
    body: "Activity comment body should be selectable.",
    data: {},
    createdAt: now - 30_000,
  } as unknown as TaskActivityView,
];

const sampleLog: LogEntry = {
  id: 42,
  at: now - 120_000,
  level: "warn",
  source: "host.diagnostics",
  fingerprint: "fp-sample",
  message: "Log summary row message text",
  detail: "Expanded diagnostic detail line for copying",
  traceId: "trace-42",
  attributes: { code: "E_SAMPLE" },
};

const samplePreview: MarketPreview = {
  name: "PluginPreviewName",
  version: "1.2.3",
  description: "Plugin preview description selectable",
  repo: "0xfe-project/eta",
  path: "plugins/demo",
  sha: "abc1234def5678",
  requires: ["node>=20"],
  servers: [],
  skills: [],
  proxy: null,
  reports: [],
  layout: null,
  fields: [],
};

const sampleSpine: PipelineSpineVM = {
  items: [
    {
      type: "step",
      hasConnector: false,
      step: {
        id: "step-1",
        index: 0,
        kind: "code",
        status: "failed",
        title: "Verify build output",
        icon: "terminal",
        iconTone: "darkSlate",
        durationLabel: "1.4s",
        commands: ["bun run typecheck"],
        preview: "Step preview text selectable for copy",
        error: "Diagnostic failure detail text",
        sessionId: null,
        agentId: null,
        skippedNote: null,
        expandable: true,
        defaultExpanded: true,
        dashedConnector: false,
      },
    },
  ],
};

const sampleOperation: CaptainOperationView = {
  id: "op-1",
  kind: "task_update",
  status: "pending",
  requiresApproval: true,
  payload: {
    description: "Proposal approval rationale text",
  },
  createdAt: now - 10_000,
  updatedAt: now - 10_000,
} as unknown as CaptainOperationView;

const sampleInboxItem: NextInboxItem = {
  id: "question:int-1",
  group: "question",
  variant: "question",
  timestamp: now - 10_000,
  agentId: "neon",
  conversationId: null,
  taskId: null,
  routineId: null,
  interaction: {
    id: "int-1",
    prompt: "Inbox preview summary text",
    options: ["InboxOptionChoice"],
    multi: false,
    status: "pending",
    createdAt: now - 10_000,
  } as never,
};

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  host.state.update(
    (prev) =>
      ({
        ...prev,
        status: "open",
        targets: {
          ...prev.targets,
          agents: list([
            {
              id: "neon",
              name: "Neon",
              model: "gemini-4-neon",
              runtime: "eta",
              status: "idle",
              avatar: null,
              createdAt: now - 600_000,
              updatedAt: now - 60_000,
            },
          ]),
          tasks: list([sampleTaskDetail]),
          "tasks.task-sel-1": {
            sections: {
              task: sampleTaskDetail,
              detail: sampleTaskDetail,
              activity: sampleActivity,
              runs: [],
            },
            revisions: {},
            version: 1,
          },
          conversations: list([]),
          projects: list([]),
          inbox: list([]),
          routines: list([]),
        },
      }) as unknown as typeof prev,
  );
  host.call = (() => new Promise(() => {})) as typeof host.call;

  const entries = new Map<symbol, TextSelectableProbeEntry>();
  const snapshot = signal("[]");
  let flushQueued = false;
  const flush = () => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      snapshot.set(
        JSON.stringify(
          Array.from(entries.values()).map((e) => ({
            testID: e.testID,
            text: e.text,
            selectable: e.selectable,
            userSelect: e.userSelect,
          })),
        ),
      );
    });
  };
  const probe = {
    upsert: (entry: TextSelectableProbeEntry) => {
      entries.set(entry.key, entry);
      flush();
    },
    remove: (key: symbol) => {
      entries.delete(key);
      flush();
    },
  };

  const view = signal<"primitives" | "task" | "inbox" | "legacy">("primitives");
  const tab = signal("board");
  const sel = signal("opt-a");
  const disclosureOpen = signal(true);
  const popoverOpen = signal(false);
  const modalOpen = signal(false);
  const legacyModalOpen = signal(false);
  const legacyTab = signal("one");
  const fileMenuCount = signal(0);
  const outerCtxCount = signal(0);
  const setButtonClicks = signal(0);

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <Palette.Provider value={() => palette("light")}>
          <NextEditorSkinScope>
            <TextSelectableProbe.Provider value={probe}>
              <View
                style={{ flex: 1 }}
                onContextMenu={() => outerCtxCount.update((n) => n + 1)}
              >
                <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
                  {(["primitives", "task", "inbox", "legacy"] as const).map(
                    (name) => (
                      <View
                        testID={`show-${name}`}
                        role="button"
                        onPress={() => view.set(name)}
                      >
                        <NextChromeText>
                          <NextText>{name}</NextText>
                        </NextChromeText>
                      </View>
                    ),
                  )}
                </View>

                <Scroll
                  style={{ flex: 1 }}
                  contentStyle={{ gap: 12, padding: 12 }}
                >
                  <If when={view() === "primitives"}>
                    <SetSection title="Settings Read-Only Section">
                      <SetRow
                        title="Settings Info Title"
                        description="Settings info description text"
                        trailing={
                          <SetButton
                            testID="policy-set-button"
                            label="Run Check"
                            onPress={() => setButtonClicks.update((n) => n + 1)}
                          />
                        }
                      />
                      <NextLogRow entry={sampleLog} divider />
                    </SetSection>

                    <SegControl
                      testID="policy-seg"
                      value={tab()}
                      options={[
                        { value: "board", label: "BoardTab" },
                        { value: "list", label: "ListTab" },
                      ]}
                      onChange={tab.set}
                    />

                    <NextSelect
                      testID="policy-select"
                      label="SelectOption"
                      value={sel()}
                      options={[
                        { value: "opt-a", label: "AlphaChoice" },
                        { value: "opt-b", label: "BetaChoice" },
                      ]}
                      onChange={sel.set}
                    />

                    <NextFileTreeRow
                      testID="policy-file-row"
                      name="README.md"
                      dir={false}
                      depth={0}
                      onPress={() => {}}
                      onContextMenu={() => fileMenuCount.update((n) => n + 1)}
                    />

                    <NextDisclosure
                      label="DisclosureTriggerLabel"
                      open={disclosureOpen()}
                      onOpenChange={disclosureOpen.set}
                    >
                      <NextText testID="policy-disc-body">
                        DisclosureBodyContent
                      </NextText>
                    </NextDisclosure>

                    <NextChromeText>
                      <NextPopover
                        open={popoverOpen()}
                        onOpenChange={popoverOpen.set}
                        trigger={
                          <View
                            testID="policy-popover-trigger"
                            role="button"
                            onPress={() => popoverOpen.update((v) => !v)}
                          >
                            <NextText testID="policy-popover-trigger-text">
                              PopoverTriggerLabel
                            </NextText>
                          </View>
                        }
                      >
                        <NextText testID="policy-popover-body">
                          PopoverBodyContent
                        </NextText>
                      </NextPopover>
                    </NextChromeText>

                    <NextChromeText>
                      <View
                        testID="policy-open-modal-btn"
                        role="button"
                        onPress={() => modalOpen.set(true)}
                      >
                        <NextText>OpenModalFromChrome</NextText>
                      </View>
                      <If when={modalOpen()}>
                        <Modal
                          testID="policy-modal"
                          title="ModalFromChromeTitle"
                          onClose={() => modalOpen.set(false)}
                          footer={
                            <View
                              role="button"
                              onPress={() => modalOpen.set(false)}
                            >
                              <NextText testID="policy-modal-footer-btn">
                                ModalFooterAction
                              </NextText>
                            </View>
                          }
                        >
                          <NextText testID="policy-modal-body">
                            ModalFromChromeBody
                          </NextText>
                        </Modal>
                      </If>
                    </NextChromeText>

                    <PluginTrustPreviewBody
                      name="PluginPreviewName"
                      version="1.2.3"
                      sourceLabel="Official"
                      description="Plugin preview description selectable"
                      repo="0xfe-project/eta"
                      path="plugins/demo"
                      author="Eta Team"
                      preview={samplePreview}
                      loading={false}
                      error=""
                    />

                    <PipelineSpine
                      spine={sampleSpine}
                      idPrefix="policy-spine"
                    />

                    <NextProposalCard operation={sampleOperation} />
                  </If>

                  <If when={view() === "task"}>
                    <View style={{ height: 420 }}>
                      <NextTaskDetailPane
                        taskId="task-sel-1"
                        isBoard={false}
                        onClose={() => {}}
                        onOpenInChat={() => {}}
                        onOpenModal={() => {}}
                      />
                    </View>
                  </If>

                  <If when={view() === "inbox"}>
                    <NextInboxPreview
                      item={sampleInboxItem}
                      onOpenTarget={() => {}}
                      onOpenTaskPage={() => {}}
                      onOpenRoutines={() => {}}
                    />
                  </If>

                  <If when={view() === "legacy"}>
                    {/* Minimalist primitive checks */}
                    <Label testID="legacy-content-label">
                      LegacyContentLabel
                    </Label>
                    <Button label="LegacyActionButton" onPress={() => {}} />
                    <Tabs
                      value={legacyTab()}
                      options={[
                        { value: "one", label: "LegacyTabOne" },
                        { value: "two", label: "LegacyTabTwo" },
                      ]}
                      onChange={legacyTab.set}
                    />
                    <ChromeText>
                      <View
                        testID="legacy-open-modal-btn"
                        role="button"
                        onPress={() => legacyModalOpen.set(true)}
                      >
                        <Label>OpenLegacyModal</Label>
                      </View>
                      <If when={legacyModalOpen()}>
                        <LegacyModal
                          title="LegacyModalTitle"
                          onClose={() => legacyModalOpen.set(false)}
                        >
                          <Label testID="legacy-modal-body">
                            LegacyModalBody
                          </Label>
                        </LegacyModal>
                      </If>
                    </ChromeText>
                  </If>
                </Scroll>

                <View
                  style={{
                    flexDirection: "row",
                    gap: 8,
                    paddingHorizontal: 8,
                  }}
                >
                  <Text testID="policy-counters">{`counters:${JSON.stringify({
                    fileMenuCount: fileMenuCount(),
                    outerCtxCount: outerCtxCount(),
                    setButtonClicks: setButtonClicks(),
                  })}`}</Text>
                </View>

                <View style={{ height: 1, overflow: "hidden" }}>
                  <Text>{`probe:${snapshot()}`}</Text>
                </View>
              </View>
            </TextSelectableProbe.Provider>
          </NextEditorSkinScope>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
