import type { WorkspaceAdapter } from "./types";
import { gitChanges } from "./git-changes";
import {
  checkGitSwitchResidue,
  cleanupFailedGitPrepare,
  gitUndelivered,
  prepareGitWorktree,
  probeGitEnvironment,
  removeGitWorktree,
} from "./git-common";

export const GIT_WORKTREE_PROMPT = [
  "Workspace adapter: `git-worktree`.",
  "This directory is an isolated linked Git worktree on its own task branch. Use ordinary Git commands inside it, commit your work on the assigned branch, and do not modify the user's primary checkout or other worktrees.",
].join(" ");

export const gitWorktreeAdapter: WorkspaceAdapter = {
  id: "git-worktree",
  kind: "isolated",
  summary: "Isolated Git worktree on a dedicated task branch",
  prompt: GIT_WORKTREE_PROMPT,

  async detect(transport, projectPath, context) {
    const probe = await probeGitEnvironment(transport, projectPath, context);
    if (probe.state === "none") {
      return { available: false, reason: "not a git repository" };
    }
    if (probe.state === "empty") {
      return {
        available: false,
        emptyGitRepo: true,
        reason: "git repository has no commits yet",
      };
    }
    return {
      available: true,
      defaultBranch: probe.defaultBranch,
    };
  },

  async prepare(transport, input) {
    return await prepareGitWorktree(transport, input, { useTwig: false });
  },

  changes: gitChanges,

  async undelivered(transport, input) {
    return await gitUndelivered(transport, input.path);
  },

  async remove(transport, input) {
    return await removeGitWorktree(transport, input, { useTwig: false });
  },

  async cleanupFailedPrepare(transport, input) {
    return await cleanupFailedGitPrepare(transport, {
      projectPath: input.projectPath,
      projectId: input.projectId,
      number: input.number,
      root: input.root,
      useTwig: false,
      effects: input.effects,
    });
  },

  async checkSwitchResidue(transport, input) {
    return await checkGitSwitchResidue(transport, {
      projectPath: input.projectPath,
      projectId: input.projectId,
      number: input.number,
      root: input.root,
      previouslyFailed: input.previouslyFailed,
    });
  },
};
