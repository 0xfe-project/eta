import type {
  ArtifactView,
  CaptainOperationView,
  ConversationInfo,
  MachineView,
  MemberView,
  ModelThinking,
  ProjectView,
  ThinkingLevel,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { Layout } from "../../components";
import type { ArtifactFilters } from "./artifacts/filter";
import { agentThinking, keptLevel, levelSupport } from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import {
  ActionItem,
  ActionMenu,
  Button,
  Caption,
  colors,
  Compact,
  focusRing,
  grow,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { ModelSelect, useModels } from "../../components/model-select";
import { CloseButton } from "../../components/navigation-buttons";
import { icon, space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { WarningLine } from "../../ui";
import { taskNeedsAttention } from "../tasks/status";
import { Proposal } from "./approvals";
import { ConversationArtifacts } from "./artifacts/conversation-artifacts";
import { ConversationFiles } from "./files/conversation-files";
import { ProjectTerminal } from "./files/terminal-panel";
import { ConversationMembers } from "./member-list";
import { PanelTask } from "./panel-task";
import { ContextTasks, TasksTab } from "./panel-tasks";
import { Pending } from "./pending";

export type PanelTab =
  | "Context"
  | "Tasks"
  | "Pending"
  | "Artifacts"
  | "Files"
  | "Terminal";

const basePanelTabs = [
  ["Context", "context", "chatContext"],
  ["Tasks", "tasks", "tasks2"],
  ["Pending", "bell", "pending"],
  ["Artifacts", "panel", "chatArtifacts"],
] as const;

const filesPanelTab = ["Files", "folder", "chatFiles"] as const;
/** The shell in the project's directory. It starts when this tab is opened, not before. */
const terminalPanelTab = ["Terminal", "terminal", "terminalLabel"] as const;

/** How many things in a conversation wait for the user: the Pending tab count. */
export function panelAttention(host: ReturnType<typeof useHost>, id: string) {
  return (
    host.pending().filter((entry) => entry.conversationId === id).length +
    host
      .tasks()
      .filter((entry) => entry.conversationId === id)
      .filter(taskNeedsAttention).length +
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter(
        (op) =>
          op.status === "pending" &&
          op.requiresApproval &&
          op.payload.originConversationId === id,
      ).length
  );
}

export function ConversationPanel(props: {
  id: string;
  layout: Layout;
  captain?: boolean;
  taskId?: string;
  drawer: boolean;
  tab: Signal<PanelTab>;
  artifactFilters: Signal<ArtifactFilters>;
  model: Signal<string>;
  info?: ConversationInfo;
  project?: ProjectView;
  members: MemberView[];
  group: boolean;
  memberSteps: string;
  onToggleSteps: (session: string) => void;
  onInspect: (value: { id: string; session: string }) => void;
  onInvite: () => void;
  onRemove: (agentId: string) => void;
  onTask: (id: string) => void;
  onRelatedTask: (id: string) => void;
  onCloseTask: () => void;
  onCloseDrawer: () => void;
  onRoutines: (id?: string) => void;
  onArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenFile?: (path: string) => void;
  reloadArtifacts: () => void;
}) {
  const host = useHost();
  const c = colors();
  const panel = props.tab;
  const model = props.model;
  const models = useModels();
  const savingModel = signal(false);
  /** Undefined until the menu is touched: the stored level shows, and a save sends that. */
  const thinking = signal<ThinkingLevel | null | undefined>(undefined);
  /** The level the last model change cleared, because the new model does not take it. */
  const thinkingCleared = signal<ThinkingLevel | undefined>(undefined);
  const savedModel = () => host.captain()?.model ?? "";
  const savedThinking = () => host.captain()?.thinkingLevel ?? null;
  const draftModel = () => model() || savedModel();
  const shownThinking = () =>
    thinking() === undefined ? savedThinking() : thinking()!;
  /** The levels the model in the menu declares (`etaModelThinking`), via the model list. */
  function thinkingOf(chosen: string): ModelThinking {
    const found = models().find((entry) => entry.id === chosen.trim());
    if (found !== undefined) return found.thinking;
    return agentThinking("eta", chosen, {});
  }
  const levels = () => thinkingOf(draftModel());
  function chooseModel(next: string) {
    // The first pick of the model already stored still counts: saving it pushes the model again.
    if (next === draftModel() && model() !== "") return;
    const level = shownThinking();
    model.set(next);
    const kept = keptLevel(levels(), level);
    thinkingCleared.set(kept === level ? undefined : (level ?? undefined));
    thinking.set(kept);
  }
  function chooseThinking(next: ThinkingLevel | null) {
    thinkingCleared.set(undefined);
    thinking.set(next);
  }
  const thinkingDirty = () =>
    thinking() !== undefined && thinking() !== savedThinking();
  // A model pick (even the one already stored) or a level change. Nothing chosen yet stays disabled.
  const canSaveModel = () =>
    Boolean(draftModel()) && (model() !== "" || thinkingDirty());
  /**
   * What the level menu has to say: a level the last model change cleared, a kept level the
   * model does not take, else why the model offers what it does.
   */
  function thinkingHint() {
    const level = shownThinking();
    const warning = thinkingCleared()
      ? uiText("thinkingCleared", { level: thinkingCleared()! })
      : level && levelSupport(levels(), level) === "unsupported"
        ? uiText("thinkingUnsupported", { level })
        : undefined;
    const basis = levels().basis;
    const note =
      basis === "unknown"
        ? uiText("thinkingUnknown")
        : basis === "undeclared"
          ? uiText("thinkingUndeclared")
          : basis === "none"
            ? uiText("thinkingNone")
            : undefined;
    return (
      <If
        when={warning}
        else={
          <If when={note}>
            <Label variant="caption" tone="muted">
              {note}
            </Label>
          </If>
        }
      >
        <WarningLine outline text={warning!} />
      </If>
    );
  }
  const phone = () => props.layout === "phone";
  const canBrowseFiles = () =>
    !props.captain && Boolean(props.project) && host.can("projects.directory");
  const canOpenTerminal = () =>
    !props.captain &&
    Boolean(props.project) &&
    host.can("projects.terminalOpen");
  const panelTabs = () => [
    ...basePanelTabs,
    ...(canBrowseFiles() ? [filesPanelTab] : []),
    ...(canOpenTerminal() ? [terminalPanelTab] : []),
  ];
  effect(() => {
    if (!canBrowseFiles() && panel() === "Files") panel.set("Context");
    if (!canOpenTerminal() && panel() === "Terminal") panel.set("Context");
  });
  const remoteMachineName = () => {
    const project = props.project;
    if (!project) return undefined;
    const machine = host
      .list<MachineView>("machines")
      .find((entry) => entry.id === project.machineId);
    return machine && machine.kind !== "primary" ? machine.name : undefined;
  };
  const tasks = () =>
    host.tasks().filter((entry) => entry.conversationId === props.id);
  const needsAttention = () => panelAttention(host, props.id);
  const artifactCount = () =>
    host.artifacts().filter((entry) => entry.conversationId === props.id)
      .length;
  /** The side drawer on tablet and phone: tabs start at the left, the close button sits at the right. */
  const docked = () => props.drawer;
  const approvals = () =>
    host
      .list<CaptainOperationView>("captain", "operations")
      .filter((op) => op.status === "pending" && op.requiresApproval);
  return <PanelTabs />;

  function PanelTabs() {
    return (
      <Compact>
        <View style={{ ...grow, backgroundColor: c().surface }}>
          <View
            style={{
              ...row,
              justifyContent: docked() ? "space-between" : "center",
              gap: space[2],
              paddingLeft: docked() ? space[12] : 0,
              paddingRight: docked() ? space[8] : 0,
              height: space[40],
              flexShrink: 0,
              borderBottomWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              style={{
                ...row,
                minWidth: 0,
                flexShrink: 1,
                gap: space[2],
                padding: space[2],
                backgroundColor: c().selected,
              }}
            >
              <Each of={panelTabs()}>
                {(tab) => {
                  const selected = () =>
                    props.taskId ? tab()[0] === "Tasks" : panel() === tab()[0];
                  return (
                    <View
                      role="button"
                      accessibilityLabel={uiText(tab()[2])}
                      accessibilityState={{ selected: selected() }}
                      onPress={() => {
                        panel.set(tab()[0]);
                        if (props.taskId) props.onCloseTask();
                      }}
                      hoverStyle={{ backgroundColor: c().canvas }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        minWidth: 0,
                        flexShrink: selected() ? 1 : 0,
                        gap: space[4],
                        height: space[24],
                        paddingHorizontal: docked() ? space[8] : space[12],
                        cursor: "pointer",
                        backgroundColor: selected() ? c().canvas : c().selected,
                      }}
                    >
                      <Icon
                        name={tab()[1]}
                        size={icon.sm}
                        tone={selected() ? "ink" : "muted"}
                      />
                      <If when={selected()}>
                        <Label
                          variant="small"
                          lines={1}
                          style={{ minWidth: 0, flexShrink: 1 }}
                        >
                          {uiText(tab()[2])}
                        </Label>
                      </If>
                      <If when={tab()[0] === "Pending" && needsAttention()}>
                        <Label
                          variant="small"
                          tone="muted"
                          style={{ flexShrink: 0 }}
                        >
                          {needsAttention()}
                        </Label>
                      </If>
                      <If
                        when={
                          tab()[0] === "Artifacts" &&
                          selected() &&
                          artifactCount()
                        }
                      >
                        <Label
                          variant="small"
                          tone="muted"
                          style={{ flexShrink: 0 }}
                        >
                          {artifactCount()}
                        </Label>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
            <If when={docked()}>
              <CloseButton
                iconSize={icon.sm}
                style={{ backgroundColor: "transparent" }}
                onPress={props.onCloseDrawer}
              />
            </If>
          </View>
          <If when={props.taskId}>
            {(id) => (
              // Keyed by the task: a related task opened from this one is a new detail, not this one renamed.
              <Each of={[id()]}>
                {(task) => (
                  <PanelTask
                    id={task()}
                    layout={props.layout}
                    onClose={props.onCloseTask}
                    onTask={props.onRelatedTask}
                    onArtifact={props.onArtifact}
                  />
                )}
              </Each>
            )}
          </If>
          <If
            when={!props.taskId && panel() === "Pending"}
            else={
              <If when={!props.taskId}>
                <If
                  when={
                    panel() === "Files" || panel() === "Terminal"
                      ? props.project?.id
                      : undefined
                  }
                  else={
                    <If
                      when={panel() === "Artifacts"}
                      else={
                        <SmoothScroll style={grow} scrollbar={false}>
                          <If when={props.captain && panel() === "Context"}>
                            <View
                              style={{
                                padding: space[12],
                                gap: space[4],
                                borderBottomWidth: 1,
                                borderColor: c().border,
                              }}
                            >
                              <Caption text={uiText("captainModel")} />
                              <View style={{ ...row, gap: space[8] }}>
                                <View style={{ flex: 1 }}>
                                  <ModelSelect
                                    value={draftModel()}
                                    onChange={chooseModel}
                                  />
                                </View>
                                <Button
                                  label={uiText("saveModel")}
                                  tone="primary"
                                  disabled={!canSaveModel()}
                                  busy={savingModel()}
                                  onPress={() => {
                                    if (savingModel() || !canSaveModel())
                                      return;
                                    savingModel.set(true);
                                    void host
                                      .action(async () => {
                                        await host.call("captain", "setModel", {
                                          model: draftModel(),
                                          thinkingLevel: shownThinking(),
                                        });
                                        model.set("");
                                        thinking.set(undefined);
                                      })
                                      .finally(() => savingModel.set(false));
                                  }}
                                />
                              </View>
                              <Caption text={uiText("thinkingLevel")} />
                              <ActionMenu
                                label={uiText("thinkingLevel")}
                                value={
                                  shownThinking() ?? uiText("modelDefault")
                                }
                              >
                                <ActionItem
                                  label={uiText("modelDefault")}
                                  checked={!shownThinking()}
                                  onSelect={() => chooseThinking(null)}
                                />
                                <Each of={levels().levels}>
                                  {(option) => (
                                    <ActionItem
                                      label={option()}
                                      checked={shownThinking() === option()}
                                      onSelect={() => chooseThinking(option())}
                                    />
                                  )}
                                </Each>
                              </ActionMenu>
                              {thinkingHint()}
                              <Label variant="caption" tone="muted">
                                {uiText("chooseTheModelUsedForCaptains")}
                              </Label>
                            </View>
                            <View
                              style={{
                                padding: space[12],
                                gap: space[4],
                                borderBottomWidth: 1,
                                borderColor: c().border,
                              }}
                            >
                              <Caption
                                text={uiText("pendingApprovals", {
                                  count: approvals().length,
                                })}
                              />
                              <If
                                when={approvals().length}
                                else={
                                  <EmptyState
                                    size="row"
                                    status="empty"
                                    loading={null}
                                    error={null}
                                    empty={{
                                      title: uiText(
                                        "nothingIsWaitingForApproval",
                                      ),
                                    }}
                                    style={{ paddingHorizontal: 0 }}
                                  />
                                }
                              >
                                <Each of={approvals()} key={(op) => op.id}>
                                  {(op) => <Proposal operation={op()} />}
                                </Each>
                              </If>
                            </View>
                          </If>
                          <If when={panel() === "Context" && !props.captain}>
                            <ContextTasks
                              tasks={tasks()}
                              onTask={props.onTask}
                              onViewAll={() => panel.set("Tasks")}
                            />
                          </If>
                          <If when={panel() === "Tasks"}>
                            <TasksTab
                              conversationId={props.id}
                              onTask={props.onTask}
                            />
                          </If>
                          <If when={panel() === "Context"}>
                            <ConversationArtifacts
                              conversationId={props.id}
                              tab={panel()}
                              filters={props.artifactFilters}
                              onViewAll={() => panel.set("Artifacts")}
                              phone={phone()}
                              onOpen={props.onArtifact}
                              onTask={props.onTask}
                              reload={props.reloadArtifacts}
                            />
                          </If>
                          <If when={panel() === "Context"}>
                            <ConversationMembers
                              members={props.members}
                              group={props.group}
                              info={props.info}
                              expandedSession={props.memberSteps}
                              onToggleSteps={props.onToggleSteps}
                              onInspect={props.onInspect}
                              onInvite={props.onInvite}
                              onRemove={props.onRemove}
                            />
                          </If>
                        </SmoothScroll>
                      }
                    >
                      {/* The Artifacts tab scrolls its list between the filters and the pages. */}
                      <ConversationArtifacts
                        conversationId={props.id}
                        tab={panel()}
                        filters={props.artifactFilters}
                        phone={phone()}
                        onOpen={props.onArtifact}
                        onTask={props.onTask}
                        reload={props.reloadArtifacts}
                      />
                    </If>
                  }
                >
                  {() => (
                    // The id above is stable across host pushes, so neither view is
                    // remounted when the project row is replaced.
                    <If
                      when={panel() === "Terminal"}
                      else={
                        <ConversationFiles
                          project={props.project!}
                          machineName={remoteMachineName()}
                          phone={phone()}
                          onOpenFile={(path) => props.onOpenFile?.(path)}
                        />
                      }
                    >
                      <ProjectTerminal project={props.project!} />
                    </If>
                  )}
                </If>
              </If>
            }
          >
            <Pending
              conversationId={props.id}
              layout={props.layout}
              onTask={props.onTask}
              onRoutines={props.onRoutines}
            />
          </If>
        </View>
      </Compact>
    );
  }
}
