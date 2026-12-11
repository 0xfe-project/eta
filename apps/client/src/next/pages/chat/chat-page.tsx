import type {
  ArtifactView,
  ConversationInfo,
  MachineView,
  MemberView,
  MessageView,
  TaskResults,
  TimelineSection,
} from "@eta/client-contracts";
import type { NextRightTab } from "./right-sidebar";
import { effect, signal, View, WebView } from "nsh";
import { Input } from "nsh/base";
import { useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { FileScope } from "../../../services/local-files";
import {
  openArtifactInBrowser,
  resolveArtifactPreviewUrl,
} from "../../../shared/preview-url";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  isDarkCanvas,
  nextSansFont,
  row,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, Modal, NextText } from "../../ui";
import { NextChatHeader } from "./chat-header";
import { NextComposer } from "./composer";
import { NextMessageStream } from "./message-stream";
import { NextRightSidebar } from "./right-sidebar";

const artifactModalWidth = 780;
// design-value: artifact preview modal height
const artifactModalHeight = "78%";
const previewFrameHeight = 480;
const descriptionMinHeight = 88;
// design-value: concept v73 form input font size 13px
const inputFontSize = 13;

function ArtifactPreviewModal(props: {
  artifact: ArtifactView;
  version?: number;
  onClose: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const url = signal<string | undefined>(undefined);
  const loading = signal(true);

  effect(() => {
    const id = props.artifact.id;
    const version = props.version;
    loading.set(true);
    void resolveArtifactPreviewUrl(host, id, version)
      .then((resolved) => {
        url.set(resolved?.href);
        loading.set(false);
      })
      .catch(() => {
        loading.set(false);
      });
  });

  return (
    <Modal
      testID="next-artifact-preview-modal"
      title={props.artifact.title}
      subtitle={props.version !== undefined ? `v${props.version}` : undefined}
      width={artifactModalWidth}
      panelStyle={{ height: artifactModalHeight }}
      headerActions={
        <View
          role="button"
          accessibilityLabel={text("nextOpenInBrowser")}
          onPress={() =>
            void host.action(() =>
              openArtifactInBrowser(host, props.artifact.id, props.version),
            )
          }
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="external" sm />
          <NextText variant="caption" tone="mutedInk">
            {text("nextOpen")}
          </NextText>
        </View>
      }
      onClose={props.onClose}
    >
      <If
        when={!loading() ? url() : undefined}
        else={
          <View style={{ paddingVertical: space[32], alignItems: "center" }}>
            <NextText variant="small" tone="muted">
              {loading() ? text("nextLoading") : text("nextNoPreview")}
            </NextText>
          </View>
        }
      >
        {(href) => (
          <View
            style={{
              height: previewFrameHeight,
              borderRadius: radius.lg,
              overflow: "hidden",
              backgroundColor: c().surface,
            }}
          >
            <WebView src={href()} incognito style={grow} />
          </View>
        )}
      </If>
    </Modal>
  );
}

function QuickNewTaskModal(props: {
  conversationId: string;
  projectId?: string;
  onClose: () => void;
  onCreated: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const fonts = Fonts();
  const text = useText();
  const title = signal("");
  const description = signal("");
  const saving = signal(false);

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  async function submit() {
    const t = title().trim();
    if (!t || saving()) return;
    saving.set(true);
    const created = await host.action(() =>
      host.call<TaskResults["create"]>("tasks", "create", {
        tasks: [
          {
            title: t,
            description: description().trim(),
          },
        ],
        conversationId: props.conversationId,
      }),
    );
    saving.set(false);
    const first = created?.tasks[0];
    if (first?.id) {
      props.onCreated(first.id);
    } else if (created !== undefined) {
      props.onClose();
    }
  }

  return (
    <Modal
      testID="next-new-task-modal"
      title={text("nextNewTask")}
      onClose={props.onClose}
      footer={
        <>
          <View />
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selected }}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="mutedInk">
                {text("nextCancel")}
              </NextText>
            </View>
            <View
              role="button"
              onPress={() => void submit()}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                cursor: "pointer",
              }}
            >
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {text("nextCreate")}
              </NextText>
            </View>
          </View>
        </>
      }
    >
      <View style={{ gap: space[12] }}>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextTitle")}
          </NextText>
          <Input
            accessibilityLabel={text("nextTitle")}
            value={title()}
            onChange={({ value }) => title.set(value)}
            placeholder={text("nextTaskTitlePlaceholder")}
            style={{
              height: control.lg,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().surface,
              boxShadow: [...shadowSet().btn],
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextDescription")}
          </NextText>
          <Input
            accessibilityLabel={text("nextDescription")}
            value={description()}
            onChange={({ value }) => description.set(value)}
            multiline
            placeholder={text("nextTaskDescriptionPlaceholder")}
            style={{
              minHeight: descriptionMinHeight,
              padding: space[12],
              borderRadius: radius.md,
              backgroundColor: c().surface,
              boxShadow: [...shadowSet().btn],
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

/**
 * Complete desktop Chat page in `src/next/pages/chat/`:
 * - Left: Single clean header + centered message stream + floating docked composer
 * - Right: Full-height right sidebar flush to page top with 5 tabs (Members, Tasks, Artifacts, Files, Terminal)
 */
export function NextChatPage(props: {
  conversationId: string;
  dockedTaskId?: string;
  onDockedTaskChange?: (taskId: string) => void;
  onNavigateTasks: (taskId?: string) => void;
  onNavigateCaptain: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const rightTab = signal<NextRightTab>(
    props.dockedTaskId ? "tasks" : "members",
  );
  const localDockedTaskId = signal(props.dockedTaskId ?? "");
  const dockedTaskId = () =>
    props.onDockedTaskChange ? (props.dockedTaskId ?? "") : localDockedTaskId();
  const setDockedTaskId = (taskId: string) => {
    if (props.onDockedTaskChange) props.onDockedTaskChange(taskId);
    else localDockedTaskId.set(taskId);
  };
  const previewArtifact = signal<
    { artifact: ArtifactView; version?: number } | undefined
  >(undefined);
  const creatingTask = signal(false);

  const target = () =>
    props.conversationId ? `conversations.${props.conversationId}` : undefined;
  follow(target);
  follow(() => "artifacts");
  follow(() => "machines");

  let lastConv = props.conversationId;
  effect(() => {
    if (props.conversationId !== lastConv) {
      lastConv = props.conversationId;
      if (!props.onDockedTaskChange) localDockedTaskId.set("");
      previewArtifact.set(undefined);
    }
  });

  effect(() => {
    if (dockedTaskId()) {
      rightTab.set("tasks");
    }
  });

  const conversation = () => host.conversation(props.conversationId);
  const info = () => {
    const t = target();
    return t ? host.section<ConversationInfo>(t, "info") : undefined;
  };
  const project = () => {
    const pid = info()?.projectId ?? conversation()?.projectId;
    return pid ? host.projects().find((p) => p.id === pid) : undefined;
  };
  const machine = () => {
    const mid = project()?.machineId;
    return mid
      ? host.list<MachineView>("machines").find((m) => m.id === mid)
      : undefined;
  };

  const messages = (): MessageView[] => {
    const t = target();
    if (!t) return [];
    const timeline = host.section<TimelineSection>(t, "timeline");
    return timeline?.messages ?? [];
  };

  const members = (): MemberView[] => {
    const t = target();
    const live = t ? host.list<MemberView>(t, "members") : [];
    if (live.length > 0) return live;
    return (conversation()?.participants ?? []).map((p) => ({
      agentId: p.agentId,
      sessionId: p.sessionId,
      status: p.status,
      lastSeq: p.lastSeq,
    }));
  };

  const groupTasks = () =>
    host
      .tasks()
      .filter(
        (t) => !t.archivedAt && t.conversationId === props.conversationId,
      );

  const groupArtifacts = () =>
    host.artifacts().filter((a) => a.conversationId === props.conversationId);

  function openDockedTask(taskId: string) {
    setDockedTaskId(taskId);
    if (taskId) rightTab.set("tasks");
  }

  return (
    <FileScope.Provider value={() => project()?.id}>
      <View
        testID="next-chat-page"
        style={{
          ...row,
          ...grow,
          alignItems: "stretch",
          backgroundColor: c().canvas,
        }}
      >
        <View
          style={{
            ...grow,
            position: "relative",
            backgroundColor: c().canvas,
          }}
        >
          <NextChatHeader
            title={conversation()?.name ?? text("chat")}
            projectPath={project()?.path}
            machineName={machine()?.name}
          />

          <NextMessageStream
            messages={messages()}
            members={members()}
            onOpenArtifact={(artifact, version) =>
              previewArtifact.set({ artifact, version })
            }
            onOpenTask={openDockedTask}
          />

          <NextComposer
            conversationId={props.conversationId}
            members={members()}
            disabled={!props.conversationId || info()?.archived}
          />
        </View>

        <NextRightSidebar
          tab={rightTab()}
          onTabChange={rightTab.set}
          conversationId={props.conversationId}
          conversationName={conversation()?.name ?? text("chat")}
          isGroup={(info()?.kind ?? conversation()?.kind) === "group"}
          archived={Boolean(info()?.archived ?? conversation()?.archived)}
          stewardId={info()?.stewardId ?? conversation()?.stewardId}
          members={members()}
          tasks={groupTasks()}
          artifacts={groupArtifacts()}
          project={project()}
          dockedTaskId={dockedTaskId()}
          onSelectTask={openDockedTask}
          onOpenFullTask={(taskId) => props.onNavigateTasks(taskId)}
          onCreateTask={() => creatingTask.set(true)}
          onOpenArtifact={(artifact, version) =>
            previewArtifact.set({ artifact, version })
          }
          onOpenCaptain={props.onNavigateCaptain}
        />

        <If when={previewArtifact()}>
          {(item) => (
            <ArtifactPreviewModal
              artifact={item().artifact}
              version={item().version}
              onClose={() => previewArtifact.set(undefined)}
            />
          )}
        </If>

        <If when={creatingTask()}>
          <QuickNewTaskModal
            conversationId={props.conversationId}
            projectId={project()?.id}
            onClose={() => creatingTask.set(false)}
            onCreated={(taskId) => {
              creatingTask.set(false);
              openDockedTask(taskId);
            }}
          />
        </If>
      </View>
    </FileScope.Provider>
  );
}
