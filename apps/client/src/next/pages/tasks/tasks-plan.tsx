import type { BoardTaskView } from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { DropZoneTarget } from "../../../shared/task-drag";
import type {
  ParentPlanGroup,
  PlanGeometry,
  PlanGraph,
  PlanLayoutSpec,
  PlanNodePlacement,
  StandaloneChainPlan,
} from "../../../shared/task-plan";
import { Image, PanResponder, signal, View } from "nsh";
import { tasksApi } from "../../../api/domains/tasks";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { uiText } from "../../../i18n";
import { taskExecutorId } from "../../../shared/chat-helpers";
import {
  createDropZoneRegistry,
  hitTestDropZone,
} from "../../../shared/task-drag";
import { taskHint } from "../../../shared/task-facts";
import {
  buildPlanEdgesSvgUri,
  buildPlanGraph,
  collectParentSubtasks,
  computePlanGeometry,
  groupPlanTasks,
  lastPlanStepIds,
  planStepsRemaining,
} from "../../../shared/task-plan";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextEmptyState,
  NextScroll,
  NextText,
  TaskGlyph,
  WinkfoldAvatar,
} from "../../ui";

const dragThreshold = 6;
const handleHitWidth = space[16];
const connectorDotSize = space[8];
const legendDashWidth = space[16];
const depModalWidth = 420;
const completedHeaderHeight = 32;

const standardLayout: PlanLayoutSpec = {
  left: space[12],
  cardsTop: 28,
  cardWidth: 248,
  cardHeight: 56,
  columnGap: space[32],
  rowGap: space[8],
  tileHeight: space[40],
};

const compactLayout: PlanLayoutSpec = {
  left: space[8],
  cardsTop: space[24],
  cardWidth: 216,
  cardHeight: 52,
  columnGap: space[24],
  rowGap: space[8],
  tileHeight: 36,
};

function NextAddDependencyModal(props: {
  sourceTask: BoardTaskView | null;
  candidates: BoardTaskView[];
  onClose: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const lock = createSubmitLock();
  const locked = { errorPolicy: "banner", lock } as const;
  const wait = useSubmit(tasksApi.mutations.addDependency, locked);
  const unwait = useSubmit(tasksApi.mutations.removeDependency, locked);

  const toggleDependency = async (target: BoardTaskView) => {
    const src = props.sourceTask;
    if (!src) return;
    const alreadyWaits = (target.dependsOn ?? []).some(
      (edge) => edge.taskId === src.id,
    );
    await (alreadyWaits ? unwait : wait).run(
      { taskId: target.id, dependsOn: src.id },
      { onSettled: () => props.onClose() },
    );
  };

  return (
    <If when={props.sourceTask}>
      {(src) => {
        const eligible = () =>
          props.candidates.filter(
            (candidate) =>
              candidate.id !== src().id && candidate.status !== "cancelled",
          );
        return (
          <Modal
            testID="next-plan-add-dep-modal"
            title={uiText("addDependency")}
            subtitle={`#${src().number} ${src().title}`}
            width={depModalWidth}
            onClose={props.onClose}
          >
            <View style={{ gap: space[8] }}>
              <NextText variant="caption" tone="muted">
                {uiText("thisTaskWaitsForTheTasks")}
              </NextText>
              <Each of={eligible()} key={(t) => t.id}>
                {(candidate) => {
                  const waits = () =>
                    (candidate().dependsOn ?? []).some(
                      (edge) => edge.taskId === src().id,
                    );
                  return (
                    <View
                      testID={`next-plan-dep-candidate-${candidate().id}`}
                      role="button"
                      accessibilityState={{ selected: waits() }}
                      onPress={() => void toggleDependency(candidate())}
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        borderWidth: border.hair,
                        borderColor: waits() ? c().ink : el().cardBorder,
                        backgroundColor: waits() ? el().cardActive : el().card,
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <View
                          style={{
                            ...row,
                            gap: space[8],
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <TaskGlyph status={candidate().status} />
                          <NextText variant="caption" tone="muted" mono>
                            {`#${candidate().number}`}
                          </NextText>
                          <NextText
                            variant="small"
                            lines={1}
                            style={{ flex: 1 }}
                          >
                            {candidate().title}
                          </NextText>
                        </View>
                        <If when={waits()}>
                          <KubaiIcon name="check" sm />
                        </If>
                      </NextChromeText>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Modal>
        );
      }}
    </If>
  );
}

function PlanNodeCard(props: {
  node: PlanNodePlacement;
  allTasks: BoardTaskView[];
  selected: boolean;
  dropHighlight: boolean;
  draggingSource: boolean;
  compact: boolean;
  bindNodeRef: (el: ViewRef | null) => void;
  onSelect: () => void;
  onOpenConnectModal: () => void;
  onDragStart: (startPoint: { x: number; y: number }) => void;
  onDragMove: (point: { x: number; y: number }) => void;
  onDragEnd: (point: { x: number; y: number }, cancelled: boolean) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const execId = () => taskExecutorId(props.node.task);
  const hint = () => taskHint(props.node.task, props.allTasks);
  let suppressPress = false;

  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_e, g) =>
      Math.hypot(g.dx, g.dy) >= dragThreshold,
    onPanResponderGrant: (_e, g) => {
      suppressPress = true;
      props.onDragStart({ x: g.x0 + g.dx, y: g.y0 + g.dy });
    },
    onPanResponderMove: (_e, g) => {
      props.onDragMove({ x: g.x0 + g.dx, y: g.y0 + g.dy });
    },
    onPanResponderRelease: (_e, g) => {
      props.onDragEnd({ x: g.x0 + g.dx, y: g.y0 + g.dy }, false);
      setTimeout(() => {
        suppressPress = false;
      }, 0);
    },
    onPanResponderTerminate: (_e, g) => {
      props.onDragEnd({ x: g.x0 + g.dx, y: g.y0 + g.dy }, true);
      setTimeout(() => {
        suppressPress = false;
      }, 0);
    },
  });

  const borderColor = () => {
    if (props.dropHighlight) return c().blue;
    if (props.selected) return c().ink;
    if (props.node.critical) return c().strong;
    return el().cardBorder;
  };

  return (
    <View
      ref={props.bindNodeRef}
      testID={`next-plan-node-${props.node.task.id}`}
      style={{
        position: "absolute",
        left: props.node.x,
        top: props.node.y,
        width: props.node.width,
        height: props.node.height,
        ...row,
        alignItems: "stretch",
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: borderColor(),
        backgroundColor: props.dropHighlight
          ? c().blueFill
          : props.selected
            ? el().cardActive
            : el().card,
        boxShadow: props.selected
          ? [...el().shadow.float]
          : [...el().shadow.btn],
        opacity: props.draggingSource ? opacity.muted : 1,
      }}
    >
      {/* Clickable card body */}
      <View
        role="button"
        accessibilityLabel={`#${props.node.task.number} ${props.node.task.title}`}
        accessibilityState={{ selected: props.selected }}
        onPress={props.onSelect}
        hoverStyle={{ backgroundColor: el().cardHover }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          flex: 1,
          minWidth: 0,
          justifyContent: "center",
          paddingLeft: space[8],
          paddingRight: space[4],
          paddingVertical: space[4],
          gap: space[2],
          cursor: "pointer",
        }}
      >
        <NextChromeText>
          <View
            style={{ ...row, justifyContent: "space-between", gap: space[4] }}
          >
            <View style={{ ...row, gap: space[4], minWidth: 0, flex: 1 }}>
              <TaskGlyph status={props.node.task.status} />
              <NextText variant="caption" tone="muted" mono>
                {`#${props.node.task.number}`}
              </NextText>
              <If when={props.node.task.status === "blocked"}>
                <KubaiIcon name="lock" sm />
              </If>
            </View>
            <If when={execId()}>
              {(aid) => (
                <WinkfoldAvatar id={aid()} size={avatar.sm} shape="circle" />
              )}
            </If>
          </View>

          <NextText
            variant={props.compact ? "caption" : "small"}
            weight={weight.medium}
            lines={1}
          >
            {props.node.task.title}
          </NextText>

          <If when={!props.compact && hint()}>
            {(h) => (
              <NextText variant="caption" tone="faint" lines={1}>
                {h()}
              </NextText>
            )}
          </If>
        </NextChromeText>
      </View>

      {/* Right-edge connector handle (drag to connect or click to add dependency) */}
      <View
        testID={`next-plan-handle-${props.node.task.id}`}
        role="button"
        accessibilityLabel={uiText("addDependency")}
        {...pan.panHandlers}
        onPress={() => {
          if (!suppressPress) props.onOpenConnectModal();
        }}
        hoverStyle={{ backgroundColor: el().cardActive }}
        focusVisibleStyle={focusRing(c(), "inset")}
        style={{
          width: handleHitWidth,
          alignItems: "center",
          justifyContent: "center",
          borderLeftWidth: border.hair,
          borderLeftColor: el().cardBorder,
          cursor: "grab",
          flexShrink: 0,
        }}
      >
        <View
          style={{
            width: connectorDotSize,
            height: connectorDotSize,
            borderRadius: radius.pill,
            backgroundColor: props.node.critical ? c().ink : c().muted,
          }}
        />
      </View>
    </View>
  );
}

/**
 * Interactive SVG + positioned card canvas for a layered dependency DAG.
 */
function NextPlanGraphCanvas(props: {
  tasks: BoardTaskView[];
  allTasks: BoardTaskView[];
  graph: PlanGraph;
  selectedTaskId?: string;
  compact?: boolean;
  onSelectTask: (id: string) => void;
  onAddStep?: (dependsOnIds: string[]) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const layout = () => (props.compact ? compactLayout : standardLayout);
  const geom = (): PlanGeometry =>
    computePlanGeometry(props.graph, layout(), {
      includeAddStepTile: Boolean(props.onAddStep),
    });

  const draggingFromId = signal<string | null>(null);
  const dropOverId = signal<string | null>(null);
  const draftPointer = signal<{ x: number; y: number } | null>(null);
  const depModalSource = signal<BoardTaskView | null>(null);

  let canvasRef: ViewRef | null = null;
  let canvasOrigin = { x: 0, y: 0 };
  let measuredZonesPromise: Promise<DropZoneTarget<string>[]> | null = null;

  const registry = createDropZoneRegistry<string>(() =>
    props.tasks.map((t) => t.id),
  );

  const edgeColor = (
    fromStatus: BoardTaskView["status"],
    critical: boolean,
  ) => {
    if (critical) return c().ink;
    if (fromStatus === "done" || fromStatus === "in_review") return c().green;
    return c().mutedInk;
  };

  const svgUri = () => {
    const g = geom();
    const fromId = draggingFromId();
    const sourceNode = fromId ? g.nodeById.get(fromId) : undefined;
    const ptr = draftPointer();
    const draft =
      sourceNode && ptr
        ? {
            sx: sourceNode.x + sourceNode.width,
            sy: sourceNode.y + sourceNode.height / 2,
            tx: ptr.x - canvasOrigin.x,
            ty: ptr.y - canvasOrigin.y,
            stroke: c().blue,
          }
        : null;

    return buildPlanEdgesSvgUri({
      width: g.width,
      height: g.height,
      edges: g.edges.map((edge) => ({
        d: edge.d,
        stroke: edgeColor(edge.fromStatus, edge.critical),
        strokeWidth: edge.critical ? border.thick : border.hair,
        opacity: edge.critical ? opacity.hover : opacity.disabled,
      })),
      draft,
    });
  };

  const beginDrag = (fromId: string, point: { x: number; y: number }) => {
    draggingFromId.set(fromId);
    draftPointer.set(point);
    dropOverId.set(null);
    measuredZonesPromise = registry.measure();
    void canvasRef?.measure().then((box) => {
      if (box) canvasOrigin = box.pagePosition;
    });
  };

  const moveDrag = (fromId: string, point: { x: number; y: number }) => {
    draftPointer.set(point);
    const pending = measuredZonesPromise;
    if (!pending) return;
    void pending.then((zones) => {
      if (draggingFromId() !== fromId) return;
      const hit = hitTestDropZone(point, zones);
      dropOverId.set(hit && hit !== fromId ? hit : null);
    });
  };

  const drop = useSubmit(tasksApi.mutations.addDependency, {
    errorPolicy: "banner",
    lock: "open",
  });

  const endDrag = async (
    fromId: string,
    point: { x: number; y: number },
    cancelled: boolean,
  ) => {
    const pending = measuredZonesPromise;
    draggingFromId.set(null);
    draftPointer.set(null);
    dropOverId.set(null);
    measuredZonesPromise = null;
    if (cancelled || !pending) return;
    const zones = await pending;
    const hit = hitTestDropZone(point, zones);
    if (hit && hit !== fromId && props.tasks.some((t) => t.id === hit)) {
      await drop.run({ taskId: hit, dependsOn: fromId });
    }
  };

  const g = () => geom();

  return (
    <View style={{ gap: space[8] }}>
      <NextScroll horizontal scrollbar={false}>
        <View
          ref={(elRef) => {
            canvasRef = elRef;
          }}
          style={{
            position: "relative",
            width: g().width,
            height: g().height,
          }}
        >
          {/* Step column headers */}
          <Each of={g().columnXs} key={(cx, idx) => `${idx}:${cx}`}>
            {(cx, idx) => (
              <View
                style={{
                  position: "absolute",
                  left: cx(),
                  top: space[4],
                }}
              >
                <NextText variant="caption" tone="faint" mono>
                  {uiText("taskStepState", {
                    step: idx() + 1,
                    state: `${props.graph.columns[idx()]?.length ?? 0}`,
                  })}
                </NextText>
              </View>
            )}
          </Each>

          {/* Back SVG curve overlay */}
          <Image
            src={svgUri()}
            fadeDuration={0}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: g().width,
              height: g().height,
              pointerEvents: "none",
            }}
          />

          {/* DAG Task Cards */}
          <Each of={g().nodes} key={(node) => node.task.id}>
            {(node) => (
              <PlanNodeCard
                node={node()}
                allTasks={props.allTasks}
                selected={props.selectedTaskId === node().task.id}
                dropHighlight={dropOverId() === node().task.id}
                draggingSource={draggingFromId() === node().task.id}
                compact={Boolean(props.compact)}
                bindNodeRef={registry.bindRef(node().task.id)}
                onSelect={() => props.onSelectTask(node().task.id)}
                onOpenConnectModal={() => depModalSource.set(node().task)}
                onDragStart={(pt) => beginDrag(node().task.id, pt)}
                onDragMove={(pt) => moveDrag(node().task.id, pt)}
                onDragEnd={(pt, cancelled) =>
                  void endDrag(node().task.id, pt, cancelled)
                }
              />
            )}
          </Each>

          {/* "Add a step at the end" tile */}
          <If when={props.onAddStep ? g().addStepTile : undefined}>
            {(tile) => (
              <View
                testID="next-plan-add-step-tile"
                role="button"
                accessibilityLabel={uiText("addAStepAtTheEnd")}
                onPress={() => props.onAddStep?.(lastPlanStepIds(props.graph))}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  position: "absolute",
                  left: tile().x,
                  top: tile().y,
                  width: tile().width,
                  height: tile().height,
                  ...row,
                  justifyContent: "center",
                  gap: space[4],
                  borderRadius: radius.lg,
                  borderWidth: border.hair,
                  borderStyle: "dashed",
                  borderColor: c().strong,
                  backgroundColor: el().surfaceStyle.backgroundColor,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <KubaiIcon name="plus" sm tone="mutedInk" />
                  <NextText
                    variant="caption"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("addAStepAtTheEnd")}
                  </NextText>
                </NextChromeText>
              </View>
            )}
          </If>
        </View>
      </NextScroll>

      <NextAddDependencyModal
        sourceTask={depModalSource()}
        candidates={props.tasks}
        onClose={() => depModalSource.set(null)}
      />
    </View>
  );
}

function PlanLegend() {
  const c = colors();
  const el = () => nextElevation(c());

  return (
    <View
      testID="next-plan-legend"
      style={{
        ...row,
        flexWrap: "wrap",
        gap: space[16],
        paddingVertical: space[8],
        paddingHorizontal: space[12],
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().surfaceBorder,
        ...el().surfaceStyle,
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <View
          style={{
            width: legendDashWidth,
            height: border.thick,
            backgroundColor: c().ink,
            borderRadius: radius.pill,
          }}
        />
        <NextText variant="caption" tone="mutedInk">
          {uiText("criticalPath")}
        </NextText>
      </View>

      <View style={{ ...row, gap: space[8] }}>
        <View
          style={{
            width: legendDashWidth,
            height: border.thick,
            backgroundColor: c().green,
            borderRadius: radius.pill,
          }}
        />
        <NextText variant="caption" tone="mutedInk">
          {uiText("inReviewLetsNextGo")}
        </NextText>
      </View>

      <NextText variant="caption" tone="muted">
        {uiText("dragToMakeWait")}
      </NextText>
    </View>
  );
}

function ParentPlanCard(props: {
  group: ParentPlanGroup;
  allTasks: BoardTaskView[];
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  onCreateSubtask: (parentId: string) => void;
  onAddStep: (opts: {
    parentId?: string;
    conversationId?: string;
    dependsOn: string[];
  }) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const subtitle = () =>
    props.group.remainingSteps > 0
      ? uiText("stepsToGo", {
          number: props.group.parent.number,
          count: props.group.remainingSteps,
        })
      : uiText("stepsAllDone", { number: props.group.parent.number });

  return (
    <View
      testID={`next-plan-parent-${props.group.parent.id}`}
      style={{
        gap: space[8],
        padding: space[12],
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().surfaceBorder,
        ...el().surfaceStyle,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          flexWrap: "wrap",
        }}
      >
        <View
          role="button"
          onPress={() => props.onSelectTask(props.group.parent.id)}
          hoverStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[8],
            flex: 1,
            minWidth: 0,
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <TaskGlyph status={props.group.parent.status} />
            <NextText variant="small" weight={weight.strong} lines={1}>
              {props.group.parent.title}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {subtitle()}
            </NextText>
          </NextChromeText>
        </View>

        <View
          testID={`next-plan-add-subtask-${props.group.parent.id}`}
          role="button"
          accessibilityLabel={uiText("addSubtask")}
          onPress={() => props.onCreateSubtask(props.group.parent.id)}
          hoverStyle={{ backgroundColor: el().cardHover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[4],
            height: control.sm,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            ...el().cardStyle,
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <KubaiIcon name="plus" sm />
            <NextText variant="caption" weight={weight.medium}>
              {uiText("addSubtask")}
            </NextText>
          </NextChromeText>
        </View>
      </View>

      <NextPlanGraphCanvas
        tasks={props.group.subtasks}
        allTasks={props.allTasks}
        graph={props.group.graph}
        selectedTaskId={props.selectedTaskId}
        onSelectTask={props.onSelectTask}
        onAddStep={(deps) =>
          props.onAddStep({
            parentId: props.group.parent.id,
            conversationId: props.group.parent.conversationId ?? undefined,
            dependsOn: deps,
          })
        }
      />
    </View>
  );
}

function StandaloneChainCard(props: {
  item: StandaloneChainPlan;
  allTasks: BoardTaskView[];
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  onAddStep: (opts: {
    parentId?: string;
    conversationId?: string;
    dependsOn: string[];
  }) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const headerText = () => {
    const tasks = props.item.chain.tasks.length;
    const steps = props.item.remainingSteps;
    if (steps === 0) {
      return uiText("chainAllDone", {
        number: props.item.chain.terminal.number,
        tasks,
      });
    }
    if (steps === 1) {
      return uiText("chainStepToGo", {
        number: props.item.chain.terminal.number,
        tasks,
      });
    }
    return uiText("chainStepsToGo", {
      number: props.item.chain.terminal.number,
      tasks,
      steps,
    });
  };

  return (
    <View
      testID={`next-plan-chain-${props.item.chain.key}`}
      style={{
        gap: space[8],
        padding: space[12],
        borderRadius: radius.lg,
        borderWidth: border.hair,
        borderColor: el().surfaceBorder,
        ...el().surfaceStyle,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View
          role="button"
          onPress={() => props.onSelectTask(props.item.chain.terminal.id)}
          hoverStyle={{ opacity: opacity.hover }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            gap: space[8],
            flex: 1,
            minWidth: 0,
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <TaskGlyph status={props.item.chain.terminal.status} />
            <NextText variant="small" weight={weight.strong} lines={1}>
              {props.item.chain.terminal.title}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {headerText()}
            </NextText>
          </NextChromeText>
        </View>
      </View>

      <NextPlanGraphCanvas
        tasks={props.item.chain.tasks}
        allTasks={props.allTasks}
        graph={props.item.graph}
        selectedTaskId={props.selectedTaskId}
        onSelectTask={props.onSelectTask}
        onAddStep={(deps) =>
          props.onAddStep({
            conversationId:
              props.item.chain.terminal.conversationId ?? undefined,
            dependsOn: deps,
          })
        }
      />
    </View>
  );
}

/**
 * Full-page Plan dependency DAG view rendered inside NextTasksPage when `view === "plan"`.
 */
export function NextTasksPlanBoard(props: {
  tasks: BoardTaskView[];
  selectedTaskId: string;
  onSelectTask: (id: string) => void;
  onCreateSubtask: (parentId: string) => void;
  onAddStep: (opts: {
    parentId?: string;
    conversationId?: string;
    dependsOn: string[];
  }) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const completedOpen = signal(false);

  const grouped = () => groupPlanTasks(props.tasks);
  const completedCount = () =>
    grouped().completedParents.length + grouped().completedChains.length;
  const hasAny = () =>
    grouped().activeParents.length > 0 ||
    grouped().activeChains.length > 0 ||
    completedCount() > 0;

  return (
    <View
      testID="next-tasks-plan"
      style={{ flex: 1, backgroundColor: el().recessed, overflow: "hidden" }}
    >
      <If
        when={hasAny()}
        else={
          <NextEmptyState
            testID="next-plan-empty"
            size="page"
            loading={null}
            empty={{
              icon: "workflow",
              title: uiText("noPlansYet"),
              description: uiText("noPlansYetDescription"),
            }}
          />
        }
      >
        <NextScroll
          style={{ flex: 1 }}
          contentStyle={{
            padding: space[16],
            gap: space[16],
          }}
        >
          <PlanLegend />

          <Each of={grouped().activeParents} key={(group) => group.parent.id}>
            {(group) => (
              <ParentPlanCard
                group={group()}
                allTasks={props.tasks}
                selectedTaskId={props.selectedTaskId}
                onSelectTask={props.onSelectTask}
                onCreateSubtask={props.onCreateSubtask}
                onAddStep={props.onAddStep}
              />
            )}
          </Each>

          <Each of={grouped().activeChains} key={(item) => item.chain.key}>
            {(item) => (
              <StandaloneChainCard
                item={item()}
                allTasks={props.tasks}
                selectedTaskId={props.selectedTaskId}
                onSelectTask={props.onSelectTask}
                onAddStep={props.onAddStep}
              />
            )}
          </Each>

          <If when={completedCount() > 0}>
            <View style={{ gap: space[12] }}>
              <View
                testID="next-plan-completed-toggle"
                role="button"
                accessibilityState={{ expanded: completedOpen() }}
                onPress={() => completedOpen.set(!completedOpen())}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  alignSelf: "flex-start",
                  height: completedHeaderHeight,
                  gap: space[8],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...el().surfaceStyle,
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <KubaiIcon
                    name={completedOpen() ? "down" : "right"}
                    sm
                    tone="mutedInk"
                  />
                  <NextText
                    variant="small"
                    tone="mutedInk"
                    weight={weight.medium}
                  >
                    {uiText("completedPlans", { count: completedCount() })}
                  </NextText>
                </NextChromeText>
              </View>

              <If when={completedOpen()}>
                <View style={{ gap: space[12] }}>
                  <Each
                    of={grouped().completedParents}
                    key={(group) => group.parent.id}
                  >
                    {(group) => (
                      <ParentPlanCard
                        group={group()}
                        allTasks={props.tasks}
                        selectedTaskId={props.selectedTaskId}
                        onSelectTask={props.onSelectTask}
                        onCreateSubtask={props.onCreateSubtask}
                        onAddStep={props.onAddStep}
                      />
                    )}
                  </Each>

                  <Each
                    of={grouped().completedChains}
                    key={(item) => item.chain.key}
                  >
                    {(item) => (
                      <StandaloneChainCard
                        item={item()}
                        allTasks={props.tasks}
                        selectedTaskId={props.selectedTaskId}
                        onSelectTask={props.onSelectTask}
                        onAddStep={props.onAddStep}
                      />
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>
        </NextScroll>
      </If>
    </View>
  );
}

/**
 * Embedded subtask Plan DAG rendered inside `NextTaskDetailModal` for parent tasks.
 */
export function NextTaskPlanSubgraph(props: {
  parent: BoardTaskView;
  allTasks: BoardTaskView[];
  selectedTaskId?: string;
  onSelectTask: (id: string) => void;
  onCreateSubtask?: (parentId: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const subtasks = () => collectParentSubtasks(props.parent.id, props.allTasks);
  const graph = () => buildPlanGraph(subtasks());
  const remaining = () => planStepsRemaining(graph());

  return (
    <If when={subtasks().length > 0}>
      <View
        testID="next-task-modal-plan-subgraph"
        style={{
          gap: space[8],
          padding: space[12],
          borderRadius: radius.lg,
          borderWidth: border.hair,
          borderColor: el().surfaceBorder,
          ...el().surfaceStyle,
        }}
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
          }}
        >
          <View style={{ ...row, gap: space[8] }}>
            <KubaiIcon name="workflow" sm />
            <NextText variant="small" weight={weight.strong}>
              {uiText("subtaskPlan")}
            </NextText>
            <NextText variant="caption" tone="muted" mono>
              {remaining() > 0
                ? uiText("stepsToGo", {
                    number: props.parent.number,
                    count: remaining(),
                  })
                : uiText("stepsAllDone", { number: props.parent.number })}
            </NextText>
          </View>

          <If when={props.onCreateSubtask}>
            <View
              role="button"
              onPress={() => props.onCreateSubtask?.(props.parent.id)}
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                gap: space[4],
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().cardStyle,
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <KubaiIcon name="plus" sm />
                <NextText variant="caption" weight={weight.medium}>
                  {uiText("addSubtask")}
                </NextText>
              </NextChromeText>
            </View>
          </If>
        </View>

        <NextPlanGraphCanvas
          tasks={subtasks()}
          allTasks={props.allTasks}
          graph={graph()}
          selectedTaskId={props.selectedTaskId}
          compact
          onSelectTask={props.onSelectTask}
        />
      </View>
    </If>
  );
}
