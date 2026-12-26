import type { TaskDraftData } from "@eta/client-contracts";
import type { Block, ItemEnv } from "./types";
import { draftStatus } from "@eta/client-contracts";
import { agentName, taskList } from "../model";
import { draftKind } from "./draft";
import { byline, fields } from "./shared";

const COMPOSED =
  /^## Goal\n\n([\s\S]*?)\n\n## Decided\n\n([\s\S]*?)\n\n## Acceptance criteria\n\n([\s\S]*)$/;

function described(t: ItemEnv["t"], description: string): Block[] {
  const match = COMPOSED.exec(description);
  if (match === null) return [{ text: description }];
  const [, goal = "", decided = "", acceptance = ""] = match;
  return [
    { heading: t("headingGoal"), text: goal.trim() },
    { heading: t("headingDecided"), text: decided.trim() },
    { heading: t("headingAcceptance"), text: acceptance.trim() },
  ];
}

export const taskDraftKind = draftKind({
  id: "task-draft",
  target: "tasks",
  rowKind: "task_draft",
  decidedEvent: "task_draft_decided",
  title: (row, t) => ({
    name: t("taskDraftTitle", { title: String(row.data.title ?? "") }),
  }),
  facts: (row, env) => {
    const draft = row.data as unknown as TaskDraftData;
    const { t } = env;
    const state = env.state();
    const assignee = draft.assignee ?? row.agentId;
    const taskName = (id: string) => {
      const task = taskList(state).find((one) => one.id === id);
      return task === undefined ? id.slice(0, 8) : `#${task.number}`;
    };
    return {
      title: { name: t("taskDraftTitle", { title: draft.title }) },
      conversationId: row.conversationId,
      blocks: [
        byline(state, row.agentId, row.conversationId),
        ...described(t, draft.description.trim()),
        fields(t, [
          [
            "fieldAssignee",
            agentName(state, assignee) ?? assignee?.slice(0, 8),
          ],
          [
            "fieldDependsOn",
            draft.dependsOn?.map((edge) => taskName(edge.taskId)).join(", "),
          ],
          ["fieldParent", draft.parentId && taskName(draft.parentId)],
          ["fieldBranch", draft.branch],
          ["fieldBase", draft.base],
          ["fieldAutoFailure", draft.autoFailure],
        ]),
        {
          text: [
            t(
              draftStatus(draft) === "backlog"
                ? "fieldStartsBacklog"
                : "fieldStartsNow",
            ),
            t(
              draft.workspace === "worktree"
                ? "fieldWorkspaceWorktree"
                : "fieldWorkspaceLocal",
            ),
          ].join("\n"),
        },
        { tone: "muted", text: t("editInWeb", { url: env.webAddress() }) },
      ],
    };
  },
});
