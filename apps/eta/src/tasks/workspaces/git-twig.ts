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

export const GIT_TWIG_PROMPT = [
  "Workspace adapter: `git-twig`.",
  "This directory is a linked Git worktree created with `git twig new` (using native copy-on-write reflinks when supported by the filesystem, or automatic `git worktree add` fallback). Use ordinary Git commands inside it. Edits stay isolated to this worktree; commit your work on the assigned task branch and never force-remove or mutate other worktrees.",
].join(" ");

export const gitTwigAdapter: WorkspaceAdapter = {
  id: "git-twig",
  kind: "isolated",
  summary:
    "Linked Git worktree with native CoW file sharing via git-twig (falls back to git worktree)",
  prompt: GIT_TWIG_PROMPT,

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
    if (!probe.hasTwig) {
      return {
        available: false,
        defaultBranch: probe.defaultBranch,
        reason: "git-twig is not installed on this machine",
      };
    }
    return {
      available: true,
      defaultBranch: probe.defaultBranch,
    };
  },

  async prepare(transport, input) {
    return await prepareGitWorktree(transport, input, { useTwig: true });
  },

  changes: gitChanges,

  async undelivered(transport, input) {
    return await gitUndelivered(transport, input.path);
  },

  async remove(transport, input) {
    return await removeGitWorktree(transport, input, { useTwig: true });
  },

  async cleanupFailedPrepare(transport, input) {
    return await cleanupFailedGitPrepare(transport, {
      projectPath: input.projectPath,
      projectId: input.projectId,
      number: input.number,
      root: input.root,
      useTwig: true,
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
