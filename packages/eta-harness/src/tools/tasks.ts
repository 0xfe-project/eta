/**
 * The step tools — create_step / list_steps / get_step / update_step /
 * delete_step (port of eta-agent's `tools/tasks.ts`).
 *
 * They are a thin surface over the kernel's task primitive: the ledger itself
 * (ids never reused, dependency edges kept even when they form a cycle, a
 * normalization guard on restore) lives in core, and persistence is the
 * journaling service's business. What this file adds is the words a model reads
 * and the details a UI shows.
 *
 * The names say "step", the kernel says `Task`: a step is one line of the plan
 * this session keeps for itself, and the board's tasks are another thing that
 * happens to share the word. The ledger's own type names are left alone because
 * they are also what the journal writes to disk (`task:*` entries); renaming
 * them would break replaying a session recorded before the change, for no gain
 * the model can see.
 *
 * Every mutation is a real mutation of the session's ledger, so a step list
 * survives a restart because it was written down — not because it was echoed
 * back from a snapshot.
 */
import type { Task, TaskService, TaskStatus } from "@eta/core";
import type { TSchema } from "typebox";
import type { HarnessTool, ToolResult } from "./tool";
import { Type } from "typebox";
import { renderCurrentSteps, STEP_UPDATE_SUCCESS } from "../prompts/tasks";
import { toolError } from "./tool";

export type { TaskStatus };

const prioritySchema = Type.Optional(
  Type.Union([
    Type.Literal("high"),
    Type.Literal("medium"),
    Type.Literal("low"),
  ]),
);

const createSchema = Type.Object({
  content: Type.String({ description: "What the step is, one line" }),
  deps: Type.Optional(
    Type.Array(Type.String(), { description: "Step ids this waits on" }),
  ),
  priority: prioritySchema,
});

const listSchema = Type.Object({});
const getSchema = Type.Object({ id: Type.String() });
const deleteSchema = Type.Object({ id: Type.String() });

const updateSchema = Type.Object({
  id: Type.String(),
  status: Type.Optional(
    Type.Union([
      Type.Literal("pending"),
      Type.Literal("in_progress"),
      Type.Literal("completed"),
      Type.Literal("cancelled"),
    ]),
  ),
  content: Type.Optional(Type.String()),
  deps: Type.Optional(Type.Array(Type.String())),
  priority: prioritySchema,
});

/** The step tools over a session's ledger. */
export function createStepTools(
  tasks: TaskService,
): HarnessTool<object | undefined, TSchema, unknown>[] {
  return [
    {
      name: "create_step",
      label: "create_step",
      description: "Add a step to your plan. deps are ids this step waits on.",
      parameters: createSchema,
      execute(args: {
        content: string;
        deps?: string[];
        priority?: Task["priority"];
      }): ToolResult<unknown> {
        const { task, warnings } = tasks.create(args.content, {
          ...(args.deps === undefined ? {} : { deps: args.deps }),
          ...(args.priority === undefined ? {} : { priority: args.priority }),
        });
        return {
          content: [
            {
              type: "text",
              text: `Created ${task.id}. ${STEP_UPDATE_SUCCESS}${warnings.length > 0 ? `\nwarnings: ${warnings.join("; ")}` : ""}`,
            },
          ],
          details: { task, warnings },
        };
      },
    },
    {
      name: "list_steps",
      label: "list_steps",
      description: "Show the current step list.",
      parameters: listSchema,
      execute(): ToolResult<unknown> {
        const rendered = renderCurrentSteps(tasks.list());
        return {
          content: [{ type: "text", text: rendered }],
          details: { tasks: tasks.list() },
        };
      },
    },
    {
      name: "get_step",
      label: "get_step",
      description: "Show one step with its dependency edges.",
      parameters: getSchema,
      execute(args: { id: string }): ToolResult<unknown> {
        const task = tasks.get(args.id);
        if (task === undefined)
          return {
            content: [{ type: "text", text: `No step ${args.id}.` }],
            details: { task: undefined },
          };
        return {
          content: [{ type: "text", text: JSON.stringify(task) }],
          details: { task },
        };
      },
    },
    {
      name: "update_step",
      label: "update_step",
      description:
        "Change a step: status (pending|in_progress|completed|cancelled), content, deps, priority.",
      parameters: updateSchema,
      execute(args: {
        id: string;
        status?: TaskStatus;
        content?: string;
        deps?: string[];
        priority?: Task["priority"];
      }): ToolResult<unknown> {
        const { id, ...patch } = args;
        const result = tasks.update(id, patch);
        if (result === undefined) {
          return {
            content: [{ type: "text", text: `No step ${id}.` }],
            details: { task: undefined },
          };
        }
        return {
          content: [
            {
              type: "text",
              text: `Updated ${id}. ${STEP_UPDATE_SUCCESS}${result.warnings.length > 0 ? `\nwarnings: ${result.warnings.join("; ")}` : ""}`,
            },
          ],
          details: { task: result.task, warnings: result.warnings },
        };
      },
    },
    {
      name: "delete_step",
      label: "delete_step",
      description:
        "Remove a step from your plan for good, e.g. one added by mistake. Steps that waited on it stop waiting on it. To give up on a step but keep it on the list, cancel it with update_step instead.",
      parameters: deleteSchema,
      execute(args: { id: string }): ToolResult<unknown> {
        // Removal, and the pruning of other steps' edges to it, is the kernel's: one place keeps
        // the ledger consistent, whichever surface asked.
        const task = tasks.get(args.id);
        if (task === undefined) return toolError(`No step ${args.id}.`);
        tasks.remove(args.id);
        return {
          content: [
            {
              type: "text",
              text: `Deleted ${args.id}. ${STEP_UPDATE_SUCCESS}`,
            },
          ],
          // The list as it now stands: a UI showing this call shows the plan without the step,
          // not the removed step as if it were still in it.
          details: { removed: task, tasks: tasks.list() },
        };
      },
    },
  ];
}
