import type { SshTransport } from "@eta/ssh";
import type {
  Undelivered,
  WorkspacePrepareEffects,
  WorkspaceProbeContext,
  WorkspaceRemoveInput,
  Worktree,
} from "./types";
import process from "node:process";
import { shellQuote } from "@eta/ssh";
import { shortTaskId, validateBaseRef } from "../branch";

const GIT_TIMEOUT_MS = 60_000;

export const noCommitsMessage = (path: string): string =>
  `${path} has no commits yet, so a git worktree cannot be created; use local mode or make an initial commit first`;

export const notGitRepoMessage = (path: string): string =>
  `${path} is not a git repository, so the task can only run in local mode (the project directory)`;

type GitRepoState = "none" | "empty" | "ready";

export interface GitEnvironmentProbe {
  state: GitRepoState;
  hasTwig: boolean;
  defaultBranch: string | null;
}

/**
 * Probe a directory once for Git repository readiness, default branch, and `git-twig` availability.
 * Throws if the machine cannot be reached (exit 127 or timeout) so callers preserve offline fallback.
 */
export async function probeGitEnvironment(
  transport: SshTransport,
  path: string,
  context?: WorkspaceProbeContext,
): Promise<GitEnvironmentProbe> {
  const run = async (): Promise<GitEnvironmentProbe> => {
    const script = [
      `cd ${shellQuote(path)} 2>/dev/null || exit 1`,
      `git rev-parse --is-inside-work-tree >/dev/null 2>&1`,
      `rc=$?`,
      `if [ "$rc" -eq 127 ]; then exit 127; fi`,
      `if [ "$rc" -ne 0 ]; then exit 1; fi`,
      `if git rev-parse --verify HEAD >/dev/null 2>&1; then state=ready; else state=empty; fi`,
      `if command -v git-twig >/dev/null 2>&1; then twig=1; else twig=0; fi`,
      `branch=$(git symbolic-ref --short -q refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||' || true)`,
      `if [ -z "$branch" ]; then`,
      `  if git show-ref --verify --quiet refs/heads/main; then branch=main`,
      `  elif git show-ref --verify --quiet refs/heads/master; then branch=master`,
      `  else branch=$(git symbolic-ref --short -q HEAD 2>/dev/null || true)`,
      `  fi`,
      `fi`,
      `printf '%s\\n%s\\n%s\\n' "$state" "$twig" "$branch"`,
    ].join("\n");
    const result = await transport.run(script, { timeoutMs: 15_000 });
    if (result.code === 127 || result.timedOut === true)
      throw new Error(result.stderr.trim() || "the machine did not answer");
    if (result.code !== 0) {
      return { state: "none", hasTwig: false, defaultBranch: null };
    }
    const [rawState = "", rawTwig = "", rawBranch = ""] =
      result.stdout.split("\n");
    const state: GitRepoState =
      rawState.trim() === "ready"
        ? "ready"
        : rawState.trim() === "empty"
          ? "empty"
          : "none";
    const trimmedBranch = rawBranch.trim();
    return {
      state,
      hasTwig: rawTwig.trim() === "1",
      defaultBranch: trimmedBranch === "" ? null : trimmedBranch,
    };
  };
  return context === undefined
    ? await run()
    : await context.memo("git-env", run);
}

/**
 * Take a task's linked Git worktree away once finished, archived, or deleted. Only a clean one
 * goes: uncommitted work is left where it is, and the branch always stays.
 */
export async function removeGitWorktree(
  transport: SshTransport,
  input: Pick<WorkspaceRemoveInput, "projectPath" | "path">,
  options: { useTwig: boolean },
): Promise<"removed" | "kept" | "absent"> {
  const removeCmd = options.useTwig
    ? `if command -v git-twig >/dev/null 2>&1; then git twig remove "$wt" >&2 || exit 5; else git worktree remove "$wt" >&2 || exit 5; fi`
    : `git worktree remove "$wt" >&2 || exit 5`;
  const script = [
    `wt=${shellQuote(input.path)}`,
    `[ -d "$wt" ] || { echo absent; exit 0; }`,
    `cd ${shellQuote(input.projectPath)} 2>/dev/null || { echo absent; exit 0; }`,
    `if [ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ]; then echo kept; exit 0; fi`,
    removeCmd,
    `echo removed`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: GIT_TIMEOUT_MS });
  if (result.code !== 0)
    throw new Error(
      result.stderr.trim() ||
        `could not remove the worktree (exit ${result.code})`,
    );
  const said = result.stdout.trim();
  return said === "removed" || said === "kept" ? said : "absent";
}

/**
 * Whether a Git worktree holds work the user cannot see from outside it: uncommitted changes
 * (ignoring `.eta/` project memory), or commits no remote (or other local branch) has.
 */
export async function gitUndelivered(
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

/**
 * Make a linked Git worktree for a task, or reuse the one an earlier run made.
 * When `useTwig` is true, creates via `git twig new --no-track -b ...` (with native CoW reflinks
 * on APFS/XFS/Btrfs/ReFS and automatic fallback inside `git-twig` to `git worktree add`).
 */
export async function prepareGitWorktree(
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
    /** Optional mutable bag filled with branch side effects before invoking `git twig new` / `git worktree add`. */
    effects?: WorkspacePrepareEffects | undefined;
  },
  options: { useTwig: boolean },
): Promise<Worktree> {
  const branch = input.branch.trim();
  if (branch === "" || branch.startsWith("-")) {
    throw new Error(`invalid worktree branch name: "${input.branch}"`);
  }
  const base = input.base == null ? "" : validateBaseRef(input.base);
  const hasBase = base !== "";
  const reattach = input.reattach === true;
  const shortId = shortTaskId(input.shortId?.trim() || crypto.randomUUID());
  const baseCommitExpr = hasBase
    ? shellQuote(`${base}^{commit}`)
    : `"HEAD^{commit}"`;
  const verifyCommit = hasBase
    ? [
        `    if ! git rev-parse --verify ${shellQuote(`${base}^{commit}`)} >/dev/null 2>&1; then`,
        `      git rev-parse --verify HEAD >/dev/null 2>&1 || exit 6`,
        `    fi`,
      ]
    : [`    git rev-parse --verify HEAD >/dev/null 2>&1 || exit 6`];
  const claimToken = crypto.randomUUID().replaceAll("-", "");
  const claimEmail = `eta-prepare-${claimToken}@eta.invalid`;
  const claimEnv = `GIT_COMMITTER_EMAIL=${shellQuote(claimEmail)} GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.logAllRefUpdates GIT_CONFIG_VALUE_0=always`;
  const recordAttempt = (
    refVar: string,
    indent: string,
    withClaim: boolean,
  ): string =>
    [
      `${indent}if git show-ref --verify --quiet "refs/heads/$${refVar}"; then`,
      `${indent}  __eta_pre=1`,
      `${indent}  __eta_sha=$(git rev-parse --verify --quiet "refs/heads/$${refVar}" || true)`,
      `${indent}  __eta_tok=""`,
      `${indent}else`,
      `${indent}  __eta_pre=0`,
      `${indent}  __eta_sha=$(git rev-parse --verify --quiet ${baseCommitExpr} || git rev-parse --verify --quiet "HEAD^{commit}" || true)`,
      `${indent}  __eta_tok=${withClaim ? shellQuote(claimToken) : '""'}`,
      `${indent}fi`,
      `${indent}printf '__ETA_GIT_ATTEMPT__\\t%s\\t%s\\t%s\\t%s\\n' "$${refVar}" "$__eta_pre" "$__eta_sha" "$__eta_tok"`,
    ].join("\n");
  const attachExisting = options.useTwig
    ? `${recordAttempt("candidate", "    ", false)}\n    git twig new "$wt" "$candidate" >&2 || exit 5`
    : `${recordAttempt("candidate", "    ", false)}\n    git worktree add "$wt" "$candidate" >&2 || exit 5`;
  const createFromBase = options.useTwig
    ? `${recordAttempt("resolved", "    ", true)}\n    ${claimEnv} git twig new --no-track -b "$resolved" "$wt"${hasBase ? ` ${shellQuote(base)}` : ""} >&2 || exit 5`
    : `${recordAttempt("resolved", "    ", true)}\n    ${claimEnv} git worktree add -b "$resolved" "$wt"${hasBase ? ` ${shellQuote(base)}` : ""} >&2 || exit 5`;
  const script = [
    `cd ${shellQuote(input.projectPath)} || { echo ${shellQuote(`no such directory: ${input.projectPath}`)} >&2; exit 2; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo ${shellQuote(`${input.projectPath} is not a git repository, so its tasks can only run in local mode`)} >&2; exit 3; }`,
    `prefix=$(git rev-parse --show-prefix)`,
    `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
    `candidate=${shellQuote(branch)}`,
    `resolved="$candidate"`,
    `start=""`,
    `if [ -d "$wt" ]; then`,
    `  if [ -e "$wt/.git" ] && git -C "$wt" rev-parse --is-inside-work-tree >/dev/null 2>&1; then`,
    `    actual=$(git -C "$wt" symbolic-ref --short -q HEAD 2>/dev/null || true)`,
    `    if [ -n "$actual" ]; then`,
    `      resolved="$actual"`,
    `    fi`,
    `  elif [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then`,
    `    rmdir "$wt" || exit 4`,
    `  else`,
    `    echo "refusing to overwrite existing non-worktree directory: $wt" >&2`,
    `    exit 4`,
    `  fi`,
    `fi`,
    `if [ ! -e "$wt" ]; then`,
    `  if [ ${reattach ? "1" : "0"} -eq 1 ]; then`,
    `    if git show-ref --verify --quiet "refs/heads/$candidate"; then`,
    `      mkdir -p "$(dirname "$wt")" || exit 4`,
    `  ${attachExisting}`,
    `    else`,
    ...verifyCommit.map((line) => `  ${line}`),
    `      mkdir -p "$(dirname "$wt")" || exit 4`,
    `  ${createFromBase}`,
    `    fi`,
    `  else`,
    ...verifyCommit.map((line) => `  ${line}`),
    `    wt_raw=$(git worktree list --porcelain) || { echo "could not list git worktrees" >&2; exit 4; }`,
    `    wt_branches=$(printf '%s\\n' "$wt_raw" | sed -n 's|^branch refs/heads/||p')`,
    `    is_taken() {`,
    `      probe="$1"`,
    `      git show-ref --verify --quiet "refs/heads/$probe" && return 0`,
    `      git show-ref --verify --quiet "refs/remotes/origin/$probe" && return 0`,
    `      printf '%s\\n' "$wt_branches" | grep -qxF -- "$probe" && return 0`,
    `      return 1`,
    `    }`,
    `    if is_taken "$resolved"; then`,
    `      found=""`,
    `      i=2`,
    `      while [ "$i" -le 50 ]; do`,
    `        probe="\${candidate}-\${i}"`,
    `        if ! is_taken "$probe"; then`,
    `          found="$probe"`,
    `          break`,
    `        fi`,
    `        i=$((i + 1))`,
    `      done`,
    `      if [ -z "$found" ]; then`,
    `        base_probe="\${candidate}-${shortId}"`,
    `        if ! is_taken "$base_probe"; then`,
    `          found="$base_probe"`,
    `        else`,
    `          j=2`,
    `          while [ "$j" -le 50 ]; do`,
    `            probe="\${base_probe}-\${j}"`,
    `            if ! is_taken "$probe"; then`,
    `              found="$probe"`,
    `              break`,
    `            fi`,
    `            j=$((j + 1))`,
    `          done`,
    `          if [ -z "$found" ]; then`,
    `            echo "could not find a free branch name starting from $candidate" >&2`,
    `            exit 7`,
    `          fi`,
    `        fi`,
    `      fi`,
    `      resolved="$found"`,
    `    fi`,
    `    mkdir -p "$(dirname "$wt")" || exit 4`,
    `  ${createFromBase}`,
    // Only the first checkout can establish the task's starting revision.
    `    start=$(git -C "$wt" rev-parse --verify HEAD) || exit 5`,
    `  fi`,
    `fi`,
    `printf '__ETA_GIT_RESULT__\\n%s\\n%s\\n%s\\n%s' "$wt" "$resolved" "$prefix" "$start"`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: GIT_TIMEOUT_MS });
  const attemptLine = result.stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith("__ETA_GIT_ATTEMPT__\t"));
  if (attemptLine !== undefined && input.effects !== undefined) {
    const [, attemptedBranch = "", preFlag = "", sha = "", token = ""] =
      attemptLine.split("\t");
    if (attemptedBranch !== "") {
      input.effects.gitCandidateBranch = {
        branch: attemptedBranch,
        existedBefore: preFlag === "1",
        expectedSha: sha === "" ? undefined : sha,
        ...(token === "" ? {} : { claimToken: token }),
      };
    }
  }
  if (result.code === 6) {
    throw new Error(noCommitsMessage(input.projectPath));
  }
  if (result.code !== 0) {
    throw new Error(
      result.stderr.trim() ||
        `could not make the worktree (exit ${result.code})`,
    );
  }
  const marker = "__ETA_GIT_RESULT__";
  const markerIdx = result.stdout.indexOf(marker);
  const payload =
    markerIdx === -1
      ? result.stdout
      : result.stdout.slice(markerIdx + marker.length).replace(/^\r?\n/, "");
  const [path = "", resolvedBranch = "", prefix = "", startRevision] =
    payload.split(/\r?\n/);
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
    ...(startRevision ? { startRevision } : {}),
  };
}

/**
 * Clean up strictly provably owned, clean artifacts left by a failed initial Git worktree
 * `prepare` call (`git-twig` or `git-worktree`). Refuses to touch non-empty unowned/dirty paths,
 * never runs unscoped `git worktree prune`, and CAS-removes only a newly created untouched branch
 * recorded in `effects.gitCandidateBranch`.
 */
export async function cleanupFailedGitPrepare(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    root: string;
    useTwig: boolean;
    effects?: WorkspacePrepareEffects | undefined;
  },
): Promise<{ ok: boolean; reason?: string | undefined }> {
  const removeCmd = input.useTwig
    ? `if command -v git-twig >/dev/null 2>&1; then git twig remove "$wt" >&2 || exit 5; else git worktree remove "$wt" >&2 || exit 5; fi`
    : `git worktree remove "$wt" >&2 || exit 5`;
  const checkOwnReg = [
    `wt_norm=$(printf '%s' "$wt" | tr '\\\\' '/' | sed 's|/*$||')`,
    `common_dir=$(git -C ${shellQuote(input.projectPath)} rev-parse --git-common-dir 2>/dev/null || true)`,
    `if [ -n "$common_dir" ]; then`,
    `  case "$common_dir" in`,
    `    /*|[A-Za-z]:*) ;;`,
    `    *) common_dir=${shellQuote(input.projectPath)}/"$common_dir" ;;`,
    `  esac`,
    `  if [ -d "$common_dir/worktrees" ]; then`,
    `    for gd in "$common_dir"/worktrees/*/gitdir; do`,
    `      [ -f "$gd" ] || continue`,
    `      rec=$(tr -d '\\r' < "$gd" | tr '\\\\' '/' | sed 's|/*$||')`,
    `      if [ "$rec" = "$wt_norm/.git" ]; then`,
    `        echo STILL_REGISTERED; exit 0`,
    `      fi`,
    `    done`,
    `  fi`,
    `fi`,
  ].join("\n");
  const script = [
    `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
    `if [ ! -e "$wt" ]; then`,
    checkOwnReg,
    `  echo CLEAN; exit 0`,
    `fi`,
    `if [ -d "$wt" ] && [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then`,
    `  rmdir "$wt" || { echo "could not remove empty workspace directory $wt" >&2; exit 6; }`,
    checkOwnReg,
    `  echo CLEAN; exit 0`,
    `fi`,
    `if [ -e "$wt/.git" ] && git -C "$wt" rev-parse --is-inside-work-tree >/dev/null 2>&1; then`,
    `  if [ -n "$(git -C "$wt" status --porcelain 2>/dev/null)" ]; then`,
    `    echo DIRTY; exit 0`,
    `  fi`,
    `  cd ${shellQuote(input.projectPath)} 2>/dev/null || { echo UNOWNED; exit 0; }`,
    `  ${removeCmd}`,
    checkOwnReg,
    `  echo CLEAN; exit 0`,
    `fi`,
    `echo PARTIAL; exit 0`,
  ].join("\n");
  try {
    const result = await transport.run(script, { timeoutMs: GIT_TIMEOUT_MS });
    if (result.code !== 0 || result.timedOut === true) {
      return {
        ok: false,
        reason:
          result.stderr.trim() ||
          `failed to clean partial workspace (exit ${result.code})`,
      };
    }
    const tag = result.stdout.trim();
    if (tag === "DIRTY") {
      return {
        ok: false,
        reason:
          "partially created worktree has uncommitted files and was preserved",
      };
    }
    if (tag === "UNOWNED") {
      return {
        ok: false,
        reason:
          "project repository was unavailable while verifying worktree ownership; directory preserved",
      };
    }
    if (tag === "STILL_REGISTERED") {
      return {
        ok: false,
        reason:
          "partially created worktree registration still exists in Git metadata and was preserved",
      };
    }
    if (tag !== "CLEAN") {
      return {
        ok: false,
        reason:
          "partially created workspace directory contains files and was preserved",
      };
    }

    const candidate = input.effects?.gitCandidateBranch;
    if (candidate !== undefined && !candidate.existedBefore) {
      const expectedSha = candidate.expectedSha ?? "";
      const claimToken = candidate.claimToken ?? "";
      const claimEmail =
        claimToken === "" ? "" : `eta-prepare-${claimToken}@eta.invalid`;
      const refName = `refs/heads/${candidate.branch}`;
      const branchScript = [
        `cd ${shellQuote(input.projectPath)} 2>/dev/null || { echo REPO_GONE; exit 0; }`,
        `git show-ref --verify --quiet ${shellQuote(refName)}`,
        `show_rc=$?`,
        `if [ "$show_rc" -eq 1 ]; then echo ABSENT; exit 0; fi`,
        `if [ "$show_rc" -ne 0 ]; then echo PROBE_ERROR; exit 0; fi`,
        `actual=$(git rev-parse --verify --quiet ${shellQuote(refName)} || true)`,
        `if [ -z "$actual" ]; then echo PROBE_ERROR; exit 0; fi`,
        `if [ -z ${shellQuote(claimToken)} ]; then echo FOREIGN_BRANCH; exit 0; fi`,
        `if [ -z ${shellQuote(expectedSha)} ] || [ "$actual" != ${shellQuote(expectedSha)} ]; then`,
        `  echo MOVED; exit 0`,
        `fi`,
        `reflog_count=$(git rev-list -g --count ${shellQuote(refName)} 2>/dev/null) || { echo REFLOG_FAILED; exit 0; }`,
        `if [ "$reflog_count" != "1" ]; then echo FOREIGN_BRANCH; exit 0; fi`,
        `reflog_email=$(git log -g -n 1 --format='%ge' ${shellQuote(refName)} 2>/dev/null) || { echo REFLOG_FAILED; exit 0; }`,
        `if [ "$reflog_email" != ${shellQuote(claimEmail)} ]; then echo FOREIGN_BRANCH; exit 0; fi`,
        `wt_list=$(git worktree list --porcelain 2>/dev/null) || { echo WT_LIST_FAILED; exit 0; }`,
        `if printf '%s\\n' "$wt_list" | grep -qxF -- ${shellQuote(`branch ${refName}`)}; then`,
        `  echo ATTACHED; exit 0`,
        `fi`,
        `if ! git update-ref -d ${shellQuote(refName)} ${shellQuote(expectedSha)} >/dev/null 2>&1; then`,
        `  echo LOCKED; exit 0`,
        `fi`,
        `git show-ref --verify --quiet ${shellQuote(refName)}`,
        `after_rc=$?`,
        `if [ "$after_rc" -ne 1 ]; then`,
        `  echo STILL_EXISTS; exit 0`,
        `fi`,
        `echo DELETED; exit 0`,
      ].join("\n");
      const branchRes = await transport.run(branchScript, {
        timeoutMs: 15_000,
      });
      const branchTag = branchRes.stdout.trim();
      if (
        branchRes.code !== 0 ||
        branchRes.timedOut === true ||
        (branchTag !== "ABSENT" && branchTag !== "DELETED")
      ) {
        return {
          ok: false,
          reason: `Git branch "${candidate.branch}" was created before workspace setup failed and could not be safely removed (${branchTag || `exit ${branchRes.code}`}); branch preserved`,
        };
      }
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Check whether this task's worktree path is still registered in the Git repository's
 * `worktrees/<id>/gitdir` metadata before allowing a compensating workspace switch.
 */
export async function checkGitSwitchResidue(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    root: string;
    previouslyFailed: boolean;
  },
): Promise<{ hasResidue: boolean; reason?: string | undefined }> {
  const script = [
    `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
    `wt_norm=$(printf '%s' "$wt" | tr '\\\\' '/' | sed 's|/*$||')`,
    `if ! cd ${shellQuote(input.projectPath)} 2>/dev/null; then`,
    `  echo ${input.previouslyFailed ? "REPO_GONE" : "CLEAN"}; exit 0`,
    `fi`,
    `if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then`,
    `  echo CLEAN; exit 0`,
    `fi`,
    `common_dir=$(git rev-parse --git-common-dir 2>/dev/null) || { echo COMMON_ERR; exit 0; }`,
    `case "$common_dir" in`,
    `  /*|[A-Za-z]:*) ;;`,
    `  *) common_dir=${shellQuote(input.projectPath)}/"$common_dir" ;;`,
    `esac`,
    `if [ -d "$common_dir/worktrees" ]; then`,
    `  for gd in "$common_dir"/worktrees/*/gitdir; do`,
    `    [ -f "$gd" ] || continue`,
    `    rec=$(tr -d '\\r' < "$gd" | tr '\\\\' '/' | sed 's|/*$||')`,
    `    if [ "$rec" = "$wt_norm/.git" ]; then`,
    `      echo REGISTERED; exit 0`,
    `    fi`,
    `  done`,
    `fi`,
    `echo CLEAN`,
  ].join("\n");
  const result = await transport.run(script, { timeoutMs: 15_000 });
  if (result.code !== 0 || result.timedOut === true) {
    return {
      hasResidue: true,
      reason:
        result.stderr.trim() ||
        "could not inspect Git worktree metadata for residue",
    };
  }
  const tag = result.stdout.trim();
  if (tag === "CLEAN") return { hasResidue: false };
  if (tag === "REGISTERED") {
    return {
      hasResidue: true,
      reason:
        "Git worktree metadata still registers a worktree at this task's path",
    };
  }
  return {
    hasResidue: true,
    reason: `could not verify Git worktree metadata (${tag || `exit ${result.code}`})`,
  };
}
