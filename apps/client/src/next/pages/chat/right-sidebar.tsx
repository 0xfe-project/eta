import type {
  ArtifactView,
  BoardTaskView,
  MemberView,
  ProjectView,
} from "@eta/client-contracts";
import { View } from "nsh";
import { CaptainModelControls } from "../../../app/captain-model";
import { paneWidth } from "../../../app/pane-width";
import { PaneHandle } from "../../../app/split-pane";
import { useText } from "../../../i18n";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { border, space, weight } from "../../../shared/tokens";
import { NextScroll, NextText } from "../../ui";
import { NextArtifactsTab } from "./artifacts-tab";
import { NextFilesTab } from "./files-tab";
import { NextMembersTab } from "./members-tab";
import { NextTasksTab } from "./tasks-tab";
import { NextTerminalTab } from "./terminal-tab";

export type NextRightTab =
  | "members"
  | "tasks"
  | "artifacts"
  | "files"
  | "terminal";

// design-value: concept v73 .ctx-drawer is 292px wide, .ctx-tabbar-wrap is 44px tall
const tabbarHeight = 44;
// design-value: concept v73 .ctx-tabbar gap is 14px
const tabGap = 14;

/**
 * Full-height desktop right sidebar flush to page top (`292px`, tonal `surface` background)
 * with 5 tabs: 成员, 任务, 产物, 文件, 终端.
 * Captain's own conversation adds the model and thinking-level controls at the top of 成员.
 * A group chat keeps the same five tabs in the same order.
 */
export function NextRightSidebar(props: {
  tab: NextRightTab;
  onTabChange: (tab: NextRightTab) => void;
  /** Captain's own conversation, not a group that merely lists Captain. */
  captain?: boolean;
  conversationId: string;
  conversationName: string;
  isGroup: boolean;
  archived: boolean;
  stewardId?: string | null;
  members: MemberView[];
  tasks: BoardTaskView[];
  artifacts: ArtifactView[];
  project?: ProjectView;
  dockedTaskId: string;
  onSelectTask: (taskId: string) => void;
  onCreateTask: () => void;
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenCaptain: () => void;
}) {
  const c = colors();
  const text = useText();

  const dockedTaskOpen = () =>
    props.tab === "tasks" && Boolean(props.dockedTaskId);

  const tabs = () =>
    [
      { id: "members" as const, label: text("nextMembers") },
      { id: "tasks" as const, label: text("tasks") },
      { id: "artifacts" as const, label: text("nextArtifacts") },
      { id: "files" as const, label: text("nextFiles") },
      { id: "terminal" as const, label: text("nextTerminal") },
    ] as const;

  return (
    <View
      testID="next-right-sidebar"
      style={{
        position: "relative",
        width: paneWidth("nextPanel"),
        flexShrink: 0,
        backgroundColor: nextElevation(c()).recessed,
        borderLeftWidth: nextElevation(c()).isDark ? border.hair : 0,
        borderColor: nextElevation(c()).railBorder,
      }}
    >
      <View style={{ ...grow, overflow: "hidden" }}>
        <View
          role="tablist"
          style={{
            ...row,
            height: tabbarHeight,
            paddingHorizontal: space[12],
            gap: tabGap,
            flexShrink: 0,
          }}
        >
          <Each of={tabs()} key={(t) => t.id}>
            {(tab) => {
              const active = () => props.tab === tab().id;
              return (
                <View
                  testID={`next-rtab-${tab().id}`}
                  role="tab"
                  accessibilityLabel={tab().label}
                  accessibilityState={{ selected: active() }}
                  onPress={() => props.onTabChange(tab().id)}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    paddingVertical: space[4],
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone={active() ? "ink" : "muted"}
                    weight={weight.medium}
                  >
                    {tab().label}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>

        <NextScroll
          style={{
            ...grow,
            display:
              props.tab === "terminal" || dockedTaskOpen() ? "none" : "flex",
          }}
          contentStyle={{
            width: "100%",
            maxWidth: "100%",
            minWidth: 0,
            paddingTop: space[2],
            paddingHorizontal: space[12],
            paddingBottom: space[12],
            gap: space[8],
          }}
        >
          <If when={props.captain && props.tab === "members"}>
            <CaptainModelControls />
          </If>
          <NextMembersTab
            hidden={props.tab !== "members"}
            conversationId={props.conversationId}
            conversationName={props.conversationName}
            isGroup={props.isGroup}
            archived={props.archived}
            stewardId={props.stewardId}
            projectMachineId={props.project?.machineId}
            members={props.members}
            tasks={props.tasks}
            onOpenTask={props.onSelectTask}
            onOpenCaptain={props.onOpenCaptain}
          />
          <If when={props.tab === "tasks" && !props.dockedTaskId}>
            <NextTasksTab
              tasks={props.tasks}
              dockedTaskId=""
              onSelectTask={props.onSelectTask}
              onCreateTask={props.onCreateTask}
            />
          </If>
          <If when={props.tab === "artifacts"}>
            <NextArtifactsTab
              artifacts={props.artifacts}
              tasks={props.tasks}
              onOpenArtifact={props.onOpenArtifact}
              onOpenTask={props.onSelectTask}
            />
          </If>
          <If when={props.tab === "files"}>
            <NextFilesTab project={props.project} />
          </If>
        </NextScroll>

        <If when={dockedTaskOpen()}>
          <NextTasksTab
            tasks={props.tasks}
            dockedTaskId={props.dockedTaskId}
            onSelectTask={props.onSelectTask}
            onCreateTask={props.onCreateTask}
          />
        </If>

        <If when={props.tab === "terminal"}>
          <View
            style={{
              ...grow,
              paddingTop: space[2],
              paddingHorizontal: space[12],
              paddingBottom: space[12],
            }}
          >
            <NextTerminalTab project={props.project} />
          </View>
        </If>
      </View>
      <PaneHandle pane="nextPanel" />
    </View>
  );
}
