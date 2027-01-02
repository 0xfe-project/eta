import type { TaskChanges } from "@eta/client-contracts";
import type { SshTransport } from "@eta/ssh";
import type { WorkspaceChangesInput } from "./types";
import { Buffer } from "node:buffer";
import { shellQuote } from "@eta/ssh";

const maxBytes = 128 * 1024;
const maxFiles = 500;
const diff = "git diff --no-ext-diff --no-textconv --no-color --no-renames";

// Git's -z records already end in NUL. Send completion on stderr so a failed
// producer cannot look like a clean listing when sh returns the last pipe status.
// Limit bytes before SSH and use base64url through the text-only transport.
async function read(
  transport: SshTransport,
  root: string,
  shared: boolean,
  script: string,
) {
  const result = await transport.run(
    `cd ${shellQuote(root)} || exit 1
export GIT_OPTIONAL_LOCKS=0
[ "$(git rev-parse --is-inside-work-tree)" = true ] || exit 2
${shared ? "" : "[ -e .git ] || exit 1"}
(
${script}
printf '\\000ok\\000' >&2
) | head -c ${maxBytes + 1} | base64 | tr '+/' '-_'`,
    { timeoutMs: 15_000 },
  );
  if (result.code === 2)
    throw new Error("Changes are unavailable outside a Git working tree");
  const bytes = Buffer.from(result.stdout, "base64url");
  const truncated = bytes.length > maxBytes;
  // head may close the pipe before a large diff finishes.
  if (result.code !== 0 || (!truncated && !result.stderr.includes("\0ok\0")))
    throw new Error("Could not read Git changes in this workspace");
  let text: string | null = null;
  try {
    // A truncated preview can end partway through a valid character.
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, maxBytes),
      { stream: truncated },
    );
  } catch {
    // Never substitute replacement characters in a path or a code review.
  }
  return { text, truncated };
}

export async function gitChanges(
  transport: SshTransport,
  {
    root,
    startRevision,
    path,
    status: selectedStatus,
    shared = false,
  }: WorkspaceChangesInput & { shared?: boolean },
): Promise<TaskChanges> {
  // Limit shared subdirectory projects to that directory. Dedicated checkouts must still
  // be worktree roots, even if a parent of the now-missing checkout is itself a Git repo.
  const listing = await read(
    transport,
    root,
    shared,
    `
base=${startRevision ? shellQuote(startRevision) : "$(git rev-parse --verify -q HEAD)"}
printf '%s\\000' "$base"
[ -n "$base" ] || base=$(git hash-object -t tree --stdin </dev/null) || exit 1
${diff} --relative --name-status -z "$base" -- . || exit 1
printf '\\000'
git ls-files --others --exclude-standard -z -- . || exit 1`,
  );

  if (!listing.text) throw new Error("Could not decode Git file list");
  const fields = listing.text.split("\0");
  const base = fields[0] || null;
  const files: TaskChanges["files"] = [];
  let untracked = false;
  for (let i = 1; i < fields.length - 1 && files.length <= maxFiles; i++) {
    if (fields[i] === "") {
      untracked = true;
      continue;
    }
    const status = untracked ? "?" : fields[i++]!;
    if (i < fields.length - 1) files.push({ status, path: fields[i]! });
  }
  const changes: TaskChanges = {
    scope: shared ? "workspace" : startRevision ? "task" : "unrecorded",
    base,
    files: files.slice(0, maxFiles),
    truncated: listing.truncated || files.length > maxFiles,
  };
  if (path === undefined) return changes;
  // Staging can change ? to A while the viewer is open. Only follow a unique
  // path in a complete list. A staged deletion can have an untracked replacement.
  const matches = changes.files.filter((f) => f.path === path);
  const file =
    matches.length === 1 && !changes.truncated
      ? matches[0]
      : matches.find(
          (f) => selectedStatus === undefined || f.status === selectedStatus,
        );
  // Untracked nested repositories appear as directories, not files.
  if (!file || file.path.endsWith("/")) return changes;
  const name = shellQuote(`./${file.path}`);
  // Even a literal Git path matches descendants after a file/directory swap.
  const exact = shellQuote(`:(literal)${file.path}`);
  const children = shellQuote(`:(exclude,literal)${file.path}/`);
  const patch = await read(
    transport,
    root,
    shared,
    file.status === "?"
      ? `if [ -f ${name} ] || [ -L ${name} ]; then
MSYS2_ARG_CONV_EXCL=/dev/null ${diff} --no-index -- /dev/null ${name} || [ "$?" -eq 1 ] || exit 1
fi`
      : `base=${base ? shellQuote(base) : "$(git hash-object -t tree --stdin </dev/null)"}
${diff} --relative "$base" -- ${exact} ${children} || exit 1`,
  );
  // A concurrent revert can leave a successful, empty diff after the listing.
  if (patch.text === "") return changes;
  return { ...changes, patch: { path: file.path, ...patch } };
}
