/**
 * Where a task's executor works, made on the project's own machine.
 *
 * Both are one shell script run through the machine's transport, so the primary does it in its own
 * shell and a daemon does it over the link, with the same text. A task in `worktree` mode works in
 * a git worktree of the project's repository, on the task's branch, which by default starts at
 * the commit the project's checkout is on. The worktree lives outside the project's directory, in
 * the machine's own eta data (`<data dir>/worktrees/<project id>/task-<number>` on the primary,
 * `~/.eta/worktrees/...` on a daemon, scoped there by profile too): the project's `git status` stays clean, the path
 * is a function of the task (so a rerun finds its way back to the same files), and it
 * stays while the task is open, since it holds the work that is being reviewed; a finished,
 * archived or deleted task's clean worktree is removed (`removeWorktree`). A task in `local` mode works in the
 * project's directory itself.
 */
import type { TaskWorkspaceMode } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";
import type { ConversationStore } from "../conversations/store";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { WorkspaceChoice } from "./tools";
import { win32 } from "node:path";
import { shellQuote } from "@eta/ssh";

const TIMEOUT_MS = 60_000;

// The script runs under sh (Git Bash on Windows). Convert the machine's native path,
// including UNC shares, before quoting it; never reinterpret a POSIX backslash.
const quotePath = (path: string, windows: boolean): string =>
  shellQuote(windows ? path.replaceAll("\\", "/") : path);

// A daemon's $HOME (or a recorded checkout) may be an MSYS path such as /d/users/me.
// Resolve it on that machine before native git sees it, even with argv conversion disabled.
const worktreePath = (shellWord: string, windows: boolean): string =>
  windows ? `wt=$(cygpath -am -- ${shellWord}) || exit 4` : `wt=${shellWord}`;

/** Whether a directory is inside a git work tree. A machine that cannot be asked says so. */
async function isGitRepo(
  transport: SshTransport,
  path: string,
  windows: boolean,
): Promise<boolean> {
  const result = await transport.run(
    `cd ${quotePath(path, windows)} 2>/dev/null && git rev-parse --is-inside-work-tree >/dev/null 2>&1`,
    { timeoutMs: 15_000 },
  );
  if (result.code === 127 || result.timedOut === true)
    throw new Error(result.stderr.trim() || "the machine did not answer");
  return result.code === 0;
}

/**
 * Take a task's worktree away once the task is finished, archived or deleted. Only a clean one
 * goes: uncommitted work is left where it is, and the branch always stays (it holds the commits,
 * and a task brought back makes its worktree again from it). Says what it did.
 */
export async function removeWorktree(
  transport: SshTransport,
  input: { projectPath: string; path: string; windows: boolean },
): Promise<"removed" | "kept" | "absent"> {
  const script = [
    worktreePath(quotePath(input.path, input.windows), input.windows),
    `[ -d "$wt" ] || { echo absent; exit 0; }`,
    `cd ${quotePath(input.projectPath, input.windows)} 2>/dev/null || { echo absent; exit 0; }`,
    `if [ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ]; then echo kept; exit 0; fi`,
    `git worktree remove "$wt" >&2 || exit 5`,
    `echo removed`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: TIMEOUT_MS });
  if (result.code !== 0)
    throw new Error(
      result.stderr.trim() ||
        `could not remove the worktree (exit ${result.code})`,
    );
  const said = result.stdout.trim();
  return said === "removed" || said === "kept" ? said : "absent";
}

export interface Worktree {
  /** The worktree's root: the path the task shows and the next run finds. */
  path: string;
  /** Where the session works: the worktree's root, or the same subdirectory the project is in. */
  cwd: string;
  branch: string;
}

/**
 * Make or find the task's worktree under the selected primary data directory.
 * A daemon uses its own ~/.eta, expanded on that machine.
 */
export async function prepareWorktree(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    branch: string;
    previousPath: string | null;
    windows: boolean;
    dataDir?: string | undefined;
    profileId?: string | undefined;
    /**
     * The branch or commit the worktree starts at (`#N` already resolved to a branch of this
     * profile). Absent is the project checkout's HEAD.
     */
    base?: string | null | undefined;
  },
): Promise<Worktree> {
  const { branch } = input;
  const base = input.base?.trim();
  const root =
    input.dataDir === undefined
      ? '"$HOME/.eta"'
      : quotePath(input.dataDir, input.windows);
  // The primary root already separates profiles. A daemon's root is shared.
  const scope =
    input.dataDir === undefined && input.profileId !== undefined
      ? `${shellQuote(input.profileId)}/`
      : "";
  // An adopted profile's existing daemon checkout predates the profile directory.
  const location =
    input.dataDir === undefined && input.previousPath !== null
      ? quotePath(input.previousPath, input.windows)
      : `${root}/worktrees/${scope}${shellQuote(input.projectId)}/task-${input.number}`;
  const script = [
    `cd ${quotePath(input.projectPath, input.windows)} || { echo ${shellQuote(`no such directory: ${input.projectPath}`)} >&2; exit 2; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo ${shellQuote(`${input.projectPath} is not a git repository, so its tasks can only run in local mode`)} >&2; exit 3; }`,
    `prefix=$(git rev-parse --show-prefix)`,
    worktreePath(location, input.windows),
    `if [ ! -d "$wt" ]; then`,
    `  mkdir -p "$(dirname "$wt")" || exit 4`,
    `  if git show-ref --verify --quiet ${shellQuote(`refs/heads/${branch}`)}; then`,
    `    git worktree add "$wt" ${shellQuote(branch)} >&2 || exit 5`,
    `  else`,
    // The path comes before the base: after `-b <branch> <path> <base>`, with the path last,
    // git takes the path for a commit-ish ("invalid reference").
    `    git worktree add -b ${shellQuote(branch)} "$wt"${base === undefined || base === "" ? "" : ` ${shellQuote(base)}`} >&2 || exit 5`,
    `  fi`,
    `fi`,
    `printf '%s\\n%s' "$wt" "$prefix"`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: TIMEOUT_MS });
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim() ||
        `could not make the worktree (exit ${result.code})`,
    );
  }
  const [path = "", prefix = ""] = result.stdout.split("\n");
  if (path === "") throw new Error("the worktree has no path");
  const inside = prefix.replace(/\/$/, "");
  const nativePath = input.windows ? win32.normalize(path) : path;
  return {
    path: nativePath,
    cwd:
      inside === ""
        ? nativePath
        : input.windows
          ? win32.join(nativePath, inside)
          : `${nativePath}/${inside}`,
    branch,
  };
}

/**
 * The workspace of a task proposed in a conversation: what the agent asked for, or, when it did
 * not say, a worktree for a project that is a git repository and the directory itself for one
 * that is not. A worktree in a project with no repository is refused, so the agent hears it when
 * it proposes the task and not when the run fails. A machine that cannot be asked (it is away)
 * does not keep a task from being proposed: the choice stands, and the run says what is wrong.
 */
export function workspaceChooser(deps: {
  conversations: ConversationStore;
  projects: ProjectStore;
  machines: MachineStore;
  transport: (machine: MachineRecord) => SshTransport;
}): WorkspaceChoice {
  return async (
    conversationId: string,
    requested: TaskWorkspaceMode | undefined,
  ) => {
    const conversation = deps.conversations.get(conversationId);
    const project =
      conversation === undefined
        ? undefined
        : deps.projects.get(conversation.projectId);
    const machine =
      project === undefined ? undefined : deps.machines.get(project.machineId);
    if (project === undefined || machine === undefined)
      throw new Error("this conversation's project is gone");
    let git: boolean | undefined;
    try {
      git = await isGitRepo(
        deps.transport(machine),
        project.path,
        machine.os === "win32",
      );
    } catch {
      git = undefined;
    }
    if (requested === "worktree" && git === false)
      throw new Error(
        `${project.path} is not a git repository, so the task can only run in local mode (the project directory)`,
      );
    return requested ?? (git === false ? "local" : "worktree");
  };
}
