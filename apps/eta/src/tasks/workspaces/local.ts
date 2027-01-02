import type { WorkspaceAdapter } from "./types";
import { shellQuote } from "@eta/ssh";
import { gitChanges } from "./git-changes";

export const LOCAL_PROMPT = [
  "Workspace adapter: `local`.",
  "You work directly in the user's shared project directory in place. Preserve any unrelated uncommitted edits, avoid destructive resets or cleanups, and do not push or open a pull request unless the task asks.",
].join(" ");

export const localAdapter: WorkspaceAdapter = {
  id: "local",
  kind: "local",
  summary: "Shared project checkout directory in place",
  prompt: LOCAL_PROMPT,

  async detect(transport, projectPath) {
    const res = await transport.run(`[ -d ${shellQuote(projectPath)} ]`, {
      timeoutMs: 10_000,
    });
    if (res.code === 127 || res.timedOut === true) {
      throw new Error(res.stderr.trim() || "the machine did not answer");
    }
    return res.code === 0
      ? { available: true }
      : { available: false, reason: `no such directory: ${projectPath}` };
  },

  async prepare(_transport, input) {
    return {
      path: input.projectPath,
      cwd: input.projectPath,
      branch: null,
    };
  },

  changes(transport, input) {
    return gitChanges(transport, {
      ...input,
      shared: true,
      startRevision: null,
    });
  },

  async undelivered() {
    return null;
  },

  async remove() {
    return "absent";
  },

  async cleanupFailedPrepare() {
    return { ok: true };
  },
};
