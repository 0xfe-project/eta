/**
 * Where a task's executor works, made on the project's own machine.
 *
 * Both are one shell script run through the machine's transport, so the primary does it in its own
 * shell and a daemon does it over the link, with the same text. A task in `worktree` mode works in
 * a git worktree of the project's repository, on its persisted semantic (or legacy) git branch,
 * which starts at the base ref or the commit the project's checkout is on. The worktree lives
 * outside the project's directory, in the machine's own eta data
 * (`<data dir>/worktrees/<project id>/task-<number>` on the primary, `~/.eta/worktrees/...` on a
 * daemon's machine): the project's `git status` stays clean, the internal cache path stays stable
 * across reruns, and it stays while the task is open, since it holds the work that is being
 * reviewed; a finished, archived or deleted task's clean worktree is removed (`removeWorktree`).
 * A task in `local` mode works in the project's directory itself.
 */
import type { TaskWorkspaceMode } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";
import type { ConversationStore } from "../conversations/store";
import type { MachineRecord, MachineStore } from "../machines/store";
import type { ProjectStore } from "../projects/store";
import type { WorkspaceChoice } from "./tools";
import process from "node:process";
import { shellQuote } from "@eta/ssh";
import { shortTaskId, validateBaseRef } from "./branch";

const TIMEOUT_MS = 60_000;

const noCommitsMessage = (path: string): string =>
  `${path} has no commits yet, so a git worktree cannot be created; use local mode or make an initial commit first`;

type GitRepoState = "none" | "empty" | "ready";

/**
 * Whether a directory is outside git (`"none"`), inside an unborn git repository with no commits
 * yet (`"empty"`), or inside a repository with a `HEAD` commit (`"ready"`). A machine that cannot
 * be asked says so.
 */
async function gitRepoState(
  transport: SshTransport,
  path: string,
): Promise<GitRepoState> {
  const script = [
    `cd ${shellQuote(path)} 2>/dev/null || exit 1`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1`,
    `rc=$?`,
    `if [ "$rc" -eq 127 ]; then exit 127; fi`,
    `if [ "$rc" -ne 0 ]; then exit 1; fi`,
    `git rev-parse --verify HEAD >/dev/null 2>&1 || exit 2`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: 15_000 });
  if (result.code === 127 || result.timedOut === true)
    throw new Error(result.stderr.trim() || "the machine did not answer");
  if (result.code === 0) return "ready";
  if (result.code === 2) return "empty";
  return "none";
}

/**
 * Take a task's worktree away once the task is finished, archived or deleted. Only a clean one
 * goes: uncommitted work is left where it is, and the branch always stays (it holds the commits,
 * and a task brought back makes its worktree again from it). Says what it did.
 */
export async function removeWorktree(
  transport: SshTransport,
  input: { projectPath: string; path: string },
): Promise<"removed" | "kept" | "absent"> {
  const script = [
    `wt=${shellQuote(input.path)}`,
    `[ -d "$wt" ] || { echo absent; exit 0; }`,
    `cd ${shellQuote(input.projectPath)} 2>/dev/null || { echo absent; exit 0; }`,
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

/** What of a task's worktree the user cannot see yet: see `undelivered`. */
export interface Undelivered {
  /** The branch checked out, or null on a detached HEAD. */
  branch: string | null;
  /** How many paths `git status` lists, and the first few of them. */
  changes: number;
  changed: string[];
  /** Commits on HEAD that no remote has; with no remote, that no other local branch has. */
  unpushed: number;
  /** Whether the repository has a remote at all. */
  hasRemote: boolean;
}

/**
 * Whether a task's worktree holds work the user cannot see from outside it: uncommitted changes,
 * or commits no remote has. One cheap script through the machine's transport. Anything that goes
 * wrong (the machine is away, the path is gone, it is not a git work tree) is null: this only
 * informs, so it never fails anything.
 */
export async function undelivered(
  transport: SshTransport,
  path: string,
): Promise<Undelivered | null> {
  const script = [
    `cd ${shellQuote(path)} 2>/dev/null || exit 3`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 3`,
    `branch=$(git symbolic-ref --short -q HEAD)`,
    `if [ -n "$(git remote)" ]; then`,
    `  remote=1`,
    `  unpushed=$(git rev-list --count HEAD --not --remotes) || exit 4`,
    `else`,
    `  remote=0`,
    // Without a remote, what only this branch has: the commits made on it.
    `  unpushed=$(git rev-list --count HEAD --not $(git for-each-ref --format='%(refname)' refs/heads | grep -vxF "refs/heads/$branch")) || exit 4`,
    `fi`,
    `status=$(git status --porcelain) || exit 4`,
    `printf '%s\\n%s\\n%s\\n%s\\n' "$branch" "$remote" "$unpushed" "$status"`,
  ].join("\n");
  try {
    const result = await transport.run(script, { timeoutMs: 15_000 });
    if (result.code !== 0 || result.timedOut === true) return null;
    const [branch = "", remote = "", unpushed = "", ...status] =
      result.stdout.split("\n");
    const count = Number(unpushed.trim());
    if (!Number.isInteger(count)) return null;
    // eta's own project memory (`.eta/MEMORY.md`, which the harness writes where the session
    // works) is not the work.
    const changed = status
      .filter((line) => line.trim() !== "")
      .map((line) => line.slice(3))
      .filter((file) => !file.replace(/"/g, "").split("/").includes(".eta"));
    return {
      branch: branch.trim() === "" ? null : branch.trim(),
      changes: changed.length,
      changed: changed.slice(0, 5),
      unpushed: count,
      hasRemote: remote.trim() === "1",
    };
  } catch {
    return null;
  }
}

export interface Worktree {
  /** The worktree's root: the path the task shows and the next run finds. */
  path: string;
  /** Where the session works: the worktree's root, or the same subdirectory the project is in. */
  cwd: string;
  branch: string;
}

/**
 * Make the worktree of a task, or find the one an earlier run made. `root` is a shell word for the
 * eta data directory of the machine: `"$HOME/.eta"`, since that is where it always is.
 */
export async function prepareWorktree(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    /** Target git branch for this task (semantic or legacy persisted branch). */
    branch: string;
    /** True when the task previously materialized a worktree that may have been cleaned up. */
    reattach?: boolean | undefined;
    /** Short stable task id suffix used if `-2`..`-50` are all taken on first materialization. */
    shortId?: string | undefined;
    root: string;
    /**
     * The git branch, tag, or commit SHA the worktree starts at. Absent is the project checkout's
     * HEAD, which is where a worktree has always started.
     */
    base?: string | null | undefined;
  },
): Promise<Worktree> {
  const branch = input.branch.trim();
  if (branch === "" || branch.startsWith("-")) {
    throw new Error(`invalid worktree branch name: "${input.branch}"`);
  }
  const base = input.base == null ? "" : validateBaseRef(input.base);
  const hasBase = base !== "";
  const reattach = input.reattach === true;
  const shortId = shortTaskId(input.shortId?.trim() || crypto.randomUUID());
  const verifyCommit = hasBase
    ? [
        `    if ! git rev-parse --verify ${shellQuote(`${base}^{commit}`)} >/dev/null 2>&1; then`,
        `      git rev-parse --verify HEAD >/dev/null 2>&1 || exit 6`,
        `    fi`,
      ]
    : [`    git rev-parse --verify HEAD >/dev/null 2>&1 || exit 6`];
  const createFromBase = `    git worktree add -b "$resolved" "$wt"${hasBase ? ` ${shellQuote(base)}` : ""} >&2 || exit 5`;
  const script = [
    `cd ${shellQuote(input.projectPath)} || { echo ${shellQuote(`no such directory: ${input.projectPath}`)} >&2; exit 2; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo ${shellQuote(`${input.projectPath} is not a git repository, so its tasks can only run in local mode`)} >&2; exit 3; }`,
    `prefix=$(git rev-parse --show-prefix)`,
    `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
    `candidate=${shellQuote(branch)}`,
    `resolved="$candidate"`,
    `if [ -d "$wt" ]; then`,
    `  actual=$(git -C "$wt" symbolic-ref --short -q HEAD 2>/dev/null || true)`,
    `  if [ -n "$actual" ]; then`,
    `    resolved="$actual"`,
    `  fi`,
    `elif [ ${reattach ? "1" : "0"} -eq 1 ]; then`,
    `  if git show-ref --verify --quiet "refs/heads/$candidate"; then`,
    `    mkdir -p "$(dirname "$wt")" || exit 4`,
    `    git worktree add "$wt" "$candidate" >&2 || exit 5`,
    `  else`,
    ...verifyCommit,
    `    mkdir -p "$(dirname "$wt")" || exit 4`,
    createFromBase,
    `  fi`,
    `else`,
    ...verifyCommit,
    `  wt_branches=$(git worktree list --porcelain 2>/dev/null | sed -n 's|^branch refs/heads/||p')`,
    `  is_taken() {`,
    `    probe="$1"`,
    `    git show-ref --verify --quiet "refs/heads/$probe" && return 0`,
    `    git show-ref --verify --quiet "refs/remotes/origin/$probe" && return 0`,
    `    printf '%s\\n' "$wt_branches" | grep -qxF -- "$probe" && return 0`,
    `    return 1`,
    `  }`,
    `  if is_taken "$resolved"; then`,
    `    found=""`,
    `    i=2`,
    `    while [ "$i" -le 50 ]; do`,
    `      probe="\${candidate}-\${i}"`,
    `      if ! is_taken "$probe"; then`,
    `        found="$probe"`,
    `        break`,
    `      fi`,
    `      i=$((i + 1))`,
    `    done`,
    `    if [ -z "$found" ]; then`,
    `      base_probe="\${candidate}-${shortId}"`,
    `      if ! is_taken "$base_probe"; then`,
    `        found="$base_probe"`,
    `      else`,
    `        j=2`,
    `        while [ "$j" -le 50 ]; do`,
    `          probe="\${base_probe}-\${j}"`,
    `          if ! is_taken "$probe"; then`,
    `            found="$probe"`,
    `            break`,
    `          fi`,
    `          j=$((j + 1))`,
    `        done`,
    `        if [ -z "$found" ]; then`,
    `          echo "could not find a free branch name starting from $candidate" >&2`,
    `          exit 7`,
    `        fi`,
    `      fi`,
    `    fi`,
    `    resolved="$found"`,
    `  fi`,
    `  mkdir -p "$(dirname "$wt")" || exit 4`,
    createFromBase,
    `fi`,
    `printf '%s\\n%s\\n%s' "$wt" "$resolved" "$prefix"`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: TIMEOUT_MS });
  if (result.code === 6) {
    throw new Error(noCommitsMessage(input.projectPath));
  }
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim() ||
        `could not make the worktree (exit ${result.code})`,
    );
  }
  const [path = "", resolvedBranch = "", prefix = ""] =
    result.stdout.split("\n");
  if (path === "") throw new Error("the worktree has no path");
  const inside = prefix.replace(/\/$/, "");
  // Git Bash reports drive paths with forward slashes. The primary's task rows and the Node
  // process use native Windows separators; a daemon keeps its own POSIX form.
  const nativePath =
    transport.overSsh === false && process.platform === "win32"
      ? path.replaceAll("/", "\\")
      : path;
  return {
    path: nativePath,
    cwd: inside === "" ? nativePath : `${nativePath}/${inside}`,
    branch: resolvedBranch.trim() || branch,
  };
}

/**
 * The workspace of a task proposed in a conversation: what the agent asked for, or, when it did
 * not say, a worktree for a project that is a git repository with commits and the directory itself
 * for one that is not a git repository or has no commits yet. A worktree in a project with no
 * repository or no commits is refused, so the agent hears it when it proposes the task and not
 * when the run fails. A machine that cannot be asked (it is away) does not keep a task from being
 * proposed: the choice stands, and the run says what is wrong.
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
    let git: GitRepoState | undefined;
    try {
      git = await gitRepoState(deps.transport(machine), project.path);
    } catch {
      git = undefined;
    }
    if (requested === "worktree" && git === "none")
      throw new Error(
        `${project.path} is not a git repository, so the task can only run in local mode (the project directory)`,
      );
    if (requested === "worktree" && git === "empty")
      throw new Error(noCommitsMessage(project.path));
    return (
      requested ?? (git === "none" || git === "empty" ? "local" : "worktree")
    );
  };
}
