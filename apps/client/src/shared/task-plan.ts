import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { StandalonePlanChain } from "./task-facts";
import { planLevels, standaloneDependencyChains } from "./task-facts";

export interface PlanGraph {
  columns: BoardTaskView[][];
  critical: Set<string>;
  parents: Map<string, string>;
  shape: string;
}

/** Builds a layered DAG representation from non-cancelled tasks ordered by task number. */
export function buildPlanGraph(all: readonly BoardTaskView[]): PlanGraph {
  const tasks = all
    .filter((task) => task.status !== "cancelled")
    .sort((a, b) => a.number - b.number);
  const { levels, parents } = planLevels(tasks);
  const columns: BoardTaskView[][] = [];
  for (const task of tasks) {
    (columns[levels.get(task.id) ?? 0] ??= []).push(task);
  }
  const critical = new Set<string>();
  let last = columns.at(-1)?.[0]?.id;
  while (last && !critical.has(last)) {
    critical.add(last);
    last = parents.get(last);
  }
  const shape = columns
    .map((column) =>
      column
        .map(
          (task) =>
            `${task.id}:${task.status}:${(task.dependsOn ?? []).map((edge) => edge.taskId).join(",")}`,
        )
        .join(" "),
    )
    .join("|");
  return { columns, critical, parents, shape };
}

/** Task IDs sitting in the final step column (used when appending a sequential next step). */
export function lastPlanStepIds(graph: PlanGraph): string[] {
  return (graph.columns.at(-1) ?? []).map((task) => task.id);
}

/** Count of layered columns in a plan that still contain non-done, non-cancelled work. */
export function planStepsRemaining(graph: PlanGraph): number {
  return graph.columns.filter((column) =>
    column.some(
      (task) => task.status !== "done" && task.status !== "cancelled",
    ),
  ).length;
}

/** Collects all descendant subtasks under a parent task, breadth-first without cycles. */
export function collectParentSubtasks(
  parentId: string,
  allTasks: readonly BoardTaskView[],
): BoardTaskView[] {
  const byParent = new Map<string, BoardTaskView[]>();
  for (const task of allTasks) {
    if (!task.parentId) continue;
    const list = byParent.get(task.parentId);
    if (list) list.push(task);
    else byParent.set(task.parentId, [task]);
  }
  const result: BoardTaskView[] = [];
  const seen = new Set<string>([parentId]);
  const queue = [parentId];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const child of byParent.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      result.push(child);
      queue.push(child.id);
    }
  }
  return result.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
}

export interface ParentPlanGroup {
  parent: BoardTaskView;
  subtasks: BoardTaskView[];
  graph: PlanGraph;
  remainingSteps: number;
  active: boolean;
}

export interface StandaloneChainPlan {
  chain: StandalonePlanChain;
  graph: PlanGraph;
  remainingSteps: number;
}

export interface GroupedPlanData {
  activeParents: ParentPlanGroup[];
  completedParents: ParentPlanGroup[];
  activeChains: StandaloneChainPlan[];
  completedChains: StandaloneChainPlan[];
}

/** Groups visible tasks into parent-task DAGs and standalone dependency chains. */
export function groupPlanTasks(
  allTasks: readonly BoardTaskView[],
): GroupedPlanData {
  const presentIds = new Set(allTasks.map((task) => task.id));
  const byParent = new Map<string, BoardTaskView[]>();
  const parentIds = new Set<string>();
  for (const task of allTasks) {
    if (!task.parentId || !presentIds.has(task.parentId)) continue;
    parentIds.add(task.parentId);
    const list = byParent.get(task.parentId);
    if (list) list.push(task);
    else byParent.set(task.parentId, [task]);
  }

  const topParents = allTasks
    .filter(
      (task) =>
        parentIds.has(task.id) &&
        (!task.parentId || !presentIds.has(task.parentId)),
    )
    .sort((a, b) => b.number - a.number || a.id.localeCompare(b.id));

  const collectDescendants = (rootId: string): BoardTaskView[] => {
    const out: BoardTaskView[] = [];
    const seen = new Set<string>([rootId]);
    const queue = [rootId];
    for (let i = 0; i < queue.length; i++) {
      for (const child of byParent.get(queue[i]!) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        out.push(child);
        queue.push(child.id);
      }
    }
    return out.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  };

  const activeParents: ParentPlanGroup[] = [];
  const completedParents: ParentPlanGroup[] = [];
  for (const parent of topParents) {
    const subtasks = collectDescendants(parent.id);
    const graph = buildPlanGraph(subtasks);
    const remainingSteps = planStepsRemaining(graph);
    const active =
      (parent.status !== "done" && parent.status !== "cancelled") ||
      subtasks.some((t) => t.status !== "done" && t.status !== "cancelled");
    const entry: ParentPlanGroup = {
      parent,
      subtasks,
      graph,
      remainingSteps,
      active,
    };
    if (active) activeParents.push(entry);
    else completedParents.push(entry);
  }

  const standalone = standaloneDependencyChains([...allTasks], parentIds);
  const toChainPlan = (chain: StandalonePlanChain): StandaloneChainPlan => {
    const graph = buildPlanGraph(chain.tasks);
    return {
      chain,
      graph,
      remainingSteps: planStepsRemaining(graph),
    };
  };

  return {
    activeParents,
    completedParents,
    activeChains: standalone.active.map(toChainPlan),
    completedChains: standalone.completed.map(toChainPlan),
  };
}

export interface PlanLayoutSpec {
  left: number;
  cardsTop: number;
  cardWidth: number;
  cardHeight: number;
  columnGap: number;
  rowGap: number;
  tileHeight: number;
}

export interface PlanNodePlacement {
  task: BoardTaskView;
  columnIndex: number;
  rowIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  critical: boolean;
}

interface PlanEdgeGeometry {
  fromId: string;
  toId: string;
  fromStatus: BoardTaskStatus;
  critical: boolean;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  d: string;
}

export interface PlanGeometry {
  width: number;
  height: number;
  columnXs: number[];
  nodes: PlanNodePlacement[];
  nodeById: Map<string, PlanNodePlacement>;
  edges: PlanEdgeGeometry[];
  addStepTile?: {
    columnIndex: number;
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

/** Computes deterministic 2D node placements and cubic Bezier dependency edges for a `PlanGraph`. */
export function computePlanGeometry(
  graph: PlanGraph,
  layout: PlanLayoutSpec,
  options?: { includeAddStepTile?: boolean },
): PlanGeometry {
  const pitch = layout.cardHeight + layout.rowGap;
  const xAt = (column: number) =>
    layout.left + column * (layout.cardWidth + layout.columnGap);
  const yAt = (index: number) => layout.cardsTop + index * pitch;

  const nodes: PlanNodePlacement[] = [];
  const nodeById = new Map<string, PlanNodePlacement>();
  const columnXs: number[] = [];

  graph.columns.forEach((column, colIdx) => {
    const colX = xAt(colIdx);
    columnXs.push(colX);
    column.forEach((task, rowIdx) => {
      const node: PlanNodePlacement = {
        task,
        columnIndex: colIdx,
        rowIndex: rowIdx,
        x: colX,
        y: yAt(rowIdx),
        width: layout.cardWidth,
        height: layout.cardHeight,
        critical: graph.critical.has(task.id),
      };
      nodes.push(node);
      nodeById.set(task.id, node);
    });
  });

  const rowsHeight = Math.max(
    layout.cardHeight,
    ...graph.columns.map((col) => col.length * pitch - layout.rowGap),
  );
  const lastColCount = graph.columns.at(-1)?.length ?? 0;
  const lastColIdx = Math.max(0, graph.columns.length - 1);
  const tileY = yAt(lastColCount);
  const tileHeight = options?.includeAddStepTile
    ? lastColCount * pitch + layout.tileHeight
    : 0;
  const height = layout.cardsTop + Math.max(rowsHeight, tileHeight);
  const width =
    xAt(Math.max(1, graph.columns.length)) - layout.columnGap + layout.left;

  const edges: PlanEdgeGeometry[] = [];
  for (const column of graph.columns) {
    for (const task of column) {
      const to = nodeById.get(task.id);
      if (!to) continue;
      for (const edge of task.dependsOn ?? []) {
        const from = nodeById.get(edge.taskId);
        if (!from || to.x <= from.x) continue;
        const sx = from.x + from.width;
        const sy = from.y + from.height / 2;
        const tx = to.x;
        const ty = to.y + to.height / 2;
        const middle = (sx + tx) / 2;
        edges.push({
          fromId: edge.taskId,
          toId: task.id,
          fromStatus: from.task.status,
          critical:
            graph.critical.has(edge.taskId) && graph.critical.has(task.id),
          sx,
          sy,
          tx,
          ty,
          d: `M ${sx} ${sy} C ${middle} ${sy}, ${middle} ${ty}, ${tx} ${ty}`,
        });
      }
    }
  }

  return {
    width,
    height,
    columnXs,
    nodes,
    nodeById,
    edges,
    addStepTile: options?.includeAddStepTile
      ? {
          columnIndex: lastColIdx,
          x: xAt(lastColIdx),
          y: tileY,
          width: layout.cardWidth,
          height: layout.tileHeight,
        }
      : undefined,
  };
}

export interface StyledPlanEdge {
  d: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  dashed?: boolean;
}

/** Encodes a crisp SVG overlay URI of cubic Bezier plan edges (and optional drag-to-connect curve). */
export function buildPlanEdgesSvgUri(params: {
  width: number;
  height: number;
  edges: readonly StyledPlanEdge[];
  draft?: {
    sx: number;
    sy: number;
    tx: number;
    ty: number;
    stroke: string;
  } | null;
}): string {
  const w = Math.max(1, Math.round(params.width));
  const h = Math.max(1, Math.round(params.height));
  const paths = params.edges
    .map((edge) => {
      const dash = edge.dashed ? ' stroke-dasharray="4 4"' : "";
      return `<path d="${edge.d}" fill="none" stroke="${edge.stroke}" stroke-width="${edge.strokeWidth}" stroke-opacity="${edge.opacity}" stroke-linecap="round"${dash}/>`;
    })
    .join("");
  const draft = params.draft
    ? (() => {
        const mid = (params.draft.sx + params.draft.tx) / 2;
        const d = `M ${params.draft.sx} ${params.draft.sy} C ${mid} ${params.draft.sy}, ${mid} ${params.draft.ty}, ${params.draft.tx} ${params.draft.ty}`;
        return `<path d="${d}" fill="none" stroke="${params.draft.stroke}" stroke-width="2" stroke-dasharray="4 4" stroke-linecap="round"/>`;
      })()
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${paths}${draft}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
