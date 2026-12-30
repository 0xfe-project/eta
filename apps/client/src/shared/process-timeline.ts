import type { RunBlock, ToolBlock } from "@eta/client-contracts";
import {
  exitCodeOf,
  patchCounts,
  shapeOf,
  summarizeArgs,
} from "@eta/client-contracts/tool-shape";
import { uiText } from "../i18n";

// A reply's steps in everyday words, and which of them read as one: what the
// timeline draws, without how it looks.

export type StepKind =
  | "read"
  | "search"
  | "edit"
  | "write"
  | "command"
  | "plan"
  | "script"
  | "tool";

interface Action {
  kind: StepKind;
  target: string;
}

/** Finished reads and searches in a row, drawn as one step. */
export interface StepGroup {
  type: "group";
  id: string;
  tools: ToolBlock[];
}

export type TimelineItem = RunBlock | StepGroup;

export interface StepTitle {
  kind: StepKind;
  verb: string;
  target: string;
  added: number;
  removed: number;
  /** A short outcome after the target, such as a command's exit code. */
  note: string;
  failed: boolean;
}

const effectKinds: Record<string, StepKind> = {
  view: "read",
  search: "search",
  edit: "edit",
};

/** What eta's script tool did, from the effects it reports once it is over. */
function scriptActions(block: ToolBlock): Action[] {
  const details = block.details;
  if (
    !details ||
    typeof details !== "object" ||
    !("effects" in details) ||
    !Array.isArray(details.effects)
  )
    return [];
  return details.effects.flatMap((effect: unknown): Action[] => {
    if (!effect || typeof effect !== "object") return [];
    const { name, detail } = effect as { name?: unknown; detail?: unknown };
    const kind = typeof name === "string" ? effectKinds[name] : undefined;
    // An effect the script made some other way (a shell, a fetch) is not one
    // of these words: then the step stays a script.
    return kind && typeof detail === "string"
      ? [{ kind, target: summarizeArgs(detail, 100) }]
      : [{ kind: "script", target: "" }];
  });
}

/** What a call did, one entry per thing it did. */
function actionsOf(block: ToolBlock): Action[] {
  if (block.name.startsWith("esmrun")) {
    const actions = scriptActions(block);
    return actions.length && actions.every((action) => action.kind !== "script")
      ? actions
      : [{ kind: "script", target: "" }];
  }
  const shape = shapeOf(block);
  if (shape.kind === "command")
    return [{ kind: "command", target: summarizeArgs(shape.command, 200) }];
  if (shape.kind === "patch")
    return shape.files.map((file) => ({ kind: "edit", target: file.path }));
  if (shape.kind === "write") return [{ kind: "write", target: shape.path }];
  if (shape.kind === "plan") return [{ kind: "plan", target: "" }];
  const name = (block.name.split("__").at(-1) ?? block.name)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const target = summarizeArgs(block.input, 100);
  if (/^(?:grep|glob|find|search|codesearch|websearch|ls|list)$/.test(name))
    return [{ kind: "search", target }];
  if (/^(?:read|readfile|view|cat|webfetch|fetch|notebookread)$/.test(name))
    return [{ kind: "read", target }];
  return [
    { kind: "tool", target: target ? `${block.name} · ${target}` : block.name },
  ];
}

const looksOnly = (block: RunBlock): block is ToolBlock =>
  block.type === "tool" &&
  block.status === "completed" &&
  !block.images?.length &&
  actionsOf(block).every(({ kind }) => kind === "read" || kind === "search");

/**
 * The steps with finished reads and searches in a row folded into one: looking
 * around is one thing the agent did. A call that changed something, failed or
 * is still running keeps a row of its own.
 */
export function foldSteps(blocks: readonly RunBlock[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  let run: ToolBlock[] = [];
  const flush = () => {
    if (run.length > 1)
      out.push({ type: "group", id: `group:${run[0]!.id}`, tools: run });
    else out.push(...run);
    run = [];
  };
  for (const block of blocks) {
    if (looksOnly(block)) run.push(block);
    else {
      flush();
      out.push(block);
    }
  }
  flush();
  return out;
}

const words = {
  read: ["stepReading", "stepRead"],
  search: ["stepSearching", "stepSearched"],
  edit: ["stepEditing", "stepEdited"],
  write: ["stepWriting", "stepWrote"],
  command: ["stepRunning", "stepRan"],
  plan: ["stepPlanning", "stepPlanned"],
  script: ["stepRunningScript", "stepRanScript"],
  tool: ["stepCalling", "stepCalled"],
} as const satisfies Record<StepKind, readonly [string, string]>;

/** A path's last part; an address or a query stays whole. */
function shortTarget({ kind, target }: Action): string {
  if (!["read", "edit", "write"].includes(kind) || target.includes("://"))
    return target;
  return target.split(/[\\/]/).findLast(Boolean) ?? target;
}

/** "Read 3 files · Searched 2 times": each kind once, in the order it came. */
function countActions(actions: readonly Action[]): string {
  const targets = new Map<StepKind, string[]>();
  for (const { kind, target } of actions)
    targets.set(kind, [...(targets.get(kind) ?? []), target]);
  return [...targets]
    .map(([kind, all]) => {
      if (kind === "search")
        return uiText(all.length === 1 ? "stepSearchedOnce" : "stepSearches", {
          count: all.length,
        });
      const count = new Set(all).size;
      if (kind === "edit")
        return uiText(count === 1 ? "stepEditedOne" : "stepEditedFiles", {
          count,
        });
      return uiText(count === 1 ? "stepReadOne" : "stepReadFiles", { count });
    })
    .join(" · ");
}

/** What a step says on its one line. */
export function titleOf(item: ToolBlock | StepGroup): StepTitle {
  const tools = item.type === "group" ? item.tools : [item];
  const actions = tools.flatMap(actionsOf);
  const first = actions[0]!;
  const plain = { added: 0, removed: 0, note: "", failed: false };
  if (item.type === "group")
    return {
      ...plain,
      kind: first.kind,
      verb: countActions(actions),
      target: "",
    };
  const shape = shapeOf(item);
  const code = exitCodeOf(item);
  const failed =
    item.status === "failed" || (typeof code === "number" && code !== 0);
  const outcome = {
    ...(shape.kind === "patch" ? patchCounts(shape.files) : plain),
    failed,
    note: !failed
      ? ""
      : typeof code === "number" && code !== 0
        ? uiText("stepExit", { code })
        : uiText("failed"),
  };
  // One script that did several things says how many of each.
  if (actions.length > 1 && item.name.startsWith("esmrun"))
    return {
      ...outcome,
      kind: first.kind,
      verb: countActions(actions),
      target: "",
    };
  const [running, done] = words[first.kind];
  return {
    ...outcome,
    kind: first.kind,
    verb: uiText(item.status === "running" ? running : done),
    target:
      actions.length > 1
        ? `${shortTarget(first)} +${actions.length - 1}`
        : shortTarget(first),
  };
}
