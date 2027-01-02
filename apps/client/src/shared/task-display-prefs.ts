import type { TaskDisplayProps, TaskGroupBy, TaskViewMode } from "./task-facts";
import { signal, Storage } from "nsh";

/** Display choices kept on this device for the Tasks page. */
export interface TaskDisplayConfig {
  view: TaskViewMode;
  groupBy: TaskGroupBy;
  showDone: boolean;
  showArchived: boolean;
  showWorkers?: boolean;
  showProps: TaskDisplayProps;
}

export interface TaskDisplayPatch {
  view?: TaskViewMode;
  groupBy?: TaskGroupBy;
  showDone?: boolean;
  showArchived?: boolean;
  showWorkers?: boolean;
  showProps?: Partial<TaskDisplayProps>;
}

const key = "eta.tasks.display.v1";

const viewModes = ["list", "board", "plan"] as const;
const groupModes = ["status", "parent"] as const;
const propKeys = ["run", "usage", "time"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads only valid display fields from a stored value, so one bad field cannot reset the others. */
export function parseTaskDisplayPrefs(
  raw: string | null | undefined,
): TaskDisplayPatch | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const patch: TaskDisplayPatch = {};
  if (viewModes.includes(parsed.view as TaskViewMode))
    patch.view = parsed.view as TaskViewMode;
  if (groupModes.includes(parsed.groupBy as TaskGroupBy))
    patch.groupBy = parsed.groupBy as TaskGroupBy;
  if (typeof parsed.showDone === "boolean") patch.showDone = parsed.showDone;
  if (typeof parsed.showArchived === "boolean")
    patch.showArchived = parsed.showArchived;
  if (typeof parsed.showWorkers === "boolean")
    patch.showWorkers = parsed.showWorkers;
  if (isRecord(parsed.showProps)) {
    const fields: Partial<TaskDisplayProps> = {};
    for (const prop of propKeys)
      if (typeof parsed.showProps[prop] === "boolean")
        fields[prop] = parsed.showProps[prop] as boolean;
    if (Object.keys(fields).length) patch.showProps = fields;
  }
  return patch;
}

export interface TaskDisplayPrefs {
  view: () => TaskViewMode;
  groupBy: () => TaskGroupBy;
  showDone: () => boolean;
  showArchived: () => boolean;
  showWorkers: () => boolean;
  showProps: () => TaskDisplayProps;
  changeView: (next: TaskViewMode) => void;
  changeGroupBy: (next: TaskGroupBy) => void;
  changeShowDone: (next: boolean) => void;
  changeShowArchived: (next: boolean) => void;
  changeShowWorkers: (next: boolean) => void;
  toggleShowProp: (field: keyof TaskDisplayProps) => void;
}

/**
 * The Tasks page's display choices, read once on open and saved on each change.
 * Browser state (search, filters, open detail, folds) stays with the page.
 */
export function createTaskDisplayPrefs(
  defaults: TaskDisplayConfig,
): TaskDisplayPrefs {
  const view = signal<TaskViewMode>(defaults.view);
  const groupBy = signal<TaskGroupBy>(defaults.groupBy);
  const showDone = signal(defaults.showDone);
  const showArchived = signal(defaults.showArchived);
  const showWorkers = signal(defaults.showWorkers ?? false);
  const showProps = signal<TaskDisplayProps>({ ...defaults.showProps });
  const changed = new Set<string>();

  void Storage.getItem(key)
    .then((raw) => {
      const stored = parseTaskDisplayPrefs(raw);
      if (!stored) return;
      if (stored.view !== undefined && !changed.has("view"))
        view.set(stored.view);
      if (stored.groupBy !== undefined && !changed.has("groupBy"))
        groupBy.set(stored.groupBy);
      if (stored.showDone !== undefined && !changed.has("showDone"))
        showDone.set(stored.showDone);
      if (stored.showArchived !== undefined && !changed.has("showArchived"))
        showArchived.set(stored.showArchived);
      if (stored.showWorkers !== undefined && !changed.has("showWorkers"))
        showWorkers.set(stored.showWorkers);
      if (stored.showProps) {
        const next = { ...showProps() };
        for (const prop of propKeys) {
          const value = stored.showProps[prop];
          if (value !== undefined && !changed.has(`showProps.${prop}`))
            next[prop] = value;
        }
        showProps.set(next);
      }
    })
    .catch(() => {});

  function save() {
    void Storage.setItem(
      key,
      JSON.stringify({
        view: view(),
        groupBy: groupBy(),
        showDone: showDone(),
        showArchived: showArchived(),
        showWorkers: showWorkers(),
        showProps: showProps(),
      }),
    ).catch(() => {});
  }

  return {
    view,
    groupBy,
    showDone,
    showArchived,
    showWorkers,
    showProps,
    changeView(next) {
      changed.add("view");
      view.set(next);
      save();
    },
    changeGroupBy(next) {
      changed.add("groupBy");
      groupBy.set(next);
      save();
    },
    changeShowDone(next) {
      changed.add("showDone");
      showDone.set(next);
      save();
    },
    changeShowArchived(next) {
      changed.add("showArchived");
      showArchived.set(next);
      save();
    },
    changeShowWorkers(next) {
      changed.add("showWorkers");
      showWorkers.set(next);
      save();
    },
    toggleShowProp(field) {
      changed.add(`showProps.${field}`);
      const current = showProps();
      showProps.set({ ...current, [field]: !current[field] });
      save();
    },
  };
}
