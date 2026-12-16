import type {
  BoardTaskDetail,
  LlmModel,
  PluginView,
  RoutineSummary,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { createLanguagePreference, LanguageSettings } from "../../src/i18n";
import { NextDesktopCompatibilityNotice } from "../../src/next/navigation/client-update-notice";
import { AutomationsPage } from "../../src/next/pages/automations";
import { NextCaptainModelControls } from "../../src/next/pages/chat/captain-model-controls";
import { PluginsPage } from "../../src/next/pages/plugins";
import { SetStatusBanner } from "../../src/next/pages/settings/settings-primitives";
import { NextTaskLiveRunStrip } from "../../src/next/pages/tasks/task-run-process";
import {
  NextNotificationHost,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette, row } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";

function makeLiveTask(runId: string): BoardTaskDetail {
  const now = Date.now();
  return {
    id: `task-${runId}`,
    number: 1065,
    title: "Restrained banner verification",
    description: "",
    status: "in_progress",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "gold",
    conversationId: null,
    projectId: null,
    runStatus: "running",
    runStartedAt: now - 8_000,
    comments: 0,
    createdAt: now - 60_000,
    updatedAt: now - 8_000,
    runs: [
      {
        id: runId,
        agentId: null,
        status: "running",
        queueReason: null,
        machineId: "mac-1",
        sessionId: `sess-${runId}`,
        continuesRunId: null,
        workspace: null,
        nudged: false,
        error: null,
        createdAt: now - 9_000,
        startedAt: now - 8_000,
        finishedAt: null,
      },
    ],
    artifacts: [],
  } as unknown as BoardTaskDetail;
}

type BannerView = "primitives" | "plugins" | "automations";

function Fixture() {
  const host = createHost();
  const lang = createLanguagePreference();
  lang.set("en");
  const view = signal<BannerView>("primitives");

  const now = Date.now();
  const models: LlmModel[] = [
    {
      id: "claude-sonnet",
      connector: "anthropic",
      name: "Claude Sonnet",
      reasoning: true,
      reasoningEfforts: ["low", "medium", "high"],
      thinkingMode: "both",
      status: "available",
      available: true,
    },
    {
      id: "tiny",
      connector: "openai",
      name: "Tiny",
      reasoning: false,
      status: "available",
      available: true,
    },
  ];

  const pluginsFixture: PluginView[] = [
    {
      name: "code-review-kit",
      version: "1.4.2",
      description: "Automated code review skill.",
      source: {
        kind: "git",
        repo: "https://github.com/eta-market/code-review-kit",
        rev: "main",
        sha: "a1b2c3d4",
        path: ".",
      },
      enabled: false,
      state: "ready",
      problem: null,
      reports: [],
      skills: [{ name: "pr-review", description: "Review PRs" }],
      servers: [],
      requires: [],
      machines: [],
      fields: [],
      headers: [],
      agents: [{ id: "gold", name: "Golden" }],
    } as unknown as PluginView,
  ];

  const routinesFixture: RoutineSummary[] = [
    {
      id: "r1",
      name: "Daily CI patrol",
      schedule: { kind: "daily", time: "09:00" },
      trigger: null,
      timezone: "Europe/Berlin",
      enabled: true,
      nextRunAt: now + 3_600_000,
      revising: false,
      unseenReports: 0,
      unseenFailures: 1,
      createdAt: now - 86_400_000,
      updatedAt: now - 120_000,
      runs: [],
    } as unknown as RoutineSummary,
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["captain.setSetting", "tasks.interrupt", "routines.update"],
    targets: {
      ...s.targets,
      llm: { sections: { models }, revisions: {}, version: 0 },
      plugins: {
        sections: { list: pluginsFixture },
        revisions: {},
        version: 0,
      },
      routines: {
        sections: {
          list: routinesFixture,
          status: { captainOn: false, reason: "supervisor_off" },
        },
        revisions: {},
        version: 0,
      },
      "routines.r1": {
        sections: { info: routinesFixture[0], briefs: [], runs: [] },
        revisions: {},
        version: 0,
      },
      agents: {
        sections: {
          list: [
            {
              id: "captain",
              name: "Captain",
              instructions: "",
              persona: "",
              runtime: "eta",
              model: "llm:claude-sonnet",
              thinkingLevel: "high",
              machineId: null,
              plugins: [],
              skippedPlugins: [],
              systemRole: "captain",
              avatarSeed: null,
              avatarSeeds: [],
              home: "/tmp/captain",
              homeProjectId: null,
              status: "idle",
              createdAt: now - 60_000,
              updatedAt: now - 10_000,
            },
            {
              id: "gold",
              name: "Golden",
              instructions: "",
              persona: "",
              runtime: "eta",
              model: "llm:claude-sonnet",
              thinkingLevel: "high",
              machineId: null,
              plugins: [],
              skippedPlugins: [],
              systemRole: null,
              avatarSeed: null,
              avatarSeeds: [],
              home: "/tmp/gold",
              homeProjectId: null,
              status: "idle",
              createdAt: now - 60_000,
              updatedAt: now - 10_000,
            },
          ],
        },
        revisions: {},
        version: 0,
      },
      captain: {
        sections: {
          identity: {
            agentId: "captain",
            name: "Captain",
            home: "/tmp/captain",
            model: "llm:claude-sonnet",
            conversationId: "captain-chat",
            createdAt: now - 60_000,
          },
        },
        revisions: {},
        version: 0,
      },
      "agents.captain": {
        sections: {
          agent: {
            id: "captain",
            name: "Captain",
            instructions: "",
            persona: "",
            runtime: "eta",
            model: "llm:claude-sonnet",
            thinkingLevel: "high",
            machineId: null,
            plugins: [],
            skippedPlugins: [],
            systemRole: "captain",
            avatarSeed: null,
            avatarSeeds: [],
            home: "/tmp/captain",
            homeProjectId: null,
            status: "idle",
            createdAt: now - 60_000,
            updatedAt: now - 10_000,
          },
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.error.set("Host connection failed");
  host.errorDetail.set("ECONNREFUSED 127.0.0.1:4312");
  host.call = async <T,>(target: string, action: string) => {
    if (target === "routines" && action === "update") {
      throw new Error("Host offline: cannot update routine");
    }
    if (
      target === "plugins" &&
      (action === "composioConnected" || action === "composioAdded")
    ) {
      return { status: "ready", slugs: [] } as T;
    }
    if (target === "plugins" && action === "composioPlugins") {
      return { plugins: [] } as T;
    }
    return {} as T;
  };

  const compactTask = makeLiveTask("run-compact");
  const fullTask = makeLiveTask("run-full");
  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <LanguageSettings.Provider value={lang}>
      <Host.Provider value={host}>
        <Palette.Provider value={c}>
          <View
            style={{
              ...grow,
              position: "relative",
              backgroundColor: c().canvas,
            }}
          >
            <View
              style={{
                ...row,
                gap: space[8],
                paddingHorizontal: space[12],
                paddingVertical: space[4],
                borderBottomWidth: 1,
                borderColor: c().border,
              }}
            >
              {(["primitives", "plugins", "automations"] as const).map(
                (tab) => (
                  <View
                    testID={`banner-view-${tab}`}
                    role="button"
                    accessibilityLabel={`View ${tab}`}
                    onPress={() => view.set(tab)}
                    style={{
                      paddingHorizontal: space[8],
                      paddingVertical: space[2],
                    }}
                  >
                    <NextText variant="caption">{tab}</NextText>
                  </View>
                ),
              )}
            </View>

            <If when={view() === "primitives"}>
              <NextScroll style={{ flex: 1 }}>
                <View style={{ padding: space[16], gap: space[12] }}>
                  <NextStatusBanner
                    testID="banner-info"
                    tone="info"
                    message="Enabled · 1 skill · 0 MCP servers"
                  />
                  <NextStatusBanner
                    testID="banner-success"
                    tone="success"
                    message="Connected to host · configuration synced"
                  />
                  <NextStatusBanner
                    testID="banner-warning"
                    tone="warning"
                    message="Source mode does not support self-update"
                  />
                  <NextStatusBanner
                    testID="banner-danger"
                    tone="danger"
                    title="Action required"
                    detail="billing: Internal error"
                  />
                  <NextStatusBanner
                    testID="banner-neutral"
                    tone="neutral"
                    message="No live work running"
                  />
                  <NextStatusBanner
                    testID="banner-canvas"
                    tone="danger"
                    surface="canvas"
                    lead="Blocked"
                    message="Missing API credentials"
                  />
                  <NextStatusBanner
                    testID="banner-flush"
                    tone="warning"
                    flush="top"
                    message="Queued notices remain"
                  />

                  <SetStatusBanner
                    testID="set-banner-muted"
                    tone="muted"
                    text="Checking updates"
                  />
                  <SetStatusBanner
                    testID="set-banner-green"
                    tone="green"
                    text="Plugins synced"
                  />
                  <SetStatusBanner
                    testID="set-banner-warning"
                    tone="warning"
                    text="Unsaved warning"
                  />
                  <SetStatusBanner
                    testID="set-banner-red"
                    tone="red"
                    text="Connection refused"
                    detail="Retry on 127.0.0.1:8787"
                  />

                  <View testID="live-strip-compact">
                    <NextTaskLiveRunStrip
                      task={compactTask}
                      executorName="Golden"
                      compact
                    />
                  </View>
                  <View testID="live-strip-full">
                    <NextTaskLiveRunStrip
                      task={fullTask}
                      executorName="Golden"
                    />
                  </View>

                  <NextCaptainModelControls />

                  <NextText variant="caption" tone="muted">
                    Status banner test fixture
                  </NextText>
                </View>
              </NextScroll>
              <NextDesktopCompatibilityNotice
                applicationVersion="0.8.0"
                onDismiss={() => {}}
              />
              <NextNotificationHost />
            </If>

            <If when={view() === "plugins"}>
              <PluginsPage
                initialScene="local"
                initialPlugin="code-review-kit"
                onSettings={() => {}}
              />
            </If>

            <If when={view() === "automations"}>
              <AutomationsPage />
            </If>
          </View>
        </Palette.Provider>
      </Host.Provider>
    </LanguageSettings.Provider>
  );
}

mount(Fixture);
