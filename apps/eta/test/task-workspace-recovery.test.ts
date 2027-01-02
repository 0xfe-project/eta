import type { SshTransport } from "@eta/ssh";
import type { Request } from "./support/models";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TaskBoard } from "../src/tasks/board";
import { TaskRunner } from "../src/tasks/runner";
import {
  taskSessionTools,
  WORKSPACE_PARAMETER_DESCRIPTION,
} from "../src/tasks/tools";
import {
  createDefaultWorkspaceRegistry,
  GIT_WORKTREE_PROMPT,
  WorkspaceSelectionError,
} from "../src/tasks/workspaces";
import { until } from "./support/client";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const baseTransport = new LocalTransport();
const isWin = process.platform === "win32";
const timeout = isWin ? 60_000 : undefined;

const sh = async (cmd: string, transport: SshTransport = baseTransport) => {
  const res = await transport.run(cmd, { timeoutMs: 30_000 });
  if (res.code !== 0) throw new Error(res.stderr || `exit ${res.code}`);
  return res.stdout;
};

async function initGitRepo(repoDir: string): Promise<void> {
  await mkdir(repoDir, { recursive: true });
  await sh(
    [
      `cd ${shellQuote(repoDir)}`,
      `git init -b main`,
      `git config user.email test@example.com`,
      `git config user.name Test`,
      `echo hello > README.md`,
      `git add README.md`,
      `git commit -m init`,
    ].join(" && "),
  );
}

/**
 * Executable `git-twig` shim that is discoverable via `command -v git-twig` but fails on
 * `git twig new` (optionally writing a non-empty partial file into the target path first).
 */
async function writeFailingGitTwigShim(
  binDir: string,
  options: { dirtyPartial?: boolean; errorText?: string } = {},
): Promise<void> {
  await mkdir(binDir, { recursive: true });
  const err = options.errorText ?? "reflink unsupported on target filesystem";
  const dirtyBlock = options.dirtyPartial
    ? `    wt=""
    prev=""
    for arg in "$@"; do
      if [[ "$prev" == "-b" ]]; then prev="SKIP_BRANCH"; continue; fi
      if [[ "$arg" == -* ]]; then prev="$arg"; continue; fi
      if [[ "$prev" == "SKIP_BRANCH" ]]; then wt="$arg"; break; fi
      prev="$arg"
    done
    if [[ -n "$wt" ]]; then
      mkdir -p "$wt"
      echo "partial-unowned" > "$wt/partial.txt"
    fi`
    : "";
  const script = `#!/usr/bin/env bash
set -euo pipefail
cmd="\${1:-}"
shift || true
case "$cmd" in
  new)
${dirtyBlock}
    echo ${shellQuote(err)} >&2
    exit 128
    ;;
  remove)
    exec git worktree remove "$@"
    ;;
  --version)
    echo "git-twig 0.6.0-failing-shim"
    ;;
  *)
    exec git worktree "$cmd" "$@"
    ;;
esac
`;
  const path = join(binDir, "git-twig");
  await writeFile(path, script, "utf8");
  await chmod(path, 0o755);
}

let dir: string;
let savedPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-ws-recovery-"));
  savedPath = process.env.PATH ?? "";
});

afterEach(async () => {
  process.env.PATH = savedPath;
  await rm(dir, { recursive: true, force: true });
});

describe("workspace failure rollback (primary path)", () => {
  it(
    "retires the handoff receipt and card when initial workspace preparation rolls back",
    async () => {
      const repoDir = join(dir, "repo-handoff");
      const binDir = join(dir, "bin-handoff");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const first = gate();
      let replyId = "";
      const { models, requests } = scriptedModels(async (req) => {
        if (req.index === 0) {
          await first.opened;
          return say("checking");
        }
        if (req.last.includes("Move to task"))
          return call("create_task", {
            title: "Finish checking",
            description: "Check README.md",
            handoffReplyId: replyId,
            workspace: "git-twig",
          });
        return say("workspace unavailable");
      });
      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "RecoveryRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);
      replyId = (await w.send(group.id, "check README")).replies[0]!.id;
      await until(() => requests.length === 1);
      await w.client.call("conversations", "moveToTask", {
        conversationId: group.id,
        replyId,
      });
      first.open();
      await until(
        () => w.row(group.id, replyId)?.data.taskHandoff === "failed",
        20_000,
      );
      expect(w.host.product.board.list()).toHaveLength(0);
      expect(await w.settled(group.id, replyId)).toMatchObject({
        status: "done",
        text: "",
        data: { taskHandoff: "failed" },
      });
      expect(
        w.rows(group.id).filter((r) => r.kind === "task_card"),
      ).toMatchObject([
        {
          data: {
            deleted: true,
            handoffRolledBack: true,
            turnMessageId: replyId,
          },
        },
      ]);
    },
    timeout,
  );

  it(
    "rolls back create_task when git-twig prepare fails, wakes initiator once without update_task, then recreates via workspace_info + git-worktree",
    async () => {
      const repoDir = join(dir, "repo-create");
      const binDir = join(dir, "bin-create");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      let phase = 0;
      const wsInfoCalls: Request[] = [];
      const taskPrompts: string[] = [];
      const initiatorNotices: string[] = [];

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          taskPrompts.push(req.system);
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "recovered cleanly" });
        }
        // Group initiator conversation turns.
        if (phase === 0) {
          phase = 1;
          return call("create_task", {
            title: "Twig fails first",
            description: "Test rollback recovery",
          });
        }
        if (phase === 1 && req.lastRole === "toolResult") {
          phase = 2;
          return say("created task");
        }
        if (phase === 2 && req.last.includes("rolled back")) {
          initiatorNotices.push(req.last);
          phase = 3;
          wsInfoCalls.push(req);
          return call("workspace_info", {});
        }
        if (phase === 3 && req.lastRole === "toolResult") {
          phase = 4;
          return call("create_task", {
            title: "Twig fails first",
            description: "Retry with explicit git-worktree",
            workspace: "git-worktree",
          });
        }
        return say("done");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "RecoveryRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      const sent = await w.send(group.id, "please create the task");
      await w.settled(group.id, sent.replies[0]!.id);

      // Wait until Ada receives rollback notice, calls workspace_info, recreates with git-worktree, and finishes.
      await until(() => {
        const tasks = w.host.product.board.list();
        return tasks.length === 1 && tasks[0]!.status === "in_review";
      }, 20_000);

      expect(wsInfoCalls).toHaveLength(1);
      expect(initiatorNotices).toHaveLength(1);
      expect(initiatorNotices[0]).toContain("git-twig");
      expect(initiatorNotices[0]).toContain("rolled back");
      expect(initiatorNotices[0]).toContain("Do NOT call update_task");
      expect(initiatorNotices[0]).toContain("workspace_info");

      const tasks = w.host.product.board.list();
      expect(tasks).toHaveLength(1);
      const detail = w.host.product.board.detail(tasks[0]!.id)!;
      expect(detail.workspace.mode).toBe("worktree");
      expect(detail.workspace.adapter).toBe("git-worktree");
      expect(taskPrompts[0]).toContain(GIT_WORKTREE_PROMPT);
    },
    timeout,
  );

  it(
    "rolls back confirmed draft_task into discarded task_draft with rollbackError (no auto-reconfirm), wakes drafter once to re-draft",
    async () => {
      const repoDir = join(dir, "repo-draft");
      const binDir = join(dir, "bin-draft");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      let phase = 0;
      const notices: string[] = [];
      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "draft recovered" });
        }
        if (phase === 0) {
          phase = 1;
          return call("draft_task", {
            title: "Draft twig task",
            goal: "Test draft rollback",
            acceptance: "Re-drafted with git-worktree",
          });
        }
        if (phase === 1 && req.lastRole === "toolResult") {
          phase = 2;
          return say("drafted");
        }
        if (phase === 2 && req.last.includes("rolled back")) {
          notices.push(req.last);
          phase = 3;
          return call("workspace_info", {});
        }
        if (phase === 3 && req.lastRole === "toolResult") {
          phase = 4;
          return call("draft_task", {
            title: "Draft twig task",
            goal: "Retry draft on git-worktree",
            acceptance: "Completes cleanly",
            workspace: "git-worktree",
          });
        }
        return say("re-drafted");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "DraftRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      const sent = await w.send(group.id, "draft the task");
      await w.settled(group.id, sent.replies[0]!.id);

      const firstDraft = w.host.product.board.pendingDrafts()[0]!;
      expect(firstDraft).toBeDefined();

      // Confirm first draft -> prepare fails asynchronously -> task rolled back and draft reverted.
      await w.client.call("tasks", "confirmDraft", {
        conversationId: group.id,
        messageId: firstDraft.id,
      });

      await until(() => notices.length === 1, 15_000);
      expect(notices[0]).toContain("draft card was reverted as discarded");
      expect(notices[0]).toContain("Do NOT call update_task");
      expect(notices[0]).toContain("draft_task");

      // Zero orphaned tasks or runs exist.
      expect(w.host.product.board.list()).toHaveLength(0);
      expect(
        w.host.db.query("SELECT COUNT(*) AS n FROM task_run").get(),
      ).toEqual({ n: 0 });

      // First draft row is discarded with rollbackError and excluded from pendingDrafts/settleExpiredDrafts.
      const reverted = w
        .rows(group.id)
        .find((row) => row.id === firstDraft.id)!;
      expect(reverted.kind).toBe("task_draft");
      expect(reverted.data.discarded).toBe(true);
      expect(String(reverted.data.rollbackError ?? "")).toContain("git-twig");

      // Wait for re-drafted proposal with explicit git-worktree.
      await until(
        () => w.host.product.board.pendingDrafts().length === 1,
        15_000,
      );
      const secondDraft = w.host.product.board.pendingDrafts()[0]!;
      expect(secondDraft.id).not.toBe(firstDraft.id);
      expect(secondDraft.data.workspaceAdapter).toBe("git-worktree");

      // Confirming the second draft succeeds.
      await w.client.call("tasks", "confirmDraft", {
        conversationId: group.id,
        messageId: secondDraft.id,
      });
      await until(() => {
        const list = w.host.product.board.list();
        return list.length === 1 && list[0]!.status === "in_review";
      }, 15_000);
    },
    timeout,
  );

  it(
    "rolls back Captain dispatch_task, cancels assignment, marks group card deleted, wakes Captain via workspace_rollback, then re-dispatches with git-worktree",
    async () => {
      const repoDir = join(dir, "repo-cap-rb");
      const binDir = join(dir, "bin-cap-rb");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      let capPhase = 0;
      let groupConvId = "";
      const capNotices: string[] = [];
      let adaGroupWakes = 0;

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "captain re-dispatched" });
        }
        if (
          req.agent === "Captain" ||
          req.system.includes("You are Captain") ||
          req.tools.includes("dispatch_task")
        ) {
          if (capPhase === 0) {
            capPhase = 1;
            return call("dispatch_task", {
              conversationId: groupConvId,
              title: "Captain twig rollback",
              description: "Test captain primary rollback",
            });
          }
          if (capPhase === 1 && req.lastRole === "toolResult") {
            capPhase = 2;
            return say("dispatched");
          }
          if (req.last.includes("workspace_rollback")) {
            capNotices.push(req.last);
            capPhase = 3;
            return call("workspace_info", { project: repoDir });
          }
          if (capPhase === 3 && req.lastRole === "toolResult") {
            capPhase = 4;
            return call("dispatch_task", {
              conversationId: groupConvId,
              title: "Captain twig rollback",
              description: "Retry with explicit git-worktree",
              workspace: "git-worktree",
            });
          }
          return say("captain ok");
        }
        if (req.agent === "Ada") adaGroupWakes += 1;
        return say("ada ok");
      });

      const w = await world({ models, captain: true });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "CapRbRepo" });
      const group = await w.group(project.id, [ada.id]);
      groupConvId = group.id;
      const capConv = (await w.host.product.captain.conversation())
        .conversationId;
      await w.watch(capConv);

      const sent = await w.send(capConv, "dispatch it");
      await w.settled(capConv, sent.replies[0]!.id);

      await until(() => {
        const list = w.host.product.board.list();
        return list.length === 1 && list[0]!.status === "in_review";
      }, 20_000);

      expect(capNotices).toHaveLength(1);
      expect(capNotices[0]).toContain("workspace_rollback");
      expect(capNotices[0]).toContain("Do NOT call update_task_fields");
      expect(adaGroupWakes).toBe(0);

      // First assignment was refreshed to cancelled with taskCount 0; second succeeded.
      const assignments = w.host.product.captain.store.assignments(10);
      expect(
        assignments.some(
          (a) => a.status === "cancelled" && a.targets[0]?.taskCount === 0,
        ),
      ).toBe(true);
    },
    timeout,
  );
});

describe("compensating recovery via update_task / update_task_fields", () => {
  it(
    "retains task #N when rollbackTask throws, wakes initiator once, and recovers in place via workspace_info + update_task preserving task metadata",
    async () => {
      const repoDir = join(dir, "repo-comp-db");
      const binDir = join(dir, "bin-comp-db");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const rollbackSpy = () => {
        throw new Error("simulated sqlite rollback failure");
      };
      const origRollback = TaskBoard.prototype.rollbackInitialCreation;
      TaskBoard.prototype.rollbackInitialCreation = rollbackSpy as never;
      try {
        let phase = 0;
        let failedNumber = 0;
        let depTaskId = "";
        const notices: string[] = [];
        const taskPrompts: string[] = [];

        const { models } = scriptedModels((req) => {
          if (req.system.includes("In this task you are")) {
            taskPrompts.push(req.system);
            return req.lastRole === "toolResult"
              ? say("finished")
              : call("finish_task", { summary: "recovered in place" });
          }
          if (phase === 0) {
            phase = 1;
            return call("create_task", {
              title: "Retained task",
              description: "Must recover on same task number",
              base: "main",
              branch: "feat/keep-me",
              dependsOn: [{ task: depTaskId }],
            });
          }
          if (phase === 1 && req.lastRole === "toolResult") {
            phase = 2;
            return say("created");
          }
          if (req.last.includes("Automatic rollback did not complete")) {
            notices.push(req.last);
            phase = 3;
            return call("workspace_info", {});
          }
          if (phase === 3 && req.lastRole === "toolResult") {
            phase = 4;
            return call("update_task", {
              task: `#${failedNumber}`,
              workspace: "git-worktree",
              start: true,
            });
          }
          return say("recovered");
        });

        const w = await world({ models });
        const ada = await w.agent("Ada");
        const project = await w.project({ path: repoDir, name: "CompDbRepo" });
        const group = await w.group(project.id, [ada.id]);
        await w.watch(group.id);

        // Seed a completed dependency task so we verify dependencies survive recovery.
        const dep = w.host.product.board.create(
          {
            title: "Completed dep",
            conversationId: group.id,
            workspace: "local",
            status: "done",
          },
          { kind: "agent", agentId: ada.id },
        );
        depTaskId = dep.id;

        const sent = await w.send(group.id, "create dependent task");
        await w.settled(group.id, sent.replies[0]!.id);

        await until(() => {
          const retained = w.host.product.board
            .list()
            .find((t) => t.title === "Retained task");
          if (retained !== undefined) failedNumber = retained.number;
          return retained?.status === "blocked" && notices.length === 1;
        }, 15_000);

        const before = w.host.product.board
          .list()
          .find((t) => t.title === "Retained task")!;
        const beforeDetail = w.host.product.board.detail(before.id)!;
        expect(beforeDetail.status).toBe("blocked");
        expect(beforeDetail.workspace.adapter).toBe("git-twig");
        expect(beforeDetail.workspace.branch).toBe("feat/keep-me");
        expect(beforeDetail.dependsOn).toHaveLength(1);
        expect(notices).toHaveLength(1);
        expect(notices[0]).toContain(`#${before.number}`);
        expect(notices[0]).toContain("simulated sqlite rollback failure");
        expect(notices[0]).toContain("update_task");

        await until(() => {
          const cur = w.host.product.board.detail(before.id)!;
          return cur.status === "in_review" && cur.runStatus === "completed";
        }, 15_000);

        const afterDetail = w.host.product.board.detail(before.id)!;
        expect(afterDetail.number).toBe(before.number);
        expect(afterDetail.workspace.mode).toBe("worktree");
        expect(afterDetail.workspace.adapter).toBe("git-worktree");
        expect(afterDetail.workspace.branch).toBe("feat/keep-me");
        expect(afterDetail.dependsOn).toHaveLength(1);
        expect(afterDetail.runs.length).toBeGreaterThanOrEqual(2);
        expect(taskPrompts[0]).toContain(GIT_WORKTREE_PROMPT);
      } finally {
        TaskBoard.prototype.rollbackInitialCreation = origRollback;
      }
    },
    timeout,
  );

  it(
    "preserves non-empty partial directory during rollback refusal and refuses update_task until cleared",
    async () => {
      const repoDir = join(dir, "repo-partial");
      const binDir = join(dir, "bin-partial");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir, { dirtyPartial: true });
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "cleared and recovered" });
        }
        return say("ok");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "PartialRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      const created = w.host.product.board.create(
        {
          title: "Partial dir task",
          conversationId: group.id,
          workspace: "worktree",
          workspaceAdapter: "git-twig",
        },
        { kind: "agent", agentId: ada.id },
      );

      await until(() => {
        const d = w.host.product.board.detail(created.id);
        return d?.status === "blocked";
      }, 15_000);

      const partialDir = join(
        w.host.dataDir,
        "worktrees",
        project.id,
        `task-${created.number}`,
      );
      expect(existsSync(join(partialDir, "partial.txt"))).toBe(true);

      // Refuses compensating switch while the partial non-empty directory remains on disk.
      await expect(
        w.client.call("tasks", "update", {
          taskId: created.id,
          workspace: "git-worktree",
          start: true,
        }),
      ).rejects.toThrow(/already exists or was partially created/);
      expect(w.host.product.board.detail(created.id)!.workspace.adapter).toBe(
        "git-twig",
      );

      // After removing the leftover directory, compensating retry succeeds on the same task.
      await rm(partialDir, { recursive: true, force: true });
      await w.client.call("tasks", "update", {
        taskId: created.id,
        workspace: "git-worktree",
        start: true,
      });
      await until(() => {
        const d = w.host.product.board.detail(created.id);
        return d?.status === "in_review" && d.runStatus === "completed";
      }, 15_000);
      expect(w.host.product.board.detail(created.id)!.workspace.adapter).toBe(
        "git-worktree",
      );
    },
    timeout,
  );

  it(
    "recovers Captain dispatch_task in place via update_task_fields with a single wake (no duplicate from Supervisor)",
    async () => {
      const repoDir = join(dir, "repo-cap-comp");
      const binDir = join(dir, "bin-cap-comp");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const origRollback = TaskBoard.prototype.rollbackInitialCreation;
      TaskBoard.prototype.rollbackInitialCreation = (() => {
        throw new Error("simulated captain rollback failure");
      }) as never;
      try {
        let capPhase = 0;
        let groupConvId = "";
        let failedNumber = 0;
        const blockedReviews: string[] = [];

        const { models } = scriptedModels((req) => {
          if (req.system.includes("In this task you are")) {
            return req.lastRole === "toolResult"
              ? say("finished")
              : call("finish_task", { summary: "captain recovered in place" });
          }
          if (
            req.agent === "Captain" ||
            req.system.includes("You are Captain") ||
            req.tools.includes("dispatch_task")
          ) {
            if (capPhase === 0) {
              capPhase = 1;
              return call("dispatch_task", {
                conversationId: groupConvId,
                title: "Captain retained task",
                description: "Test captain compensating recovery",
              });
            }
            if (capPhase === 1 && req.lastRole === "toolResult") {
              capPhase = 2;
              return say("dispatched");
            }
            if (req.last.includes("workspacePrepareFailed")) {
              blockedReviews.push(req.last);
              capPhase = 3;
              return call("workspace_info", { project: repoDir });
            }
            if (capPhase === 3 && req.lastRole === "toolResult") {
              capPhase = 4;
              return call("update_task_fields", {
                taskId: `#${failedNumber}`,
                workspace: "git-worktree",
                start: true,
              });
            }
            return say("captain ok");
          }
          return say("ok");
        });

        const w = await world({ models, captain: true });
        const ada = await w.agent("Ada");
        const project = await w.project({ path: repoDir, name: "CapCompRepo" });
        const group = await w.group(project.id, [ada.id]);
        groupConvId = group.id;
        const capConv = (await w.host.product.captain.conversation())
          .conversationId;
        await w.watch(capConv);

        const sent = await w.send(capConv, "dispatch retained task");
        await w.settled(capConv, sent.replies[0]!.id);

        await until(() => {
          const retained = w.host.product.board
            .list()
            .find((t) => t.title === "Captain retained task");
          if (retained !== undefined) failedNumber = retained.number;
          return retained !== undefined && blockedReviews.length === 1;
        }, 15_000);

        const task = w.host.product.board
          .list()
          .find((t) => t.title === "Captain retained task")!;
        await until(() => {
          const cur = w.host.product.board.detail(task.id)!;
          return cur.status === "in_review" && cur.runStatus === "completed";
        }, 20_000);

        expect(blockedReviews).toHaveLength(1);
        const capReviews = w.host.db
          .query<{ kind: string }, [string]>(
            "SELECT kind FROM captain_review WHERE task_id = ? AND kind = 'task_blocked'",
          )
          .all(task.id);
        expect(capReviews).toHaveLength(1);
        expect(w.host.product.board.detail(task.id)!.workspace.adapter).toBe(
          "git-worktree",
        );
      } finally {
        TaskBoard.prototype.rollbackInitialCreation = origRollback;
      }
    },
    timeout,
  );
});

describe("guardrails, retry snapshot restoration, and normal path", () => {
  it("refuses update_task workspace switch on established worktree, executed local task, active/queued run, or invalid adapter, and keeps unrelated errors clean", async () => {
    const repoDir = join(dir, "repo-guards");
    await initGitRepo(repoDir);
    const { models } = scriptedModels((req) => {
      if (req.system.includes("In this task you are")) {
        return req.lastRole === "toolResult"
          ? say("finished")
          : call("finish_task", { summary: "ok" });
      }
      return say("ok");
    });

    const w = await world({ models });
    const ada = await w.agent("Ada");
    const project = await w.project({ path: repoDir, name: "GuardRepo" });
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);

    // 1. Established worktree task.
    const wtTask = w.host.product.board.create(
      {
        title: "Established wt",
        conversationId: group.id,
        workspace: "worktree",
        workspaceAdapter: "git-worktree",
      },
      { kind: "agent", agentId: ada.id },
    );
    await until(() => {
      const d = w.host.product.board.detail(wtTask.id);
      return d?.status === "in_review" && d.runStatus === "completed";
    }, 15_000);
    await expect(
      w.client.call("tasks", "update", {
        taskId: wtTask.id,
        workspace: "local",
      }),
    ).rejects.toThrow(/already established/);

    // 2. Executed local task (`worktreePath === null`, `sessionId !== null`).
    const localTask = w.host.product.board.create(
      {
        title: "Executed local",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    await until(() => {
      const d = w.host.product.board.detail(localTask.id);
      return d?.status === "in_review" && d.runStatus === "completed";
    }, 15_000);
    expect(
      w.host.product.board.detail(localTask.id)!.workspace.path,
    ).toBeNull();
    await expect(
      w.client.call("tasks", "update", {
        taskId: localTask.id,
        workspace: "git-worktree",
      }),
    ).rejects.toThrow(/already started a session or run/);

    // 3. Queued/backlog-to-blocked task with invalid adapter leaves original state unchanged.
    const unstarted = w.host.product.board.create(
      {
        title: "Unstarted",
        conversationId: group.id,
        workspace: "worktree",
        workspaceAdapter: "git-worktree",
        status: "backlog",
      },
      { kind: "agent", agentId: ada.id },
    );
    await expect(
      w.client.call("tasks", "update", {
        taskId: unstarted.id,
        workspace: "bogus-adapter",
        title: "Should not apply",
      }),
    ).rejects.toThrow(/unknown workspace adapter "bogus-adapter"/);
    const unchanged = w.host.product.board.detail(unstarted.id)!;
    expect(unchanged.title).toBe("Unstarted");
    expect(unchanged.workspace.adapter).toBe("git-worktree");

    // 4. Queued/active run refused.
    const dep = w.host.product.board.create(
      {
        title: "Blocker dep",
        conversationId: group.id,
        workspace: "local",
        status: "backlog",
      },
      { kind: "agent", agentId: ada.id },
    );
    const queuedTask = w.host.product.board.create(
      {
        title: "Waiting task",
        conversationId: group.id,
        workspace: "worktree",
        workspaceAdapter: "git-worktree",
        dependsOn: [{ task: dep.id }],
      },
      { kind: "agent", agentId: ada.id },
    );
    await expect(
      w.client.call("tasks", "update", {
        taskId: queuedTask.id,
        workspace: "local",
      }),
    ).rejects.toThrow(/while a run is active or queued/);

    // 5. Synchronous WorkspaceSelectionError includes workspace_info hint; unrelated errors do NOT.
    const registry = createDefaultWorkspaceRegistry();
    await expect(
      registry.resolveSelection(baseTransport, repoDir, "no-such-adapter", {
        phase: "create",
      }),
    ).rejects.toThrow(WorkspaceSelectionError);

    const tools = taskSessionTools({
      board: w.host.product.board,
      agents: {} as never,
      runner: { runOf: () => undefined } as never,
      groupInfo: () => "",
      workspaceFor: async () => "local",
    })({
      meta: {
        sessionId: "s-err",
        agentId: ada.id,
        conversationId: group.id,
      } as never,
      session: {} as never,
    });
    const createTool = tools.find((t) => t.name === "create_task")!;
    const badTitleRes = await createTool.execute(
      { title: "   " } as never,
      {
        call: {
          toolCallId: "e1",
          turn: 0,
          signal: new AbortController().signal,
        },
        context: undefined,
        update: () => {},
      } as never,
    );
    const badTitleText =
      (
        badTitleRes as {
          content: readonly { type: string; text?: string }[];
        }
      ).content[0]?.text ?? "";
    expect(badTitleText).toContain("title");
    expect(badTitleText).not.toContain("workspace_info");

    // Static parameter description covers both default-no-probe and error recovery.
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain(
      "do not need `workspace_info` first",
    );
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain("workspace_info");
  });

  it(
    "restores previous workspace config and never deletes a pre-existing task when compensating retry fails in prepare",
    async () => {
      const repoDir = join(dir, "repo-retry-restore");
      const binDir = join(dir, "bin-retry-restore");
      await initGitRepo(repoDir);
      await writeFailingGitTwigShim(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "ok" });
        }
        return say("ok");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "RestoreRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      const task = w.host.product.board.create(
        {
          title: "Restore me",
          conversationId: group.id,
          workspace: "worktree",
          workspaceAdapter: "git-worktree",
          status: "backlog",
        },
        { kind: "agent", agentId: ada.id },
      );
      expect(w.host.product.board.detail(task.id)!.workspace.adapter).toBe(
        "git-worktree",
      );

      // Switch to failing git-twig and start (explicitly moving out of backlog to todo) -> prepare fails -> task preserved and adapter restored to git-worktree.
      await w.client.call("tasks", "update", {
        taskId: task.id,
        status: "todo",
        workspace: "git-twig",
        start: true,
      });
      await until(() => {
        const d = w.host.product.board.detail(task.id);
        return d?.status === "blocked" && d.runStatus === "failed";
      }, 15_000);

      const after = w.host.product.board.detail(task.id)!;
      expect(after.number).toBe(task.number);
      expect(after.workspace.mode).toBe("worktree");
      expect(after.workspace.adapter).toBe("git-worktree");

      // Starting again from blocked uses the restored git-worktree config and completes.
      await w.client.call("tasks", "update", {
        taskId: task.id,
        start: true,
      });
      await until(() => {
        const d = w.host.product.board.detail(task.id);
        return d?.status === "in_review" && d.runStatus === "completed";
      }, 15_000);
    },
    timeout,
  );

  it("normal default auto/worktree path creates and completes with zero workspace_info tool calls", async () => {
    const repoDir = join(dir, "repo-happy");
    await initGitRepo(repoDir);
    let wsInfoCalled = false;
    let created = false;
    const { models } = scriptedModels((req) => {
      if (req.system.includes("In this task you are")) {
        return req.lastRole === "toolResult"
          ? say("finished")
          : call("finish_task", { summary: "happy path ok" });
      }
      if (!created) {
        created = true;
        return call("create_task", {
          title: "Normal task",
          description: "Zero extra workspace_info calls",
        });
      }
      if (req.transcript.some((line) => line.includes("workspace_info"))) {
        wsInfoCalled = true;
      }
      return say("created");
    });

    const w = await world({ models });
    const ada = await w.agent("Ada");
    const project = await w.project({ path: repoDir, name: "HappyRepo" });
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);

    const sent = await w.send(group.id, "do normal task");
    await w.settled(group.id, sent.replies[0]!.id);
    await until(() => {
      const list = w.host.product.board.list();
      return list.length === 1 && list[0]!.status === "in_review";
    }, 15_000);

    expect(wsInfoCalled).toBe(false);
    // TaskRunner still exposed internal rollback hook cleanly.
    expect(typeof TaskRunner.prototype.pump).toBe("function");
  });
});
