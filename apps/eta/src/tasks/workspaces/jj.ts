import type { SshTransport } from "@eta/ssh";
import type {
  Undelivered,
  WorkspaceAdapter,
  WorkspaceProbeContext,
} from "./types";
import process from "node:process";
import { shellQuote } from "@eta/ssh";
import { shortTaskId, validateBaseRef } from "../branch";

const JJ_TIMEOUT_MS = 60_000;
const JJ_SH_CMD = `jjc() { jj --no-pager --color=never "$@"; }`;

export const JJ_PROMPT = [
  "Workspace adapter: `jj` (Jujutsu).",
  "This directory is an isolated Jujutsu workspace created with `jj workspace add` on its own task bookmark. Prefer `jj` commands (`jj status`, `jj diff`, `jj describe -m`, `jj new`, `jj bookmark set`, `jj git push`) over mutating Git refs directly so Jujutsu's working-copy snapshot and bookmark tracking stay consistent.",
  "Before finishing, describe your change (`jj describe -m ...`), ensure the assigned task bookmark points to your finished revision, and never modify or forget other workspaces.",
].join(" ");

type JjRepoState = "no_dir" | "no_cli" | "not_jj" | "nested_git" | "ready";

interface JjEnvironmentProbe {
  state: JjRepoState;
  defaultBranch: string | null;
}

const JJ_SH_HELPERS = [
  JJ_SH_CMD,
  `resolve_jj_store() {`,
  `r="$1"`,
  `if [ -d "$r/.jj/repo" ] && [ ! -L "$r/.jj/repo" ]; then`,
  `(cd "$r/.jj/repo" 2>/dev/null && pwd -P)`,
  `elif [ -f "$r/.jj/repo" ] && [ ! -L "$r/.jj/repo" ]; then`,
  `ptr=$(tr -d '\\r\\n' < "$r/.jj/repo")`,
  `[ -n "$ptr" ] || return 1`,
  `ptr_posix=$(printf '%s' "$ptr" | tr '\\\\' '/')`,
  `(cd "$r/.jj" 2>/dev/null && cd "$ptr_posix" 2>/dev/null && pwd -P)`,
  `else`,
  `return 1`,
  `fi`,
  `}`,
].join("\n");

/** Canonical Jujutsu workspace name owned by an Eta task. */
function jjWorkspaceName(projectId: string, number: number): string {
  return `eta-${projectId}-task-${number}`;
}

/**
 * Derive and cross-check the expected Eta task workspace name from the workspace path layout
 * (`.../worktrees/<projectId>/task-<number>`) and optional `projectId`/`number` hints.
 * Returns `null` when the path does not match Eta's task worktree layout or disagrees with hints.
 */
function expectedJjWorkspaceName(input: {
  path: string;
  projectId?: string | undefined;
  number?: number | undefined;
}): string | null {
  const normalized = input.path.replaceAll("\\", "/").replace(/\/+$/, "");
  const match = /(?:^|\/)worktrees\/([^/]+)\/task-(\d+)$/.exec(normalized);
  if (match === null) return null;
  const pathProjectId = match[1]!;
  const rawNumber = match[2]!;
  const pathNumber = Number(rawNumber);
  if (!Number.isSafeInteger(pathNumber) || String(pathNumber) !== rawNumber) {
    return null;
  }
  if (input.projectId !== undefined && input.projectId !== pathProjectId) {
    return null;
  }
  if (input.number !== undefined && input.number !== pathNumber) {
    return null;
  }
  return jjWorkspaceName(pathProjectId, pathNumber);
}

/**
 * True strictly for Eta's root-anchored host memory paths inside a `jj` workspace
 * (`.eta/MEMORY.md`, `.eta/memory`, `.eta/memory/**`). Rejects `.eta/layerfs.json`,
 * `.eta/config.json`, nested `subdir/.eta/**`, empty paths, and `.`/`..` segments.
 */
function isDiscardableEtaMemoryPath(rawPath: string): boolean {
  const normalized = rawPath
    .replace(/"/g, "")
    .replaceAll("\\", "/")
    .replace(/^\/+/, "");
  if (normalized === "") return false;
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    return false;
  }
  return (
    normalized === ".eta/MEMORY.md" ||
    normalized === ".eta/memory" ||
    normalized.startsWith(".eta/memory/")
  );
}

/**
 * Probe a directory once for Jujutsu CLI availability, `jj root` detection, nested-git guarding,
 * and default bookmark discovery. Throws on unreachable transport/timeout to keep offline fallback.
 */
async function probeJjEnvironment(
  transport: SshTransport,
  projectPath: string,
  context?: WorkspaceProbeContext,
): Promise<JjEnvironmentProbe> {
  const run = async (): Promise<JjEnvironmentProbe> => {
    const script = [
      JJ_SH_CMD,
      `target=${shellQuote(projectPath)}`,
      `if [ ! -d "$target" ]; then printf 'NO_DIR\\n'; exit 0; fi`,
      `if ! command -v jj >/dev/null 2>&1; then printf 'NO_CLI\\n'; exit 0; fi`,
      `cd "$target" 2>/dev/null || { printf 'NO_DIR\\n'; exit 0; }`,
      `jj_root=$(jjc root 2>/dev/null | tr -d '\\r') || { printf 'NOT_JJ\\n'; exit 0; }`,
      `[ -n "$jj_root" ] || { printf 'NOT_JJ\\n'; exit 0; }`,
      `jj_real=$(cd "$jj_root" 2>/dev/null && pwd -P) || { printf 'NOT_JJ\\n'; exit 0; }`,
      `git_top=$(git rev-parse --show-toplevel 2>/dev/null | tr -d '\\r' || true)`,
      `if [ -n "$git_top" ]; then`,
      `git_real=$(cd "$git_top" 2>/dev/null && pwd -P || true)`,
      `if [ -n "$git_real" ] && [ "$git_real" != "$jj_real" ]; then`,
      `case "$git_real" in "$jj_real"/*) printf 'NESTED_GIT\\n'; exit 0 ;; esac`,
      `fi`,
      `fi`,
      `bms=$(jjc bookmark list -T 'name ++ "\\n"' 2>/dev/null | tr -d '\\r' || true)`,
      `def=""`,
      `if printf '%s\\n' "$bms" | grep -qxF "main"; then def="main"`,
      `elif printf '%s\\n' "$bms" | grep -qxF "master"; then def="master"`,
      `else`,
      `def=$(jjc log -r '@' --no-graph -T 'local_bookmarks.map(|b| b.name()).join("\\n")' 2>/dev/null | tr -d '\\r' | head -n 1 || true)`,
      `if [ -z "$def" ]; then`,
      `def=$(jjc log -r '@-' --no-graph -T 'local_bookmarks.map(|b| b.name()).join("\\n")' 2>/dev/null | tr -d '\\r' | head -n 1 || true)`,
      `fi`,
      `fi`,
      `printf 'READY\\n%s\\n' "$def"`,
    ].join("\n");
    const result = await transport.run(script, { timeoutMs: 15_000 });
    if (result.code === 127 || result.timedOut === true) {
      throw new Error(result.stderr.trim() || "the machine did not answer");
    }
    const [rawTag = "", rawBranch = ""] = result.stdout.split("\n");
    const tag = rawTag.replace(/\r/g, "").trim();
    const branch = rawBranch.replace(/\r/g, "").trim();
    if (tag === "READY") {
      return {
        state: "ready",
        defaultBranch: branch === "" ? null : branch,
      };
    }
    if (tag === "NO_DIR") return { state: "no_dir", defaultBranch: null };
    if (tag === "NO_CLI") return { state: "no_cli", defaultBranch: null };
    if (tag === "NESTED_GIT")
      return { state: "nested_git", defaultBranch: null };
    return { state: "not_jj", defaultBranch: null };
  };
  return context === undefined
    ? await run()
    : await context.memo("jj-env", run);
}

function nativePathFor(transport: SshTransport, path: string): string {
  return transport.overSsh === false && process.platform === "win32"
    ? path.replaceAll("/", "\\")
    : path;
}

const INSPECTION_FAILURE_REASONS: Readonly<Record<string, string>> = {
  UNOWNED_REPO:
    "project repository was unavailable or invalid while verifying jj workspace ownership; directory preserved",
  NOT_SECONDARY_JJ:
    "target directory is not an owned secondary jj workspace; directory preserved",
  ROOT_MISMATCH:
    "jj workspace root did not match the target task directory; directory preserved",
  STORE_MISMATCH:
    "jj workspace belongs to a different repository store; directory preserved",
  LIST_FAILED:
    "could not query jj workspace list to verify ownership; directory preserved",
  WS_MISMATCH:
    "jj workspace name is empty, ambiguous, or does not match this task; directory preserved",
  REG_MISMATCH:
    "target repository does not register the expected task workspace at this directory; directory preserved",
  DIFF_FAILED: "could not inspect jj workspace changes; directory preserved",
};

/**
 * Verify target repo ownership, secondary `.jj/repo` store binding, exact workspace name,
 * and absence of non-memory dirty changes before running `jj workspace forget` and `rm -rf`.
 */
async function inspectAndRemoveJjWorkspace(
  transport: SshTransport,
  input: {
    projectPath: string;
    pathExpr: string;
    expectedWsName: string;
    allowMissingAsClean: boolean;
  },
): Promise<
  | { kind: "absent" }
  | { kind: "removed" }
  | { kind: "kept"; reason: string }
  | { kind: "error"; reason: string }
> {
  const wsNameQ = shellQuote(input.expectedWsName);
  const projectQ = shellQuote(input.projectPath);
  const missingAndEmptyBlocks = input.allowMissingAsClean
    ? [
        `if [ ! -e "$wt" ] && [ ! -L "$wt" ]; then`,
        `load_proj_repo || { echo UNOWNED_REPO; exit 0; }`,
        `list_ws`,
        `[ "$ws_has" -eq 1 ] || { echo ABSENT; exit 0; }`,
        `reg_root`,
        `if [ -z "$reg_c" ] || [ -e "$reg_c" ] || [ -L "$reg_c" ]; then echo REG_MISMATCH; exit 0; fi`,
        `rp=$(par "$reg_c" || true); wp=$(par "$wt" || true)`,
        `if [ -z "$rp" ] || [ "$rp" != "$wp" ]; then echo REG_MISMATCH; exit 0; fi`,
        `jjc -R "$proj_root_real" workspace forget "$ws_n" >&2 || { echo LIST_FAILED; exit 0; }`,
        `echo ABSENT; exit 0`,
        `fi`,
        `if [ -L "$wt" ] || [ ! -d "$wt" ]; then echo NOT_SECONDARY_JJ; exit 0; fi`,
        `if [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then`,
        `load_proj_repo || { echo UNOWNED_REPO; exit 0; }`,
        `list_ws`,
        `if [ "$ws_has" -eq 1 ]; then`,
        `reg_root`,
        `rr=$(cd "$reg_c" 2>/dev/null && pwd -P) || { echo REG_MISMATCH; exit 0; }`,
        `wr=$(cd "$wt" 2>/dev/null && pwd -P) || { echo ROOT_MISMATCH; exit 0; }`,
        `[ "$rr" = "$wr" ] || { echo REG_MISMATCH; exit 0; }`,
        `jjc -R "$proj_root_real" workspace forget "$ws_n" >&2 || { echo LIST_FAILED; exit 0; }`,
        `fi`,
        `rmdir "$wt" >&2 || { echo NOT_SECONDARY_JJ; exit 0; }`,
        `echo ABSENT; exit 0`,
        `fi`,
      ]
    : [
        `if [ ! -e "$wt" ] && [ ! -L "$wt" ]; then echo ABSENT; exit 0; fi`,
        `if [ -L "$wt" ] || [ ! -d "$wt" ]; then echo NOT_SECONDARY_JJ; exit 0; fi`,
      ];
  const inspectScript = [
    JJ_SH_HELPERS,
    `ws_n=${wsNameQ}`,
    `proj_dir=${projectQ}`,
    `par() { (cd "$(dirname "$1")" 2>/dev/null && printf '%s/%s' "$(pwd -P)" "$(basename "$1")"); }`,
    `load_proj_repo() {`,
    `cd "$proj_dir" 2>/dev/null || return 1`,
    `command -v jj >/dev/null 2>&1 || return 1`,
    `proj_root=$(jjc root 2>/dev/null | tr -d '\\r') || return 1`,
    `proj_root_real=$(cd "$proj_root" 2>/dev/null && pwd -P) || return 1`,
    `gt=$(git rev-parse --show-toplevel 2>/dev/null | tr -d '\\r' || true)`,
    `if [ -n "$gt" ]; then`,
    `gr=$(cd "$gt" 2>/dev/null && pwd -P || true)`,
    `if [ -n "$gr" ] && [ "$gr" != "$proj_root_real" ]; then case "$gr" in "$proj_root_real"/*) return 1 ;; esac; fi`,
    `fi`,
    `proj_store=$(resolve_jj_store "$proj_root_real") || return 1`,
    `}`,
    `list_ws() {`,
    `all_ws=$(jjc -R "$proj_root_real" workspace list -T 'name ++ "\\n"' 2>/dev/null) || { echo LIST_FAILED; exit 0; }`,
    `printf '%s\\n' "$all_ws" | tr -d '\\r' | grep -qxF -- "$ws_n" && ws_has=1 || ws_has=0`,
    `}`,
    `reg_root() {`,
    `rr_raw=$(jjc -R "$proj_root_real" workspace root --name "$ws_n" 2>/dev/null) || { echo REG_MISMATCH; exit 0; }`,
    `reg_c=$(printf '%s' "$rr_raw" | tr -d '\\r')`,
    `}`,
    `wt=${input.pathExpr}`,
    ...missingAndEmptyBlocks,
    `load_proj_repo || { echo UNOWNED_REPO; exit 0; }`,
    `if [ ! -d "$wt/.jj" ] || [ -L "$wt/.jj" ] || [ ! -f "$wt/.jj/repo" ] || [ -L "$wt/.jj/repo" ]; then echo NOT_SECONDARY_JJ; exit 0; fi`,
    `wt_real=$(cd "$wt" 2>/dev/null && pwd -P) || { echo ROOT_MISMATCH; exit 0; }`,
    `wrr=$(cd "$wt_real" && jjc root 2>/dev/null | tr -d '\\r') || { echo ROOT_MISMATCH; exit 0; }`,
    `wrp=$(cd "$wrr" 2>/dev/null && pwd -P) || { echo ROOT_MISMATCH; exit 0; }`,
    `[ "$wrp" = "$wt_real" ] || { echo ROOT_MISMATCH; exit 0; }`,
    `ws=$(resolve_jj_store "$wt_real") || { echo STORE_MISMATCH; exit 0; }`,
    `[ "$ws" = "$proj_store" ] || { echo STORE_MISMATCH; exit 0; }`,
    `rc=$(jjc -R "$wt_real" workspace list -T 'if(target.current_working_copy(), name ++ "\\n")' 2>/dev/null) || { echo LIST_FAILED; exit 0; }`,
    `cl=$(printf '%s\\n' "$rc" | tr -d '\\r' | sed '/^$/d')`,
    `cc=$(printf '%s\\n' "$cl" | sed '/^$/d' | wc -l | tr -d ' ')`,
    `if [ "$cc" != "1" ] || [ "$cl" != "$ws_n" ]; then echo WS_MISMATCH; exit 0; fi`,
    `list_ws`,
    `[ "$ws_has" -eq 1 ] || { echo REG_MISMATCH; exit 0; }`,
    `reg_root`,
    `rr=$(cd "$reg_c" 2>/dev/null && pwd -P) || { echo REG_MISMATCH; exit 0; }`,
    `[ "$rr" = "$wt_real" ] || { echo REG_MISMATCH; exit 0; }`,
    `rd=$(cd "$wt_real" && jjc diff --name-only 2>/dev/null) || { echo DIFF_FAILED; exit 0; }`,
    `printf 'OK\\n%s\\n%s\\n%s\\n' "$proj_root_real" "$wt_real" "$rd"`,
  ].join("\n");

  const inspected = await transport.run(inspectScript, {
    timeoutMs: JJ_TIMEOUT_MS,
  });
  if (inspected.code !== 0 || inspected.timedOut === true) {
    return {
      kind: "kept",
      reason:
        inspected.stderr.trim() ||
        `could not inspect jj workspace (exit ${inspected.code}${inspected.timedOut ? ", timeout" : ""}); directory preserved`,
    };
  }
  const lines = inspected.stdout.split("\n");
  const tag = (lines[0] ?? "").replace(/\r/g, "").trim();
  if (tag === "ABSENT") return { kind: "absent" };
  if (tag !== "OK") {
    return {
      kind: "kept",
      reason:
        INSPECTION_FAILURE_REASONS[tag] ??
        `jj workspace ownership check failed (${tag || "unknown"}); directory preserved`,
    };
  }
  const projRootReal = (lines[1] ?? "").replace(/\r/g, "").trim();
  const wtReal = (lines[2] ?? "").replace(/\r/g, "").trim();
  if (projRootReal === "" || wtReal === "") {
    return {
      kind: "kept",
      reason:
        "jj workspace ownership check returned incomplete paths; directory preserved",
    };
  }
  const diffFiles = lines
    .slice(3)
    .map((line) => line.replace(/\r/g, "").trim())
    .filter((line) => line !== "");
  const userDirty = diffFiles.filter(
    (file) => !isDiscardableEtaMemoryPath(file),
  );
  if (userDirty.length > 0) {
    return {
      kind: "kept",
      reason: "jj workspace has uncommitted user changes and was preserved",
    };
  }

  // `jj workspace forget` runs strictly before `rm -rf` and must exit 0.
  const removeScript = [
    JJ_SH_CMD,
    `cd ${shellQuote(projRootReal)} || exit 5`,
    `jjc workspace forget ${wsNameQ} >&2 || exit 5`,
    `rm -rf ${shellQuote(wtReal)} >&2 || exit 5`,
    `echo removed`,
  ].join("\n");
  const removed = await transport.run(removeScript, {
    timeoutMs: JJ_TIMEOUT_MS,
  });
  if (removed.code !== 0 || removed.timedOut === true) {
    return {
      kind: "error",
      reason:
        removed.stderr.trim() ||
        `could not remove the jj workspace (exit ${removed.code})`,
    };
  }
  return { kind: "removed" };
}

export const jjAdapter: WorkspaceAdapter = {
  id: "jj",
  kind: "isolated",
  summary: "Isolated Jujutsu (jj) workspace on a dedicated task bookmark",
  prompt: JJ_PROMPT,

  describeWorkingIn({ cwd, branch }) {
    return branch === null
      ? `You work in ${cwd}, a Jujutsu (jj) workspace of the project.`
      : `You work in ${cwd}, an isolated Jujutsu (jj) workspace of the project on bookmark ${branch}. Record your work there with \`jj\` commands; the workspace stays after you finish, for the user to review.`;
  },

  describeDelivering({ branch, again }) {
    return branch !== null
      ? `- Code: describe your revision (\`jj describe -m ...\`), ensure bookmark ${branch} points to your finished commit, push the bookmark (\`jj git push --bookmark ${branch}\`) and open${again ? " or update" : ""} a pull request, and put its URL in the summary. Do not merge unless the task says to. Without a GitHub remote, or when the push fails, push what you can and say exactly where the commits/bookmark are.`
      : "- Code: describe your changes in the Jujutsu workspace and list the revision and changed files in the summary.";
  },

  async detect(transport, projectPath, context) {
    const probe = await probeJjEnvironment(transport, projectPath, context);
    if (probe.state === "ready") {
      return {
        available: true,
        explicitBinding: true,
        defaultBranch: probe.defaultBranch,
      };
    }
    if (probe.state === "no_dir") {
      return {
        available: false,
        reason: `no such directory: ${projectPath}`,
      };
    }
    if (probe.state === "no_cli") {
      return {
        available: false,
        reason: "jj CLI is not installed on this machine",
      };
    }
    if (probe.state === "nested_git") {
      return {
        available: false,
        reason: "nested git repository inside parent jj workspace",
      };
    }
    return {
      available: false,
      reason: "not a jj repository",
    };
  },

  async prepare(transport, input) {
    const branch = input.branch.trim();
    if (branch === "" || branch.startsWith("-")) {
      throw new Error(`invalid jj bookmark name: "${input.branch}"`);
    }
    const base = input.base == null ? "" : validateBaseRef(input.base);
    const hasBase = base !== "";
    const reattach = input.reattach === true;
    const shortId = shortTaskId(input.shortId?.trim() || crypto.randomUUID());
    const jjWsName = jjWorkspaceName(input.projectId, input.number);
    const wsNameQ = shellQuote(jjWsName);
    const verifyBaseJj = hasBase
      ? [
          `jjc log -r ${shellQuote(base)} --no-graph -T 'commit_id' --limit 1 >/dev/null 2>&1 || die 5 ${shellQuote(`invalid reference: ${base}`)}`,
        ]
      : [];
    const createFromBaseJj = [
      `ensure_free_ws`,
      `jjc workspace add "$wt" --name "$ws_n"${hasBase ? ` -r ${shellQuote(base)}` : ""} >&2 || exit 5`,
      `jjc -R "$wt" bookmark create "$resolved" -r @ >&2 || exit 5`,
    ];
    const createLines = reattach
      ? [
          `lb=$(jjc bookmark list -T 'name ++ "\\n"' 2>/dev/null | tr -d '\\r' || true)`,
          `if printf '%s\\n' "$lb" | grep -qxF -- "$candidate"; then`,
          `ensure_free_ws`,
          `jjc workspace add "$wt" --name "$ws_n" -r "$candidate" >&2 || exit 5`,
          `else`,
          ...verifyBaseJj,
          ...createFromBaseJj,
          `fi`,
        ]
      : [
          ...verifyBaseJj,
          `ab=$(jjc bookmark list --all-remotes -T 'name ++ "\\n"' 2>/dev/null | tr -d '\\r' || true)`,
          `taken() { printf '%s\\n' "$ab" | grep -qxF -- "$1"; }`,
          `pick() {`,
          `n=2`,
          `while [ "$n" -le 50 ]; do`,
          `p="$1-$n"; if ! taken "$p"; then found="$p"; return 0; fi; n=$((n + 1))`,
          `done; return 1`,
          `}`,
          `if taken "$resolved"; then`,
          `found=""`,
          `pick "$candidate" || { bp="\${candidate}-${shortId}"; if ! taken "$bp"; then found="$bp"; else pick "$bp" || die 7 "could not find a free bookmark name starting from $candidate"; fi; }`,
          `resolved="$found"`,
          `fi`,
          ...createFromBaseJj,
        ];
    const script = [
      JJ_SH_HELPERS,
      `die() { printf '%s\\n' "$2" >&2; exit "$1"; }`,
      `par() { (cd "$(dirname "$1")" 2>/dev/null && printf '%s/%s' "$(pwd -P)" "$(basename "$1")"); }`,
      `ws_n=${wsNameQ}`,
      `proj_dir=${shellQuote(input.projectPath)}`,
      `cd "$proj_dir" || die 2 "no such directory: $proj_dir"`,
      `command -v jj >/dev/null 2>&1 || die 3 "jj CLI is not installed"`,
      `jj_root=$(jjc root 2>/dev/null | tr -d '\\r') || die 3 "$proj_dir is not a jj repository"`,
      `cur=$(pwd -P)`,
      `root_real=$(cd "$jj_root" && pwd -P)`,
      `gt=$(git rev-parse --show-toplevel 2>/dev/null | tr -d '\\r' || true)`,
      `if [ -n "$gt" ]; then`,
      `gr=$(cd "$gt" 2>/dev/null && pwd -P || true)`,
      `if [ -n "$gr" ] && [ "$gr" != "$root_real" ]; then case "$gr" in "$root_real"/*) die 3 "nested git repository inside jj workspace" ;; esac; fi`,
      `fi`,
      `proj_store=$(resolve_jj_store "$root_real") || die 3 "could not resolve jj store for $proj_dir"`,
      `prefix=\${cur#"$root_real"}`,
      `prefix=\${prefix#/}`,
      `wt=${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
      `candidate=${shellQuote(branch)}`,
      `resolved="$candidate"`,
      `ensure_free_ws() {`,
      `mkdir -p "$(dirname "$wt")" || exit 4`,
      `wa=$(jjc workspace list -T 'name ++ "\\n"' 2>/dev/null) || die 4 "could not list jj workspaces"`,
      `if printf '%s\\n' "$wa" | tr -d '\\r' | grep -qxF -- "$ws_n"; then`,
      `rr=$(jjc workspace root --name "$ws_n" 2>/dev/null) || die 4 "could not verify jj workspace $ws_n"`,
      `rc=$(printf '%s' "$rr" | tr -d '\\r')`,
      `if [ -e "$rc" ] || [ -L "$rc" ]; then die 4 "refusing to replace live jj workspace $ws_n at $rc"; fi`,
      `rp=$(par "$rc" || true); wp=$(par "$wt" || true)`,
      `if [ -z "$rp" ] || [ "$rp" != "$wp" ]; then die 4 "refusing to forget jj workspace $ws_n at $rc"; fi`,
      `jjc workspace forget "$ws_n" >&2 || exit 4`,
      `fi`,
      `}`,
      `if [ -L "$wt" ]; then die 4 "refusing to overwrite symlink: $wt"; fi`,
      `if [ -d "$wt" ]; then`,
      `if [ -d "$wt/.jj" ] && [ ! -L "$wt/.jj" ] && [ -f "$wt/.jj/repo" ] && [ ! -L "$wt/.jj/repo" ]; then`,
      `wr=$(cd "$wt" 2>/dev/null && pwd -P) || die 4 "refusing to reuse unreadable dir: $wt"`,
      `wrr=$(cd "$wr" && jjc root 2>/dev/null | tr -d '\\r') || die 4 "refusing to reuse invalid jj workspace: $wt"`,
      `wrp=$(cd "$wrr" 2>/dev/null && pwd -P) || die 4 "refusing to reuse invalid jj workspace: $wt"`,
      `ws=$(resolve_jj_store "$wr" || true)`,
      `rc=$(jjc -R "$wr" workspace list -T 'if(target.current_working_copy(), name ++ "\\n")' 2>/dev/null) || die 4 "could not verify jj workspace: $wt"`,
      `cl=$(printf '%s\\n' "$rc" | tr -d '\\r' | sed '/^$/d')`,
      `cc=$(printf '%s\\n' "$cl" | sed '/^$/d' | wc -l | tr -d ' ')`,
      `if [ "$wrp" != "$wr" ] || [ "$ws" != "$proj_store" ] || [ "$cc" != "1" ] || [ "$cl" != "$ws_n" ]; then die 4 "refusing to reuse mismatched workspace: $wt"; fi`,
      `bma() { jjc -R "$wr" log -r "$1" --no-graph -T 'local_bookmarks.map(|b| b.name()).join("\\n")' 2>/dev/null | tr -d '\\r' | head -n 1 || true; }`,
      `actual=$(bma @); [ -n "$actual" ] || actual=$(bma @-)`,
      `[ -z "$actual" ] || resolved="$actual"`,
      `elif [ -z "$(ls -A "$wt" 2>/dev/null)" ]; then`,
      `rmdir "$wt" || exit 4`,
      `else`,
      `die 4 "refusing to overwrite non-workspace dir: $wt"`,
      `fi`,
      `fi`,
      `if [ ! -e "$wt" ]; then`,
      ...createLines,
      `fi`,
      `printf '%s\\n%s\\n%s' "$wt" "$resolved" "$prefix"`,
    ].join("\n");
    const result = await transport.run(script, { timeoutMs: JJ_TIMEOUT_MS });
    if (result.code !== 0) {
      throw new Error(
        result.stderr.trim() ||
          `could not make the jj workspace (exit ${result.code})`,
      );
    }
    const [path = "", resolvedBranch = "", prefix = ""] =
      result.stdout.split("\n");
    const cleanPath = path.replace(/\r/g, "");
    if (cleanPath === "") throw new Error("the jj workspace has no path");
    const inside = prefix.replace(/\r/g, "").replace(/\/$/, "");
    const nativePath = nativePathFor(transport, cleanPath);
    const sep =
      transport.overSsh === false && process.platform === "win32" ? "\\" : "/";
    return {
      path: nativePath,
      cwd: inside === "" ? nativePath : `${nativePath}${sep}${inside}`,
      branch: resolvedBranch.replace(/\r/g, "").trim() || branch,
    };
  },

  async undelivered(transport, input): Promise<Undelivered | null> {
    const script = [
      JJ_SH_CMD,
      `cd ${shellQuote(input.path)} 2>/dev/null || exit 3`,
      `command -v jj >/dev/null 2>&1 || exit 3`,
      `jjc root >/dev/null 2>&1 || exit 3`,
      `branch=$(jjc log -r '@' --no-graph -T 'local_bookmarks.map(|b| b.name()).join("\\n")' 2>/dev/null | tr -d '\\r' | head -n 1)`,
      `if [ -z "$branch" ]; then branch=$(jjc log -r '@-' --no-graph -T 'local_bookmarks.map(|b| b.name()).join("\\n")' 2>/dev/null | tr -d '\\r' | head -n 1); fi`,
      `if [ -n "$(jjc git remote list 2>/dev/null | tr -d '\\r')" ]; then`,
      `remote=1`,
      `revset='::@ & mutable() & ~empty() & ~::remote_bookmarks()'`,
      `else`,
      `remote=0`,
      `if [ -n "$branch" ]; then`,
      `revset="::@ & mutable() & ~empty() & ~(::(bookmarks() ~ bookmarks(exact:\\"$branch\\")))"`,
      `else`,
      `revset='::@ & mutable() & ~empty() & ~::bookmarks()'`,
      `fi`,
      `fi`,
      `unpushed=$(jjc log -r "$revset" --no-graph -T 'commit_id ++ "\\n"' 2>/dev/null | tr -d '\\r' | grep -c . || true)`,
      `diff_files=$(jjc diff --name-only 2>/dev/null | tr -d '\\r') || exit 4`,
      `printf '%s\\n%s\\n%s\\n%s\\n' "$branch" "$remote" "$unpushed" "$diff_files"`,
    ].join("\n");
    try {
      const result = await transport.run(script, { timeoutMs: 15_000 });
      if (result.code !== 0 || result.timedOut === true) return null;
      const [rawBranch = "", rawRemote = "", rawUnpushed = "", ...rawDiff] =
        result.stdout.split("\n");
      const branch = rawBranch.replace(/\r/g, "").trim();
      const count = Number(rawUnpushed.replace(/\r/g, "").trim());
      if (!Number.isInteger(count)) return null;
      const rawDiffFiles = rawDiff
        .map((line) => line.replace(/\r/g, "").trim())
        .filter((line) => line !== "");
      const changed = rawDiffFiles.filter(
        (file) => !isDiscardableEtaMemoryPath(file),
      );
      // Jujutsu snapshots `.eta/` files into `@`, making `@` non-empty even when no real edits exist.
      const unpushed =
        rawDiffFiles.length > 0 && changed.length === 0
          ? Math.max(0, count - 1)
          : count;
      return {
        branch: branch === "" ? null : branch,
        changes: changed.length,
        changed: changed.slice(0, 5),
        unpushed,
        hasRemote: rawRemote.replace(/\r/g, "").trim() === "1",
      };
    } catch {
      return null;
    }
  },

  async remove(transport, input) {
    const expectedWsName = expectedJjWorkspaceName(input);
    if (expectedWsName === null) {
      // Fail safe: if the path is gone report absent; otherwise preserve unverified directories.
      const probe = await transport.run(
        `if [ ! -e ${shellQuote(input.path)} ] && [ ! -L ${shellQuote(input.path)} ]; then echo absent; else echo kept; fi`,
        { timeoutMs: 15_000 },
      );
      return probe.stdout.replace(/\r/g, "").trim() === "absent"
        ? "absent"
        : "kept";
    }
    const outcome = await inspectAndRemoveJjWorkspace(transport, {
      projectPath: input.projectPath,
      pathExpr: shellQuote(input.path),
      expectedWsName,
      allowMissingAsClean: false,
    });
    if (outcome.kind === "error") throw new Error(outcome.reason);
    return outcome.kind;
  },

  async cleanupFailedPrepare(transport, input) {
    return await cleanupFailedJjPrepare(transport, {
      projectPath: input.projectPath,
      projectId: input.projectId,
      number: input.number,
      root: input.root,
    });
  },
};

/**
 * Clean up strictly provably owned, clean artifacts left by a failed initial `jj` `prepare` call.
 * Preserves dirty workspaces, non-memory `.eta/` files, mismatched workspace names, foreign repos,
 * and directories whose ownership or `jj` queries fail.
 */
export async function cleanupFailedJjPrepare(
  transport: SshTransport,
  input: {
    projectPath: string;
    projectId: string;
    number: number;
    root: string;
  },
): Promise<{ ok: boolean; reason?: string | undefined }> {
  try {
    const outcome = await inspectAndRemoveJjWorkspace(transport, {
      projectPath: input.projectPath,
      pathExpr: `${input.root}/worktrees/${shellQuote(input.projectId)}/task-${input.number}`,
      expectedWsName: jjWorkspaceName(input.projectId, input.number),
      allowMissingAsClean: true,
    });
    if (outcome.kind === "absent" || outcome.kind === "removed") {
      return { ok: true };
    }
    return { ok: false, reason: outcome.reason };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
