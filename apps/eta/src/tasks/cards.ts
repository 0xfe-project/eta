import type {
  BoardTaskStatus,
  MessageView,
  TaskArtifactRef,
  TaskCardData,
  TaskDraftData,
  TaskDraftStatus,
  TaskSourceView,
  TaskWorkspaceMode,
} from "@eta/client-contracts";
/**
 * Task cards in a conversation's timeline.
 *
 * The board and a conversation meet here. An agent proposes work in a conversation, and the
 * proposal is a row of its timeline (`task_draft`) carrying a title and a description built from
 * what was agreed. Nothing is on the board yet and nothing is woken: a draft is an invitation to
 * decide. When the user confirms it, the same row becomes the task's card (`task_card`) and holds
 * the task's facts from then on, refreshed whenever the task changes. The agent that proposed it is
 * the task's executor, and the workspace it chose is where the executor will work.
 *
 * One row, three states, and that is the point: the conversation keeps its history, the card is
 * where the proposal was, and there is no second copy of the task to drift. A task has at most one
 * card per conversation (a reply handoff, confirmed draft or Captain's `dispatch_task` makes one, and a draft
 * is confirmed once). Making or linking a task in any other way puts no card in a timeline, and
 * deleting a task leaves its cards behind, marked, because what a reader still has is the card.
 */
import type { Database } from "bun:sqlite";
import type { AgentStore } from "../agents/store";
import type { ConversationStore } from "../conversations/store";
import type { Timeline } from "../conversations/timeline";
import type { MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { TaskRecord, TaskStore } from "./store";
import {
  createdTaskRefs,
  draftStatus,
  savedTools,
} from "@eta/client-contracts";
import { checkExternalAgentProject } from "../agents/bounds";
import {
  assigneeScopeFor,
  CAPTAIN_ASSIGNEE_ERROR,
  resolveAssignee,
} from "./assignee";
import { previewRequestedBranch } from "./branch";

/** What the agent says about the work it proposes. */
export interface DraftInput {
  title: string;
  goal: string;
  decided?: string | undefined;
  acceptance: string;
  /** Where in the conversation this came from, as plain text; the board works it out when absent. */
  source?: string | undefined;
  /** Where the executor works: a worktree of its own, or the project's directory. */
  workspace: TaskWorkspaceMode;
  /** Optional concrete workspace adapter id (`git-twig`, `git-worktree`, `layerfs`, `local`, …). */
  workspaceAdapter?: string | undefined;
  /**
   * Where the task lands when confirmed: `todo` (the default) starts it, `backlog` keeps it on the
   * board until the user moves it to todo.
   */
  status?: TaskDraftStatus | undefined;
  /**
   * Optional git branch, tag, or commit SHA the worktree starts at (task stacking uses
   * `dependsOn`). Absent is the project checkout's HEAD, or derived from one dependency.
   */
  base?: string | undefined;
  /**
   * Optional semantic git branch name for a `worktree` task; invalid or trunk values are dropped
   * on the draft and fall back to title/id derivation when the task is created.
   */
  branch?: string | undefined;
  /**
   * The agent the work is for, when it is not the one proposing: its name or id, which the draft
   * resolves to the registry's id (see `assignee.ts`). Absent is the proposing agent, which
   * executes it itself, as it always was.
   */
  assignee?: string | undefined;
  /** What the task will wait for, as the board found and checked it (`TaskDraftData.dependsOn`). */
  dependsOn?: { taskId: string; requireDone: boolean }[] | undefined;
  /** The task it will be a subtask of, as the board found and checked it. */
  parentId?: string | undefined;
  captainAssignmentId?: string | undefined;
  captainMessageId?: string | undefined;
}

/** What the user may have changed on the way to the board. */
export interface ConfirmFields {
  title?: string | undefined;
  description?: string | undefined;
  status?: BoardTaskStatus | undefined;
  branch?: string | undefined;
}

/** Partial edits an agent in the conversation may apply to a pending draft. */
export interface EditDraftInput {
  title?: string | undefined;
  goal?: string | undefined;
  decided?: string | undefined;
  acceptance?: string | undefined;
  description?: string | undefined;
  workspace?: TaskWorkspaceMode | undefined;
  workspaceAdapter?: string | undefined;
  status?: TaskDraftStatus | undefined;
  base?: string | undefined;
  branch?: string | undefined;
  assignee?: string | undefined;
  dependsOn?: { taskId: string; requireDone: boolean }[] | undefined;
  parentId?: string | null | undefined;
}

export interface TaskCardsDeps {
  db: Database;
  tasks: TaskStore;
  timeline: Timeline;
  conversations: ConversationStore;
  projects: ProjectStore;
  machines: MachineStore;
  /** Who an assignee is: a draft names it as the user did, the task keeps the registry's id. */
  agents: Pick<AgentStore, "get" | "list">;
  /** The newest version of each artifact published for a task, for the card to list. */
  artifactsOf: (taskId: string) => TaskArtifactRef[];
}

interface TaskCardExtra {
  turnMessageId?: string | undefined;
  captainAssignmentId?: string | undefined;
  captainRound?: number | undefined;
  captainNote?: string | undefined;
  taskNumber?: number | undefined;
}

/** What a card carries: the task's facts, plus the turn or Captain dispatch it came out of. */
export function taskCardData(
  task: TaskRecord,
  summary: string,
  artifacts: TaskArtifactRef[],
  extra: TaskCardExtra = {},
): TaskCardData {
  return {
    taskId: task.id,
    number: task.number,
    title: task.title,
    status: task.status,
    runStatus: task.runStatus,
    conversationId: task.conversationId,
    comments: task.comments,
    summary,
    artifacts,
    ...(extra.turnMessageId === undefined
      ? {}
      : { turnMessageId: extra.turnMessageId }),
    ...(extra.captainAssignmentId === undefined
      ? {}
      : { captainAssignmentId: extra.captainAssignmentId }),
    ...(extra.captainRound === undefined
      ? {}
      : { captainRound: extra.captainRound }),
    ...(extra.captainNote === undefined
      ? {}
      : { captainNote: extra.captainNote }),
    ...(extra.taskNumber === undefined ? {} : { taskNumber: extra.taskNumber }),
  };
}

function isCardOf(
  row: MessageView | undefined,
  taskId: string,
): row is MessageView {
  return (
    row !== undefined &&
    row.data.taskId === taskId &&
    row.data.deleted !== true &&
    (row.kind === "task_card" ||
      (row.kind === "message" &&
        row.author === "captain" &&
        typeof row.data.captainAssignmentId === "string"))
  );
}

function messageSource(
  row: MessageView,
  kind: "card" | "reply",
): TaskSourceView {
  return {
    kind,
    conversationId: row.conversationId,
    messageId: row.id,
    seq: row.seq,
  };
}

function preservedExtra(data: Record<string, unknown>): TaskCardExtra {
  return {
    turnMessageId:
      typeof data.turnMessageId === "string" ? data.turnMessageId : undefined,
    captainAssignmentId:
      typeof data.captainAssignmentId === "string"
        ? data.captainAssignmentId
        : undefined,
    captainRound:
      typeof data.captainRound === "number" ? data.captainRound : undefined,
    captainNote:
      typeof data.captainNote === "string" ? data.captainNote : undefined,
    taskNumber:
      typeof data.taskNumber === "number" ? data.taskNumber : undefined,
  };
}

function updateDraftDescription(
  current: string,
  edits: Pick<
    EditDraftInput,
    "goal" | "decided" | "acceptance" | "description"
  >,
): string {
  if (edits.description !== undefined) return edits.description;
  if (
    edits.goal === undefined &&
    edits.decided === undefined &&
    edits.acceptance === undefined
  )
    return current;
  const match =
    /^## Goal\n\n([\s\S]*?)\n\n## Decided\n\n([\s\S]*?)\n\n## Acceptance criteria\n\n([\s\S]*?)(?:\n\n(Source: [\s\S]*))?$/.exec(
      current,
    );
  if (match !== null) {
    const goal = edits.goal !== undefined ? edits.goal.trim() : match[1]!;
    const decided =
      edits.decided !== undefined ? edits.decided.trim() : match[2]!;
    const acceptance =
      edits.acceptance !== undefined ? edits.acceptance.trim() : match[3]!;
    const source = match[4];
    const parts = [
      `## Goal\n\n${goal}`,
      `## Decided\n\n${decided}`,
      `## Acceptance criteria\n\n${acceptance}`,
    ];
    if (source !== undefined) parts.push(source);
    return parts.join("\n\n");
  }
  const parts: string[] = [];
  if (edits.goal !== undefined) parts.push(`## Goal\n\n${edits.goal.trim()}`);
  if (edits.decided !== undefined)
    parts.push(`## Decided\n\n${edits.decided.trim()}`);
  if (edits.acceptance !== undefined)
    parts.push(`## Acceptance criteria\n\n${edits.acceptance.trim()}`);
  return current.trim() === ""
    ? parts.join("\n\n")
    : `${current.trim()}\n\n${parts.join("\n\n")}`;
}

export class TaskCards {
  readonly #deps: TaskCardsDeps;

  constructor(deps: TaskCardsDeps) {
    this.#deps = deps;
  }

  /** Commit the receipt and live card atomically with the new task. */
  handoff(replyId: string, task: TaskRecord): void {
    const { timeline, conversations } = this.#deps;
    const reply = timeline.get(replyId);
    const group = task.conversationId && conversations.get(task.conversationId);
    if (
      !group ||
      group.kind !== "group" ||
      group.archived ||
      reply?.conversationId !== group.id ||
      reply.agentId !== task.assigneeAgentId ||
      reply.status !== "working" ||
      reply.data.taskHandoff !== "pending"
    )
      throw new Error("The group reply is no longer available for handoff.");
    timeline.setData(replyId, { ...reply.data, taskHandoff: task.number });
    timeline.append({
      conversationId: group.id,
      author: "agent",
      agentId: reply.agentId,
      kind: "task_card",
      rootMessageId: reply.rootMessageId,
      data: { ...taskCardData(task, "", [], { turnMessageId: replyId }) },
    });
  }

  /** Initial workspace setup failed after create_task returned. Retire only this handoff. */
  rollbackHandoff(replyId: string, task: TaskRecord): void {
    const { timeline } = this.#deps;
    const reply = timeline.get(replyId);
    if (reply?.data.taskHandoff !== task.number) return;
    timeline.setData(replyId, { ...reply.data, taskHandoff: "failed" }, "");
    for (const card of timeline.cardsOf(task.id)) {
      if (card.data.turnMessageId === replyId)
        timeline.setData(card.id, {
          ...card.data,
          deleted: true,
          handoffRolledBack: true,
        });
    }
  }

  /**
   * Propose work in a conversation.
   *
   * The description is composed here and not by the caller, because its shape is the product's:
   * goal, what was decided, how it will be judged, and where it came from. A caller that wrote its
   * own prose would make cards nobody could compare.
   */
  draft(input: {
    conversationId: string;
    agentId: string;
    draft: DraftInput;
  }): MessageView {
    const { conversations, timeline } = this.#deps;
    const conversation = conversations.get(input.conversationId);
    if (conversation === undefined)
      throw new Error(`no such conversation: ${input.conversationId}`);
    const title = input.draft.title.trim();
    if (title === "") throw new Error("a task needs a title");
    // An assignee nobody is, or not in this group, or Captain, is refused now, while the proposer
    // can still name it again; the draft keeps the id, so the card and the task agree.
    const scope = assigneeScopeFor(input.conversationId, conversations);
    const assignee = resolveAssignee(
      input.draft.assignee,
      this.#deps.agents,
      scope,
    );
    if (
      assignee === undefined &&
      this.#deps.agents.get(input.agentId)?.systemRole === "captain"
    )
      throw new Error(CAPTAIN_ASSIGNEE_ERROR);
    const project = this.#deps.projects.get(conversation.projectId);
    const executor = this.#deps.agents.get(assignee ?? input.agentId);
    if (executor !== undefined && project !== undefined)
      checkExternalAgentProject(executor, project, this.#deps.machines);
    // The draft belongs to the turn that is writing it: that row says both where the draft came
    // from (the range of messages below) and where the page should draw it.
    const turn = this.#turnOf(input.conversationId, input.agentId);
    const source =
      input.draft.source?.trim() || this.#sourceOf(input.conversationId, turn);
    const previewBranch =
      input.draft.workspace === "worktree"
        ? previewRequestedBranch(input.draft.branch, {
            base: input.draft.base,
          })
        : undefined;
    const data: TaskDraftData = {
      title,
      description: [
        `## Goal\n\n${input.draft.goal.trim()}`,
        `## Decided\n\n${(input.draft.decided ?? "").trim()}`,
        `## Acceptance criteria\n\n${input.draft.acceptance.trim()}`,
        `Source: conversation “${conversation.name}”, ${source}.`,
      ].join("\n\n"),
      workspace: input.draft.workspace,
      ...(input.draft.workspaceAdapter === undefined
        ? {}
        : { workspaceAdapter: input.draft.workspaceAdapter }),
      status: draftStatus(input.draft),
      ...(input.draft.base === undefined ? {} : { base: input.draft.base }),
      ...(previewBranch === undefined ? {} : { branch: previewBranch }),
      ...(assignee === undefined ? {} : { assignee }),
      ...(input.draft.dependsOn === undefined
        ? {}
        : { dependsOn: input.draft.dependsOn }),
      ...(input.draft.parentId === undefined
        ? {}
        : { parentId: input.draft.parentId }),
      ...(input.draft.captainAssignmentId === undefined
        ? {}
        : { captainAssignmentId: input.draft.captainAssignmentId }),
      ...(input.draft.captainMessageId === undefined
        ? {}
        : { captainMessageId: input.draft.captainMessageId }),
      ...(turn === undefined ? {} : { turnMessageId: turn.id }),
    };
    return timeline.append({
      conversationId: input.conversationId,
      kind: "task_draft",
      author: "agent",
      agentId: input.agentId,
      data: { ...data },
    });
  }

  /**
   * Update a pending draft in-place before the user confirms or discards it.
   *
   * Only a draft that is still waiting in the same conversation may be edited; confirmed,
   * discarded, and expired drafts are refused. Editing never confirms or creates a task.
   */
  editDraft(input: {
    conversationId: string;
    messageId: string;
    edits: EditDraftInput;
  }): MessageView {
    const { conversations, timeline } = this.#deps;
    const row = timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== input.conversationId ||
      (row.kind !== "task_draft" && row.kind !== "task_card")
    )
      throw new Error("no such task draft");
    if (row.kind === "task_card")
      throw new Error("that draft was already confirmed");
    const draft = row.data as unknown as TaskDraftData;
    if (draft.discarded) {
      throw new Error(
        draft.autoHandled === "timeout"
          ? "that draft has expired"
          : "that draft was already discarded",
      );
    }

    const title =
      input.edits.title === undefined ? draft.title : input.edits.title.trim();
    if (title === "") throw new Error("a task needs a title");

    const scope = assigneeScopeFor(input.conversationId, conversations);
    const nextAssignee =
      input.edits.assignee !== undefined
        ? resolveAssignee(input.edits.assignee, this.#deps.agents, scope)
        : draft.assignee;
    if (
      nextAssignee === undefined &&
      row.agentId !== null &&
      this.#deps.agents.get(row.agentId)?.systemRole === "captain"
    )
      throw new Error(CAPTAIN_ASSIGNEE_ERROR);
    const conversation = conversations.get(input.conversationId);
    const project =
      conversation === undefined
        ? undefined
        : this.#deps.projects.get(conversation.projectId);
    const executor = this.#deps.agents.get(nextAssignee ?? row.agentId ?? "");
    if (executor !== undefined && project !== undefined)
      checkExternalAgentProject(executor, project, this.#deps.machines);

    const description = updateDraftDescription(draft.description, input.edits);
    const status = input.edits.status ?? draft.status;
    const nextWorkspace = input.edits.workspace ?? draft.workspace;
    const nextWorkspaceAdapter =
      input.edits.workspaceAdapter !== undefined
        ? input.edits.workspaceAdapter
        : input.edits.workspace !== undefined
          ? undefined
          : draft.workspaceAdapter;
    const nextBase =
      input.edits.base !== undefined
        ? input.edits.base === ""
          ? undefined
          : input.edits.base
        : draft.base;
    const nextBranch =
      nextWorkspace !== "worktree"
        ? undefined
        : input.edits.branch !== undefined
          ? input.edits.branch.trim() === ""
            ? undefined
            : previewRequestedBranch(input.edits.branch, { base: nextBase })
          : draft.branch;
    const nextDependsOn =
      input.edits.dependsOn !== undefined
        ? input.edits.dependsOn.length === 0
          ? undefined
          : input.edits.dependsOn
        : draft.dependsOn;
    const nextParentId =
      input.edits.parentId !== undefined
        ? input.edits.parentId === null
          ? undefined
          : input.edits.parentId
        : draft.parentId;

    const next: TaskDraftData = {
      ...draft,
      title,
      description,
      workspace: nextWorkspace,
      ...(status === undefined ? {} : { status }),
    };
    if (nextBase === undefined) delete next.base;
    else next.base = nextBase;
    if (nextWorkspaceAdapter === undefined) delete next.workspaceAdapter;
    else next.workspaceAdapter = nextWorkspaceAdapter;
    if (nextBranch === undefined) delete next.branch;
    else next.branch = nextBranch;
    if (nextAssignee === undefined) delete next.assignee;
    else next.assignee = nextAssignee;
    if (nextDependsOn === undefined) delete next.dependsOn;
    else next.dependsOn = nextDependsOn;
    if (nextParentId === undefined) delete next.parentId;
    else next.parentId = nextParentId;

    return timeline.setData(row.id, { ...next })!;
  }

  /**
   * Confirm a draft: the board gets a task and the draft's row becomes its card.
   *
   * Confirming twice is one task. The row says so itself: once it is a card it names its task, and
   * a second confirm of it finds that task instead of making another, which is what makes a double
   * click or a retry harmless. All of it is one write, so a draft is never half confirmed.
   */
  confirm(input: {
    conversationId: string;
    messageId: string;
    fields: ConfirmFields;
    /** Set when the host confirms a draft nobody decided on; the task's first entry says so. */
    auto?: "timeout" | undefined;
  }): {
    task: TaskRecord;
    message: MessageView;
    created: boolean;
    /** What the draft said the task waits for; the board adds the edges. */
    dependsOn: { taskId: string; requireDone: boolean }[];
    /** The parent the draft named; the board sets it. */
    parentId?: string | undefined;
  } {
    const { db, tasks, timeline } = this.#deps;
    const row = timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== input.conversationId ||
      (row.kind !== "task_draft" && row.kind !== "task_card")
    )
      throw new Error("no such task draft");
    if (row.kind === "task_card") {
      const task = tasks.get(String(row.data.taskId));
      if (task === undefined) throw new Error("that task was deleted");
      return { task, message: row, created: false, dependsOn: [] };
    }

    const draft = row.data as unknown as TaskDraftData;
    if (draft.discarded) throw new Error("that draft was discarded");
    const title = (input.fields.title ?? draft.title).trim();
    if (title === "") throw new Error("a task needs a title");
    // Resolved again: a draft written before assignees were resolved may hold a name, the agent
    // it named may have been renamed, removed, or removed from the group since.
    const scope = assigneeScopeFor(
      input.conversationId,
      this.#deps.conversations,
    );
    const assignee = resolveAssignee(draft.assignee, this.#deps.agents, scope);
    if (assignee === undefined && row.agentId !== null) {
      const drafter = this.#deps.agents.get(row.agentId);
      if (drafter?.systemRole === "captain")
        throw new Error(CAPTAIN_ASSIGNEE_ERROR);
      if (scope?.memberIds !== undefined && !scope.memberIds.has(row.agentId))
        throw new Error(
          `agent "${drafter?.name ?? row.agentId}" (${row.agentId}) is no longer a member of group "${scope.conversationName ?? ""}"`,
        );
    }
    const conversation = this.#deps.conversations.get(input.conversationId);
    const project =
      conversation === undefined
        ? undefined
        : this.#deps.projects.get(conversation.projectId);
    const executor = this.#deps.agents.get(assignee ?? row.agentId ?? "");
    if (executor !== undefined && project !== undefined)
      checkExternalAgentProject(executor, project, this.#deps.machines);
    const requestedBranch =
      input.fields.branch !== undefined
        ? input.fields.branch.trim() || undefined
        : draft.branch;
    return db.transaction(() => {
      const task = tasks.create({
        title,
        description: input.fields.description ?? draft.description,
        // What the user chose on the way, else what the draft proposed; a draft from before drafts
        // said so is `todo`, as every draft was then.
        status: input.fields.status ?? draftStatus(draft),
        // The agent that proposed it executes it, unless the draft says it is for someone else.
        createdByAgent: row.agentId ?? undefined,
        assigneeAgent: assignee,
        captainAssignmentId: draft.captainAssignmentId,
        captainMessageId: draft.captainMessageId,
        baseBranch: draft.base || undefined,
        worktreeBranch: requestedBranch,
        projectId: this.#deps.conversations.get(input.conversationId)
          ?.projectId,
        workspaceMode: draft.workspace ?? "local",
        workspaceAdapter: draft.workspaceAdapter,
        conversationId: input.conversationId,
        origin: {
          draftId: row.id,
          draftSnapshot: draft,
          ...(input.auto === undefined ? {} : { auto: input.auto }),
        },
      });
      // The card keeps the draft's place in the conversation, including the turn it belongs to.
      const message = timeline.retype(row.id, "task_card", {
        ...taskCardData(task, "", this.#deps.artifactsOf(task.id), {
          turnMessageId: draft.turnMessageId,
        }),
      })!;
      this.#told(
        row,
        `created as task #${task.number}`,
        title,
        input.auto,
        task,
      );
      return {
        task,
        message,
        created: true,
        dependsOn: draft.dependsOn ?? [],
        parentId: draft.parentId,
      };
    })();
  }

  /**
   * Discard a draft: the row stays where it is, marked, and no task is made. Only a draft that
   * still waits is discarded; a confirmed or an already discarded one is refused, so confirming
   * and discarding exclude each other.
   */
  discard(input: {
    conversationId: string;
    messageId: string;
    /** Set when the host discards a draft nobody decided on, so the card does not say the user did. */
    auto?: "timeout" | undefined;
  }): MessageView {
    const { timeline } = this.#deps;
    const row = timeline.get(input.messageId);
    if (
      row === undefined ||
      row.conversationId !== input.conversationId ||
      (row.kind !== "task_draft" && row.kind !== "task_card")
    )
      throw new Error("no such task draft");
    if (row.kind === "task_card")
      throw new Error("that draft was already confirmed");
    if ((row.data as unknown as TaskDraftData).discarded)
      throw new Error("that draft was already discarded");
    const message = timeline.setData(row.id, {
      ...row.data,
      discarded: true,
      ...(input.auto === undefined ? {} : { autoHandled: input.auto }),
    })!;
    this.#told(
      row,
      "discarded, no task was made",
      String(row.data.title ?? ""),
      input.auto,
    );
    return message;
  }

  /** All drafts still waiting for a decision, oldest first. */
  pending(): MessageView[] {
    return this.#deps.timeline.pendingDrafts();
  }

  /** The drafts still waiting that were written at or before `cutoff`. */
  pendingBefore(cutoff: number): MessageView[] {
    return this.#deps.timeline.pendingDraftsBefore(cutoff);
  }

  /** Keep why the host could not confirm a draft on the draft; it stays pending. */
  failAuto(messageId: string, error: string): MessageView | undefined {
    const row = this.#deps.timeline.get(messageId);
    if (row === undefined || row.kind !== "task_draft") return undefined;
    return this.#deps.timeline.setData(row.id, {
      ...row.data,
      autoFailure: error,
    });
  }

  /**
   * Revert a confirmed draft row back to a settled `task_draft` when initial workspace setup fails
   * and the created task is rolled back, preventing stale `task_card` rows or auto-reconfirmation.
   */
  rollbackConfirm(input: {
    draftId: string;
    draftSnapshot?: Record<string, unknown> | undefined;
    reason: string;
  }): string | undefined {
    const row = this.#deps.timeline.get(input.draftId);
    if (row === undefined) return undefined;
    const base = input.draftSnapshot ?? row.data;
    this.#deps.timeline.retype(row.id, "task_draft", {
      ...base,
      discarded: true,
      rollbackError: input.reason,
    });
    return row.conversationId;
  }

  /**
   * Mark a Captain `dispatch_task` group card rolled back only when the row is a `task_card`
   * belonging strictly to `input.taskId`, so a failed subtask can never corrupt its parent card.
   */
  rollbackDispatchCard(input: {
    messageId: string;
    taskId: string;
    failedAdapter: string;
    reason: string;
  }): string | undefined {
    const row = this.#deps.timeline.get(input.messageId);
    if (
      row === undefined ||
      row.kind !== "task_card" ||
      row.data.taskId !== input.taskId
    ) {
      return undefined;
    }
    this.#deps.timeline.setData(row.id, {
      ...row.data,
      deleted: true,
      summary: `Rolled back: ${input.failedAdapter} workspace setup failed (${input.reason}).`,
    });
    return row.conversationId;
  }

  /**
   * Tell the agent that proposed a draft what became of it. A system row, like the steward's: it
   * wakes nobody, and the drafter reads it at its next wake with the rest of what it missed, so an
   * agent that is gone or idle is not called back by it. A draft has one outcome (confirming twice
   * makes no second row, a discarded one cannot be decided again), so it is told once. A draft
   * with no agent behind it has nobody to tell. `auto` says the host decided it on a timeout.
   */
  #told(
    row: MessageView,
    outcome: string,
    title: string,
    auto?: "timeout",
    task?: TaskRecord,
  ): void {
    if (row.agentId === null) return;
    const { agents, timeline } = this.#deps;
    const name = agents.get(row.agentId)?.name ?? "an agent that is gone";
    const who =
      auto === undefined
        ? "The user decided on"
        : "Nobody decided in time on, so the host settled,";
    timeline.system(
      row.conversationId,
      `${who} the task draft “${title}” by ${name}: ${outcome}.`,
      {
        event: "task_draft_decided",
        draftId: row.id,
        agentId: row.agentId,
        outcome: task === undefined ? "discarded" : "created",
        decidedBy: auto ?? "user",
        ...(task === undefined ? {} : { taskId: task.id, number: task.number }),
      },
    );
  }

  /** Resolve the creation record without depending on the group's current task link. */
  sourceOf(task: TaskRecord): TaskSourceView | null {
    const { tasks, timeline, conversations } = this.#deps;
    const origin = tasks.createdOrigin(task.id);
    const conversationId = task.originConversationId;
    if (typeof origin?.draftId === "string") {
      const card = timeline.get(origin.draftId);
      if (isCardOf(card, task.id)) return messageSource(card, "card");
    }
    if (typeof origin?.sourceMessageId === "string") {
      const reply = timeline.get(origin.sourceMessageId);
      if (reply && reply.conversationId === conversationId)
        return messageSource(reply, "reply");
    }
    if (task.captainMessageId !== null) {
      const card = timeline.get(task.captainMessageId);
      if (isCardOf(card, task.id)) return messageSource(card, "card");
    }
    const cards = timeline
      .cardsOf(task.id)
      .filter((row) => isCardOf(row, task.id));
    const card =
      conversationId === null && cards.length === 1
        ? cards[0]
        : cards.find((row) => row.conversationId === conversationId);
    if (card) return messageSource(card, "card");
    if (
      conversationId === null ||
      conversations.get(conversationId) === undefined
    )
      return null;

    const agentId = task.createdBy.agentId;
    if (agentId !== null) {
      const replies = timeline.repliesAt(
        conversationId,
        agentId,
        task.createdAt,
      );
      const matches = replies.filter((reply) =>
        createdTaskRefs(savedTools(reply.data)).some((ref) =>
          ref.id === undefined
            ? ref.number === task.number
            : ref.id === task.id,
        ),
      );
      if (matches.length === 1) return messageSource(matches[0]!, "reply");
    }
    return { kind: "conversation", conversationId };
  }

  /**
   * Make every card of a task say what the task says now, and return the conversations whose
   * timeline moved. Called by whatever changed the task, in the same write: a card that is stale
   * is a card that lies, and the call that changed the task is the one place that knows. A card
   * that already says it is left alone, so a change that changed nothing moves nothing.
   */
  sync(taskId: string): string[] {
    const { tasks, timeline } = this.#deps;
    const cards = timeline.cardsOf(taskId);
    if (cards.length === 0) return [];
    const task = tasks.get(taskId);
    const touched = new Set<string>();
    for (const card of cards) {
      const fresh =
        task === undefined
          ? undefined
          : taskCardData(
              task,
              tasks.lastComment(taskId),
              this.#deps.artifactsOf(taskId),
              preservedExtra(card.data),
            );
      // A deleted task: the card stays as the record of what was proposed, and says so rather
      // than pointing at nothing.
      const next =
        fresh === undefined ? { ...card.data, deleted: true } : { ...fresh };
      if (JSON.stringify(next) === JSON.stringify(card.data)) continue;
      timeline.setData(card.id, next);
      touched.add(card.conversationId);
    }
    return [...touched];
  }

  /** The reply this agent is writing right now, when it is writing one. */
  #turnOf(conversationId: string, agentId: string): MessageView | undefined {
    return this.#deps.timeline
      .active(conversationId)
      .find((row) => row.agentId === agentId);
  }

  /** The range of the conversation a draft by this agent covers, when it did not say. */
  #sourceOf(conversationId: string, turn: MessageView | undefined): string {
    const { conversations, timeline } = this.#deps;
    const last = conversations.get(conversationId)?.lastSeq ?? 0;
    // The row that woke the agent is where the discussion it is summing up begins.
    const trigger =
      turn?.replyToId == null ? undefined : timeline.get(turn.replyToId);
    const first = trigger?.seq ?? last;
    return first >= last ? `message ${last}` : `messages ${first}–${last}`;
  }
}
