import type {
  BoardTaskStatus,
  TaskResults,
  TaskWorkspaceMode,
} from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import {
  createNextDescription,
  NextDescriptionBox,
} from "../../../app/task-description-input";
import { uiText, useText } from "../../../i18n";
import { agentAllowedInProject } from "../../../services/agent-machine";
import { useHost } from "../../../services/host";
import { eligibleTaskExecutors } from "../../../shared/task-facts";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  nextElevation,
  nextSansFont,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  avatar,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextPopover,
  NextScroll,
  NextText,
  SegControl,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const createModalWidth = 520;
const descriptionMinHeight = 88;
const pickerListMaxHeight = 160;
// design-value: concept v73 form input font size 13px
const inputFontSize = 13;

/** One of two choices side by side; each has its own line where its labels would be cut short. */
const choiceColumn = {
  flexGrow: 1,
  flexBasis: 152,
  gap: space[4],
} as const;

/**
 * Full-featured Create Task modal for Next UI Tasks:
 * supports title, description, assignee picker, conversation/group selector,
 * initial status (todo/backlog), workspace mode (worktree/local), optional parent,
 * and optional dependencies.
 */
export function CreateTaskModal(props: {
  initialStatus?: BoardTaskStatus;
  /** The title it starts with: the words a search found nothing for. */
  initialTitle?: string;
  initialParentId?: string;
  /** The conversation it starts in; under a parent task it is the parent's until one is picked. */
  initialConversationId?: string;
  initialDependsOn?: string[];
  testID?: string;
  onClose: () => void;
  onCreated: (taskId: string) => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();
  const text = useText();

  const title = signal(props.initialTitle ?? "");
  const pickedConversation = signal<string | undefined>(undefined);
  const parentId = signal(props.initialParentId ?? "");
  const conversationId = () =>
    pickedConversation() ??
    (parentId() ? "" : (props.initialConversationId ?? ""));
  const selectedAgent = signal("");
  const status = signal<"todo" | "backlog">(
    props.initialStatus === "backlog" ? "backlog" : "todo",
  );
  const workspaceMode = signal<TaskWorkspaceMode>("worktree");
  const workspaceTouched = signal(false);
  const branchName = signal("");
  const baseBranch = signal("");
  const dependsOn = signal<string[]>(props.initialDependsOn ?? []);
  const create = useSubmit(tasksApi.mutations.create, {
    errorPolicy: "banner",
  });
  const saving = () => create.pending();

  const openPicker = signal<"conv" | "agent" | "parent" | "deps" | null>(null);
  const pickerWidth = signal<Record<string, number>>({});
  const setPickerWidth = (key: string, width: number) => {
    if (width > 0 && pickerWidth()[key] !== width) {
      pickerWidth.set({ ...pickerWidth(), [key]: width });
    }
  };

  const shadowSet = () => nextShadowFor(c());

  const groups = () =>
    host
      .conversations()
      .filter((item) => item.kind === "group" && !item.archived);

  const allActiveTasks = () =>
    host.tasks().filter((t) => !t.archivedAt && t.status !== "cancelled");

  const selectedParent = () =>
    parentId() ? host.tasks().find((t) => t.id === parentId()) : undefined;

  const effectiveConversation = () => {
    const cid = conversationId() || selectedParent()?.conversationId || "";
    return cid ? host.conversation(cid) : undefined;
  };

  const effectiveProject = () => {
    const pid = effectiveConversation()?.projectId;
    return pid ? host.projects().find((p) => p.id === pid) : undefined;
  };

  const eligibleAgents = () =>
    eligibleTaskExecutors(
      host.agents(),
      effectiveConversation(),
      effectiveProject(),
      agentAllowedInProject,
    );

  const executorId = () => {
    const candidates = eligibleAgents();
    const picked = selectedAgent();
    if (picked && candidates.some((a) => a.id === picked)) return picked;
    return candidates[0]?.id ?? "";
  };

  const executorName = () => {
    const id = executorId();
    return id ? (host.agent(id)?.name ?? id) : text("nextUnassigned");
  };

  // The description is a rich text: Markdown as you type, `@` an agent, a 20 000 cap.
  const description = createNextDescription({
    text: "",
    agents: () => eligibleAgents().map((agent) => agent.id),
    onSubmit: () => void submit(),
  });

  // Query host for default workspace mode whenever parent or conversation changes
  effect(() => {
    const p = parentId() || undefined;
    const conv = conversationId() || undefined;
    if (!host.can("tasks.workspaceFor")) return;
    void host
      .call<TaskResults["workspaceFor"]>("tasks", "workspaceFor", {
        parent: p,
        conversationId: conv,
      })
      .then((res) => {
        if (
          !untracked(workspaceTouched) &&
          res?.mode &&
          res.mode !== untracked(workspaceMode)
        ) {
          workspaceMode.set(res.mode);
        }
      })
      .catch(() => {});
  });

  function toggleDep(id: string) {
    const cur = dependsOn();
    dependsOn.set(
      cur.includes(id) ? cur.filter((item) => item !== id) : [...cur, id],
    );
  }

  // The host reads the project a task works in from its conversation or its parent.
  const hasPlace = () => Boolean(parentId() || effectiveConversation());
  const canSubmit = () =>
    Boolean(
      title().trim() &&
        hasPlace() &&
        executorId() &&
        !saving() &&
        !description.tooLong(),
    );

  async function submit() {
    const t = title().trim();
    const assignee = executorId();
    if (!t || !assignee || !hasPlace() || saving()) return;
    const deps = dependsOn().map((task) => ({ task }));
    await create.run(
      {
        parent: parentId() || undefined,
        tasks: [
          {
            title: t,
            description: description.read(),
            assignee,
            ...(deps.length > 0 ? { dependsOn: deps } : {}),
            ...(workspaceMode() === "worktree" && baseBranch().trim()
              ? { base: baseBranch().trim() }
              : workspaceMode() === "local"
                ? { base: "" }
                : {}),
            ...(workspaceMode() === "worktree" && branchName().trim()
              ? { branch: branchName().trim() }
              : {}),
          },
        ],
        conversationId: conversationId() || undefined,
        status: status(),
        ...(workspaceTouched() || workspaceMode() === "local"
          ? { workspace: workspaceMode() }
          : {}),
      },
      {
        onSuccess: ({ tasks: [first] }) => {
          if (first?.id) props.onCreated(first.id);
          else props.onClose();
        },
      },
    );
  }

  return (
    <Modal
      testID={props.testID ?? "next-tasks-new-modal"}
      title={
        props.initialParentId ? text("nextAddSubtask") : text("nextNewTask")
      }
      width={createModalWidth}
      onClose={props.onClose}
      footer={
        <>
          <NextText variant="caption" tone="muted" style={{ flex: 1 }}>
            {!hasPlace()
              ? uiText("taskNeedsPlace")
              : executorId()
                ? ""
                : uiText("taskNeedsExecutor")}
          </NextText>
          <View style={{ ...row, gap: space[8] }}>
            <View
              testID="next-create-cancel"
              role="button"
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: el().cardHover }}
              activeStyle={{
                backgroundColor: el().cardHover,
                opacity: opacity.hover,
              }}
              focusVisibleStyle={focusRing(c())}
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
              testID="next-create-submit"
              role="button"
              accessibilityState={{ disabled: !canSubmit() }}
              onPress={() => void submit()}
              hoverStyle={canSubmit() ? { opacity: opacity.hover } : undefined}
              activeStyle={canSubmit() ? { opacity: opacity.muted } : undefined}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().button,
                opacity: canSubmit() ? 1 : opacity.disabled,
                cursor: canSubmit() ? "pointer" : "default",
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
        {/* Title */}
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextTitle")}
          </NextText>
          <Input
            testID="next-create-title"
            accessibilityLabel={text("nextTitle")}
            value={title()}
            onChange={({ value }) => title.set(value)}
            placeholder={text("nextTaskTitlePlaceholder")}
            style={{
              height: control.lg,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: nextElevation(c()).input,
              ...(nextElevation(c()).isDark
                ? {
                    borderWidth: 1,
                    borderColor: nextElevation(c()).cardBorder,
                  }
                : { boxShadow: [...shadowSet().btn] }),
              fontFamily: fontFamily(fonts().interface, nextSansFont),
              fontSize: inputFontSize,
              color: c().ink,
              placeholderColor: c().faint,
              caretColor: c().ink,
            }}
          />
        </View>

        {/* Description: Markdown as you type, @ an agent, 20 000 cap */}
        <View style={{ gap: space[4] }}>
          <NextText variant="caption" tone="muted" weight={weight.medium}>
            {text("nextDescription")}
          </NextText>
          <NextDescriptionBox
            testID="next-create-description"
            description={description}
            label={text("nextDescription")}
            placeholder={text("nextTaskDescriptionPlaceholder")}
            minHeight={descriptionMinHeight}
          />
        </View>

        {/* 2-Column Options Grid */}
        <View
          style={{
            ...nextElevation(c()).surfaceStyle,
            borderRadius: radius.lg,
            padding: space[12],
            gap: space[12],
          }}
        >
          {/* Row 1: Assignee + Conversation */}
          <View style={{ ...row, gap: space[12] }}>
            <View style={{ flex: 1, gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextExecutor")}
              </NextText>
              <NextPopover
                open={openPicker() === "agent"}
                onOpenChange={(next) => openPicker.set(next ? "agent" : null)}
                popupStyle={{
                  padding: space[4],
                  ...(pickerWidth().agent
                    ? { width: pickerWidth().agent }
                    : {}),
                }}
                trigger={
                  <View
                    testID="next-create-assignee-btn"
                    role="button"
                    accessibilityLabel={text("nextExecutor")}
                    accessibilityState={{ expanded: openPicker() === "agent" }}
                    onLayout={({ bounds }) =>
                      setPickerWidth("agent", bounds.size.width)
                    }
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}
                    >
                      <If when={executorId()}>
                        {(aid) => (
                          <WinkfoldAvatar
                            id={aid()}
                            size={avatar.sm}
                            shape="circle"
                          />
                        )}
                      </If>
                      <NextText variant="small" lines={1} style={{ flex: 1 }}>
                        {executorName()}
                      </NextText>
                    </View>
                    <KubaiIcon name="down" sm tone="faint" />
                  </View>
                }
              >
                <NextScroll
                  testID="next-create-assignee-list"
                  scrollbar={false}
                  style={{ maxHeight: pickerListMaxHeight }}
                  contentStyle={{ gap: space[2] }}
                >
                  <Each of={eligibleAgents()} key={(a) => a.id}>
                    {(ag) => {
                      const active = () => executorId() === ag().id;
                      return (
                        <View
                          role="button"
                          onPress={() => {
                            selectedAgent.set(ag().id);
                            openPicker.set(null);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: active()
                              ? c().selected
                              : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <View style={{ ...row, gap: space[8] }}>
                            <WinkfoldAvatar
                              id={ag().id}
                              size={avatar.sm}
                              shape="circle"
                            />
                            <NextText variant="small" weight={weight.medium}>
                              {ag().name}
                            </NextText>
                          </View>
                          <View
                            style={{
                              opacity: active() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </NextScroll>
              </NextPopover>
            </View>

            <View style={{ flex: 1, gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextConversation")}
              </NextText>
              <NextPopover
                open={openPicker() === "conv"}
                onOpenChange={(next) => openPicker.set(next ? "conv" : null)}
                popupStyle={{
                  padding: space[4],
                  ...(pickerWidth().conv ? { width: pickerWidth().conv } : {}),
                }}
                trigger={
                  <View
                    testID="next-create-conv-btn"
                    role="button"
                    accessibilityLabel={text("nextConversation")}
                    accessibilityState={{ expanded: openPicker() === "conv" }}
                    onLayout={({ bounds }) =>
                      setPickerWidth("conv", bounds.size.width)
                    }
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" lines={1} style={{ flex: 1 }}>
                      {groups().find((g) => g.id === conversationId())?.name ??
                        text("nextNone")}
                    </NextText>
                    <KubaiIcon name="down" sm tone="faint" />
                  </View>
                }
              >
                <NextScroll
                  testID="next-create-conv-list"
                  scrollbar={false}
                  style={{ maxHeight: pickerListMaxHeight }}
                  contentStyle={{ gap: space[2] }}
                >
                  <View
                    role="button"
                    onPress={() => {
                      pickedConversation.set("");
                      openPicker.set(null);
                    }}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      backgroundColor: !conversationId()
                        ? c().selected
                        : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" tone="muted">
                      {text("nextNone")}
                    </NextText>
                    <View
                      style={{
                        opacity: !conversationId() ? 1 : 0,
                        flexShrink: 0,
                      }}
                    >
                      <KubaiIcon name="check" sm />
                    </View>
                  </View>
                  <Each of={groups()} key={(g) => g.id}>
                    {(grp) => {
                      const active = () => conversationId() === grp().id;
                      return (
                        <View
                          role="button"
                          onPress={() => {
                            pickedConversation.set(grp().id);
                            openPicker.set(null);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: active()
                              ? c().selected
                              : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="small" weight={weight.medium}>
                            {grp().name}
                          </NextText>
                          <View
                            style={{
                              opacity: active() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </NextScroll>
              </NextPopover>
            </View>
          </View>

          {/* Row 2: Initial Status + Workspace Mode */}
          <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
            <View style={choiceColumn}>
              <NextText variant="caption" tone="muted">
                {text("nextInitialStatus")}
              </NextText>
              <SegControl<"todo" | "backlog">
                testID="next-create-status-seg"
                value={status()}
                options={[
                  { value: "todo", label: text("nextStatusTodo") },
                  { value: "backlog", label: text("nextStatusBacklog") },
                ]}
                onChange={status.set}
              />
            </View>

            <View style={choiceColumn}>
              <NextText variant="caption" tone="muted">
                {text("nextWorkspaceMode")}
              </NextText>
              <SegControl<TaskWorkspaceMode>
                testID="next-create-workspace-seg"
                value={workspaceMode()}
                options={[
                  { value: "worktree", label: text("nextWorktree") },
                  { value: "local", label: text("nextLocal") },
                ]}
                onChange={(next) => {
                  workspaceTouched.set(true);
                  workspaceMode.set(next);
                }}
              />
            </View>
          </View>

          {/* Optional semantic branch (worktree mode only) */}
          <If when={workspaceMode() === "worktree"}>
            <View style={{ gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextBranch")}
              </NextText>
              <Input
                testID="next-create-branch"
                accessibilityLabel={text("nextBranch")}
                value={branchName()}
                onChange={({ value }) => branchName.set(value)}
                placeholder={text("nextBranchPlaceholder")}
                style={{
                  height: control.md,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  backgroundColor: nextElevation(c()).input,
                  ...(nextElevation(c()).isDark
                    ? {
                        borderWidth: 1,
                        borderColor: nextElevation(c()).cardBorder,
                      }
                    : { boxShadow: [...shadowSet().btn] }),
                  fontFamily: fontFamily(fonts().interface, nextSansFont),
                  fontSize: inputFontSize,
                  color: c().ink,
                  placeholderColor: c().faint,
                  caretColor: c().ink,
                }}
              />
            </View>
          </If>

          {/* Row 3: Parent Task + Dependencies */}
          <View style={{ ...row, gap: space[12] }}>
            <View style={{ flex: 1, gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextParentTask")}
              </NextText>
              <NextPopover
                open={openPicker() === "parent"}
                onOpenChange={(next) => openPicker.set(next ? "parent" : null)}
                popupStyle={{
                  padding: space[4],
                  ...(pickerWidth().parent
                    ? { width: pickerWidth().parent }
                    : {}),
                }}
                trigger={
                  <View
                    testID="next-create-parent-btn"
                    role="button"
                    accessibilityLabel={text("nextParentTask")}
                    accessibilityState={{ expanded: openPicker() === "parent" }}
                    onLayout={({ bounds }) =>
                      setPickerWidth("parent", bounds.size.width)
                    }
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" lines={1} style={{ flex: 1 }}>
                      {selectedParent()
                        ? `#${selectedParent()!.number} ${selectedParent()!.title}`
                        : text("nextNone")}
                    </NextText>
                    <KubaiIcon name="down" sm tone="faint" />
                  </View>
                }
              >
                <NextScroll
                  testID="next-create-parent-list"
                  scrollbar={false}
                  style={{ maxHeight: pickerListMaxHeight }}
                  contentStyle={{ gap: space[2] }}
                >
                  <View
                    role="button"
                    onPress={() => {
                      parentId.set("");
                      openPicker.set(null);
                    }}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    activeStyle={{
                      backgroundColor: c().selected,
                      opacity: opacity.hover,
                    }}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      backgroundColor: !parentId()
                        ? c().selected
                        : "transparent",
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" tone="muted">
                      {text("nextNone")}
                    </NextText>
                    <View
                      style={{ opacity: !parentId() ? 1 : 0, flexShrink: 0 }}
                    >
                      <KubaiIcon name="check" sm />
                    </View>
                  </View>
                  <Each of={allActiveTasks()} key={(t) => t.id}>
                    {(t) => {
                      const active = () => parentId() === t().id;
                      return (
                        <View
                          role="button"
                          onPress={() => {
                            parentId.set(t().id);
                            openPicker.set(null);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: active()
                              ? c().selected
                              : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <TaskGlyph status={t().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${t().number}`}
                            </NextText>
                            <NextText
                              variant="small"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {t().title}
                            </NextText>
                          </View>
                          <View
                            style={{
                              opacity: active() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </NextScroll>
              </NextPopover>
            </View>

            <View style={{ flex: 1, gap: space[4] }}>
              <NextText variant="caption" tone="muted">
                {text("nextDependencies")}
              </NextText>
              <NextPopover
                open={openPicker() === "deps"}
                onOpenChange={(next) => openPicker.set(next ? "deps" : null)}
                popupStyle={{
                  padding: space[4],
                  ...(pickerWidth().deps ? { width: pickerWidth().deps } : {}),
                }}
                trigger={
                  <View
                    testID="next-create-deps-btn"
                    role="button"
                    accessibilityLabel={text("nextDependencies")}
                    accessibilityState={{ expanded: openPicker() === "deps" }}
                    onLayout={({ bounds }) =>
                      setPickerWidth("deps", bounds.size.width)
                    }
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    activeStyle={{
                      backgroundColor: el().cardHover,
                      opacity: opacity.hover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                      height: control.md,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" lines={1} style={{ flex: 1 }}>
                      {dependsOn().length > 0
                        ? `${dependsOn().length} selected`
                        : text("nextNone")}
                    </NextText>
                    <KubaiIcon name="down" sm tone="faint" />
                  </View>
                }
              >
                <NextScroll
                  testID="next-create-deps-list"
                  scrollbar={false}
                  style={{ maxHeight: pickerListMaxHeight }}
                  contentStyle={{ gap: space[2] }}
                >
                  <Each
                    of={allActiveTasks().filter((t) => t.id !== parentId())}
                    key={(t) => t.id}
                  >
                    {(t) => {
                      const checked = () => dependsOn().includes(t().id);
                      return (
                        <View
                          role="button"
                          onPress={() => toggleDep(t().id)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          activeStyle={{
                            backgroundColor: c().selected,
                            opacity: opacity.hover,
                          }}
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                            paddingVertical: space[4],
                            paddingHorizontal: space[8],
                            borderRadius: radius.sm,
                            backgroundColor: checked()
                              ? c().selected
                              : "transparent",
                            cursor: "pointer",
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flex: 1,
                              minWidth: 0,
                            }}
                          >
                            <TaskGlyph status={t().status} />
                            <NextText variant="caption" tone="muted" mono>
                              {`#${t().number}`}
                            </NextText>
                            <NextText
                              variant="small"
                              lines={1}
                              style={{ flex: 1 }}
                            >
                              {t().title}
                            </NextText>
                          </View>
                          <View
                            style={{
                              opacity: checked() ? 1 : 0,
                              flexShrink: 0,
                            }}
                          >
                            <KubaiIcon name="check" sm />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                </NextScroll>
              </NextPopover>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}
