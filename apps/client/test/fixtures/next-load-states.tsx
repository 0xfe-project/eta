import type {
  AgentView,
  BoardTaskView,
  ConversationSummary,
  MachineView,
  PluginView,
} from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { Button } from "../../src/components";
import { uiText } from "../../src/i18n";
import { NextSidebar } from "../../src/next/navigation/sidebar";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { InstalledScene } from "../../src/next/pages/plugins/installed-scene";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { ModelServicesSection } from "../../src/next/pages/settings/crud-models";
import { NextTasksPage } from "../../src/next/pages/tasks/tasks-page";
import { NextEmptyState, NextListSkeleton } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { useLoadState } from "../../src/services/load-status";

type Scene =
  | "primitive"
  | "sidebar"
  | "chat"
  | "tasks"
  | "settings-agents"
  | "settings-models"
  | "plugins";

function PrimitiveProbe() {
  const load = useLoadState({
    targets: () => ["tasks"],
    op: "tasks.list",
  });
  return (
    <NextEmptyState
      testID="probe-empty-state"
      size="page"
      load={load}
      loading={<NextListSkeleton label={uiText("loadingTasks")} />}
      empty={{
        icon: "tasks",
        title: "All clear",
        description: "Nothing left to do.",
      }}
    />
  );
}

function Fixture() {
  const host = createHost();
  const scene = signal<Scene>("primitive");
  const retries = signal(0);
  const selectedConv = signal("conv-1");

  host.retry = () => retries.set(retries() + 1);
  host.wake = () => retries.set(retries() + 1);
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["tasks.list"],
  }));

  const setReady = (target: string, sections: Record<string, unknown>) =>
    host.state.update((state) => {
      const { [target]: _drop, ...restMissing } = state.missing;
      return {
        ...state,
        status: "open",
        missing: restMissing,
        targets: {
          ...state.targets,
          [target]: { version: 1, revisions: {}, sections },
        },
      };
    });

  const setMissing = (target: string) =>
    host.state.update((state) => ({
      ...state,
      status: "open",
      missing: { ...state.missing, [target]: true },
    }));

  const setOffline = () => {
    host.disconnected.set(true);
    host.state.update((state) => ({
      ...state,
      status: "reconnecting",
    }));
  };

  const setUnsupported = () => {
    host.disconnected.set(false);
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: ["other.op"],
    }));
  };

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
          <Button
            label="Scene Primitive"
            onPress={() => scene.set("primitive")}
          />
          <Button label="Scene Sidebar" onPress={() => scene.set("sidebar")} />
          <Button label="Scene Chat" onPress={() => scene.set("chat")} />
          <Button label="Scene Tasks" onPress={() => scene.set("tasks")} />
          <Button
            label="Scene Settings Agents"
            onPress={() => scene.set("settings-agents")}
          />
          <Button
            label="Scene Settings Models"
            onPress={() => scene.set("settings-models")}
          />
          <Button label="Scene Plugins" onPress={() => scene.set("plugins")} />
          <Button label="Set Offline" onPress={setOffline} />
          <Button label="Set Unsupported" onPress={setUnsupported} />
          <Button label="Fail Tasks" onPress={() => setMissing("tasks")} />
          <Button
            label="Ready Tasks Empty"
            onPress={() => setReady("tasks", { list: [] as BoardTaskView[] })}
          />
          <Button
            label="Fail Conversations"
            onPress={() => setMissing("conversations")}
          />
          <Button
            label="Ready Conversations Empty"
            onPress={() =>
              setReady("conversations", { list: [] as ConversationSummary[] })
            }
          />
          <Button
            label="Fail Conv1"
            onPress={() => setMissing("conversations.conv-1")}
          />
          <Button
            label="Ready Conv1 Empty"
            onPress={() =>
              setReady("conversations.conv-1", {
                info: { id: "conv-1", kind: "group", name: "Alpha" },
                timeline: { messages: [], held: [] },
                members: [],
              })
            }
          />
          <Button label="Fail Agents" onPress={() => setMissing("agents")} />
          <Button
            label="Ready Agents Empty"
            onPress={() => {
              setReady("machines", { list: [] as MachineView[] });
              setReady("agents", { list: [] as AgentView[] });
            }}
          />
          <Button
            label="Fail Providers"
            onPress={() => setMissing("providers")}
          />
          <Button
            label="Ready Providers Empty"
            onPress={() => setReady("providers", { config: { providers: [] } })}
          />
          <Button label="Fail Plugins" onPress={() => setMissing("plugins")} />
          <Button
            label="Ready Plugins Empty"
            onPress={() => setReady("plugins", { list: [] as PluginView[] })}
          />
          <Button label={`Retries ${retries()}`} onPress={() => {}} />
        </View>

        <View style={{ flex: 1 }}>
          <If when={scene() === "primitive"}>
            <PrimitiveProbe />
          </If>
          <If when={scene() === "sidebar"}>
            <NextSidebar
              page="chat"
              selectedConversation={selectedConv()}
              collapsed={false}
              onToggleCollapse={() => {}}
              onNavigate={() => {}}
              onSelectConversation={selectedConv.set}
              onAddHost={() => {}}
              onManageHosts={() => {}}
            />
          </If>
          <If when={scene() === "chat"}>
            <NextChatPage
              conversationId="conv-1"
              onNavigateCaptain={() => {}}
            />
          </If>
          <If when={scene() === "tasks"}>
            <NextTasksPage onOpenTaskInChat={() => {}} />
          </If>
          <If when={scene() === "settings-agents"}>
            <AgentsSection />
          </If>
          <If when={scene() === "settings-models"}>
            <ModelServicesSection />
          </If>
          <If when={scene() === "plugins"}>
            <InstalledScene
              selectedName=""
              onSelect={() => {}}
              onOpenMarket={() => {}}
              onAddGit={() => {}}
            />
          </If>
        </View>
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
