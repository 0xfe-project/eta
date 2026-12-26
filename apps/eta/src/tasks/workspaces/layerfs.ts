import type { SshResult, SshTransport } from "@eta/ssh";
import type { WorkspaceAdapter, WorkspacePrepareEffects } from "./types";
import process from "node:process";
import { shellQuote } from "@eta/ssh";
import { shortTaskId, validateBaseRef } from "../branch";

const LAYERFS_PROJECT_RE =
  /^[a-z0-9][a-z0-9_.-]{0,62}\/[a-z0-9][a-z0-9_.-]{0,62}$/;
const probeOptions = { timeoutMs: 15_000 };
const writeOptions = { timeoutMs: 60_000 };

export const LAYERFS_PROMPT =
  "Eta already mounted your writable LayerFS task branch. Edit here and follow `develop-in-layerfs` to reuse dependencies, save and verify your work. Leave the host mount to Eta.";

export function normalizeLayerfsBranchName(
  raw: string,
  shortId?: string,
): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._]+/, "")
    .slice(0, 63)
    .replace(/[-._]+$/, "");
  return !name || /^(?:main|con|nul|aux|prn|com[1-9]|lpt[1-9])$/.test(name)
    ? `task-${shortTaskId(shortId ?? "")}`
    : name;
}

export function layerfsMountName(number: number, shortId: string): string {
  return `eta-task-${number}-${shortTaskId(shortId)}`;
}

function identity({
  number,
  shortId,
}: {
  number?: number | undefined;
  shortId?: string | undefined;
}) {
  if (number === undefined || !shortId?.trim())
    throw new Error("Missing LayerFS task identity");
  const name = layerfsMountName(number, shortId);
  return {
    caller: `eta_task_${number}`,
    name,
    workspace: `host:${name}`,
    shortId,
  };
}

function parseJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

function checked(result: SshResult, action: string): string {
  if (result.timedOut || result.aborted)
    throw new Error(`${action} did not complete`);
  if (result.code !== 0) {
    const { error, message } = parseJson(result.stderr);
    if (error === "Dirty") throw new Error("uncommitted changes");
    if (error === "Busy") throw new Error("workspace is busy");
    if (error && !message) throw new Error(`${action} failed (${error})`);
    throw new Error(
      typeof message === "string"
        ? message
        : result.stderr.trim().split("\n")[0] ||
            `${action} failed (exit ${result.code})`,
    );
  }
  return result.stdout;
}

interface Binding {
  project: string;
  baseBranch?: string | undefined;
  prefix: string;
}

// setup.md section 6 records live in the project's guide. A record only in the Store
// can't identify an unrelated local directory, even one with the same name.
async function readBinding(
  transport: SshTransport,
  projectPath: string,
): Promise<Binding> {
  const result = await transport.run(
    `
    command -v layerfs >/dev/null 2>&1 || { echo "LayerFS CLI unavailable" >&2; exit 1; }
    cd -P ${shellQuote(projectPath)} || exit 1
    prefix=""
    while :; do
      for file in .layerfs .layerfs.json .eta/layerfs.json AGENTS.md CLAUDE.md; do
        [ -f "$file" ] || continue
        case "$file" in
          *.md) grep -Eq '^##[[:space:]]+LayerFS[[:space:]]*$' "$file" || continue ;;
        esac
        printf '%s\\n%s\\n' "$file" "$prefix"
        cat "$file"
        exit $?
      done
      here=$(pwd -P)
      prefix="\${here##*/}\${prefix:+/$prefix}"
      cd -P .. || exit 1
      [ "$(pwd -P)" != "$here" ] || break
    done
  `,
    probeOptions,
  );
  const [file, prefix, ...lines] = checked(
    result,
    "LayerFS binding lookup",
  ).split("\n");
  const text = lines.join("\n").trim();
  let project: unknown;
  let base: unknown;
  if (file?.endsWith(".md")) {
    const section =
      text.split(/^##[ \t]+LayerFS[ \t]*\r?$/m)[1]?.split(/^##\s/m)[0] ?? "";
    project = /^\s*(?:-\s*)?Project:\s*`?([^\s`]+)/im.exec(section)?.[1];
    base = /^\s*(?:-\s*)?(?:Base|Branch):\s*`?([^\s`]+)/im.exec(section)?.[1];
  } else if (file === ".layerfs" && !text.startsWith("{")) {
    project = lines
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("#"))
      ?.split(/\s/)[0];
  } else {
    const json = parseJson(text);
    project = json.project;
    base = json.baseBranch ?? json.base;
  }
  if (typeof project !== "string" || !LAYERFS_PROJECT_RE.test(project.trim())) {
    throw new Error(
      "No LayerFS project binding here. Set .layerfs to the existing store/project or record it under ## LayerFS in AGENTS.md.",
    );
  }
  return {
    project: project.trim(),
    baseBranch: typeof base === "string" ? base.trim() || undefined : undefined,
    prefix: prefix ?? "",
  };
}

interface TaskPath {
  root: string;
  projectId: string;
  number: number;
}

// Git's sh may report the Windows temp directory as /tmp, losing its drive.
function mountPwd(transport: SshTransport) {
  return !transport.overSsh && process.platform === "win32"
    ? "pwd -W"
    : "pwd -P";
}

async function mountPath(
  transport: SshTransport,
  { root, projectId, number }: TaskPath,
) {
  const result = await transport.run(
    `dir=${root}/worktrees/${shellQuote(projectId)}/task-${number}
    if [ -L "$dir" ]; then echo "Unexpected symlink at $dir" >&2; exit 1; fi
    if [ -d "$dir" ]; then cd -P "$dir" && ${mountPwd(transport)}; else printf '%s' "$dir"; fi`,
    probeOptions,
  );
  const path = checked(result, "LayerFS mount path lookup").trim();
  if (!path) throw new Error("Missing LayerFS mount path");
  return path;
}

function nativePath(transport: SshTransport, path: string): string {
  return !transport.overSsh && process.platform === "win32"
    ? path.replaceAll("/", "\\")
    : path;
}

function comparable(path: string): string {
  if (process.platform !== "win32") return path;
  return path
    .replaceAll("\\", "/")
    .toLowerCase()
    .replace(/^\/([a-z])\//, "$1:/");
}

interface Mount {
  workspace: string;
  caller: string;
  project: string;
  branch: string;
  path: string;
}

// Only the task's host mount can be reused or released. Refuse an incomplete
// answer instead of scanning other callers' workspaces.
async function findMount(
  transport: SshTransport,
  task: ReturnType<typeof identity>,
  path: string,
) {
  const { caller, workspace } = task;
  const result = await transport.run(
    `layerfs workspace list --caller ${caller} --by ${caller} --sandbox host --detail --json`,
    probeOptions,
  );
  const list = parseJson(checked(result, "LayerFS workspace list"));
  if (
    !Array.isArray(list.items) ||
    list.items.some((row) => !row?.workspace || !row.path) ||
    list.partial ||
    list.next_cursor ||
    (list.not_listed != null &&
      (!Array.isArray(list.not_listed) || list.not_listed.length))
  ) {
    throw new Error("Incomplete LayerFS workspace list");
  }
  const matches = (list.items as Mount[]).filter(
    (row) =>
      row.workspace === workspace || comparable(row.path) === comparable(path),
  );
  if (!matches.length) return undefined;
  const mount = matches[0]!;
  if (
    matches.length !== 1 ||
    mount.workspace !== workspace ||
    mount.caller !== caller ||
    comparable(mount.path) !== comparable(path)
  ) {
    throw new Error(`Cannot verify LayerFS mount ${workspace} at ${path}`);
  }
  return mount;
}

function verifyMount(
  mount: Mount,
  project: string,
  branch: string | null | undefined,
) {
  if (!project || mount.project !== project)
    throw new Error(`Cannot verify project of ${mount.workspace}`);
  if (!branch || mount.branch !== branch)
    throw new Error(`Cannot verify branch of ${mount.workspace}`);
}

async function fork(
  transport: SshTransport,
  task: ReturnType<typeof identity>,
  project: string,
  candidate: string,
  base: string,
  effects: WorkspacePrepareEffects,
) {
  const from = /^[0-9a-f]{8,66}$/i.test(base)
    ? `--at ${shellQuote(base)}`
    : shellQuote(
        base === "main" ? base : normalizeLayerfsBranchName(base, task.shortId),
      );
  // The Store arbitrates name collisions atomically. No branch inventory.
  const alternative = `${candidate.slice(0, 54).replace(/[-._]+$/, "")}-${shortTaskId(task.shortId)}`;
  for (const branch of [candidate, alternative]) {
    effects.layerfsFork = { project, branch, completed: false };
    const result = await transport.run(
      `layerfs branch fork --caller ${task.caller} ${shellQuote(project)} ${shellQuote(branch)} ${from} --json`,
      writeOptions,
    );
    if (result.code === 125 && parseJson(result.stderr).error === "Exists") {
      effects.layerfsFork = undefined;
      continue;
    }
    checked(result, "LayerFS branch fork");
    effects.layerfsFork.completed = true;
    return branch;
  }
  throw new Error(
    `LayerFS branches ${candidate} and ${alternative} already exist`,
  );
}

async function release(
  transport: SshTransport,
  task: ReturnType<typeof identity>,
  path: string,
  expected?: { project: string; branch: string | null | undefined },
): Promise<"removed" | "absent"> {
  const mount = await findMount(transport, task, path);
  if (mount) {
    if (!expected)
      throw new Error(`Preserved pre-existing LayerFS mount ${task.workspace}`);
    verifyMount(mount, expected.project, expected.branch);
    // Ordinary unmount checks for dirty and busy workspaces in the daemon.
    checked(
      await transport.run(
        `layerfs workspace unmount --caller ${task.caller} ${task.workspace} --json`,
        writeOptions,
      ),
      task.workspace,
    );
  }
  const dir = shellQuote(path);
  const result = await transport.run(
    `[ ! -e ${dir} ] || rmdir ${dir}`,
    probeOptions,
  );
  checked(result, "Remove empty LayerFS mount directory");
  return mount ? "removed" : "absent";
}

export const layerfsAdapter: WorkspaceAdapter = {
  id: "layerfs",
  kind: "isolated",
  summary: "LayerFS task branch with a writable host mount",
  prompt: LAYERFS_PROMPT,
  skillSubdir: "layerfs",
  skillName: "develop-in-layerfs",
  normalizeBranch: normalizeLayerfsBranchName,

  describeWorkingIn({ cwd, branch }) {
    return `Work in ${cwd} on LayerFS branch ${branch}.`;
  },

  describeDelivering() {
    return "- Code: save and verify the task branch. Follow the project and task permissions for delivery. Link the authorized PR or attach the reviewed patch as a task artifact and report the LayerFS commit. Publish to main only with explicit authorization.";
  },

  async detect(transport, projectPath) {
    try {
      const { project, baseBranch } = await readBinding(transport, projectPath);
      const result = await transport.run(
        `layerfs project get --caller eta_host_detect ${shellQuote(project)} --json`,
        probeOptions,
      );
      const { state } = parseJson(checked(result, "LayerFS project get"));
      if (state !== "ready")
        return {
          available: false,
          reason: `LayerFS project ${project} is ${state ?? "unavailable"}`,
        };
      return {
        available: true,
        explicitBinding: true,
        defaultBranch: baseBranch ?? "main",
        metadata: { layerfsProject: project },
      };
    } catch (error) {
      return { available: false, reason: (error as Error).message };
    }
  },

  async prepare(transport, input) {
    const task = identity(input);
    const { project, baseBranch, prefix } = await readBinding(
      transport,
      input.projectPath,
    );
    const effects = input.effects ?? {};
    let path = await mountPath(transport, input);
    let branch = normalizeLayerfsBranchName(input.branch, input.shortId);
    const existing = await findMount(transport, task, path);
    if (existing) {
      verifyMount(existing, project, branch);
      checked(
        await transport.run(`test -d ${shellQuote(path)}`, probeOptions),
        `Find ${task.workspace} directory`,
      );
    } else {
      if (!input.reattach) {
        const base = validateBaseRef(input.base ?? "") || baseBranch || "main";
        branch = await fork(transport, task, project, branch, base, effects);
      }
      // LayerFS reports the physical path (the Eta data directory may be a symlink).
      const dir = shellQuote(path);
      path = checked(
        await transport.run(
          `mkdir -p ${dir} && cd -P ${dir} && ${mountPwd(transport)}`,
          probeOptions,
        ),
        "Create LayerFS mount directory",
      ).trim();
      effects.layerfsMount = { project, branch };
      checked(
        await transport.run(
          `layerfs workspace mount --caller ${task.caller} ${shellQuote(project)} ${shellQuote(branch)} --host --path ${shellQuote(path)} --name ${task.name} --json`,
          writeOptions,
        ),
        `Mount ${task.workspace}`,
      );
    }
    return {
      path: nativePath(transport, path),
      cwd: nativePath(transport, prefix ? `${path}/${prefix}` : path),
      branch,
      context: `In each shell, run \`export LAYERFS_CALLER=${task.caller} project=${project} branch=${branch} ws=${task.workspace}\`.`,
    };
  },

  async undelivered(transport, input) {
    // LayerFS commits do not imply an unpushed Git branch.
    const task = identity(input);
    const mount = await findMount(transport, task, input.path);
    if (!mount) return null;
    const result = await transport.run(
      `layerfs workspace status --caller ${task.caller} ${task.workspace} --json`,
      probeOptions,
    );
    const status = parseJson(checked(result, "LayerFS workspace status"));
    if (!Array.isArray(status.changes)) return null;
    const paths = status.changes.map((entry) => entry.path.replace(/^\//, ""));
    return {
      branch: mount.branch,
      changes:
        typeof status.changes_count === "number"
          ? status.changes_count
          : paths.length,
      changed: paths.slice(0, 5),
      unpushed: 0,
      hasRemote: false,
    };
  },

  async remove(transport, input) {
    const { project } = await readBinding(transport, input.projectPath);
    return release(transport, identity(input), input.path, {
      project,
      branch: input.branch,
    });
  },

  cleanupFailedPrepare: cleanupFailedLayerfsPrepare,

  async checkSwitchResidue(transport, input) {
    try {
      const task = identity(input);
      const mount = await findMount(
        transport,
        task,
        await mountPath(transport, input),
      );
      return mount
        ? {
            hasResidue: true,
            reason: `LayerFS mount ${task.workspace} still exists`,
          }
        : { hasResidue: false };
    } catch (error) {
      return { hasResidue: true, reason: (error as Error).message };
    }
  },
};

export async function cleanupFailedLayerfsPrepare(
  transport: SshTransport,
  input: TaskPath & {
    shortId: string;
    effects?: WorkspacePrepareEffects | undefined;
  },
): Promise<{ ok: boolean; reason?: string }> {
  const fork = input.effects?.layerfsFork;
  const reasons: string[] = [];
  try {
    const task = identity(input);
    await release(
      transport,
      task,
      await mountPath(transport, input),
      input.effects?.layerfsMount,
    );
    if (fork && !fork.completed) {
      const result = await transport.run(
        `layerfs branch get --caller ${task.caller} ${shellQuote(fork.project)} ${shellQuote(fork.branch)} --json`,
        probeOptions,
      );
      if (result.code === 125 && parseJson(result.stderr).error === "NotFound")
        return { ok: true };
    }
  } catch (error) {
    reasons.push((error as Error).message);
  }
  if (fork)
    reasons.push(
      `LayerFS branch ${fork.project} ${fork.branch} ${fork.completed ? "was already forked and preserved" : "could not be confirmed absent"}`,
    );
  return reasons.length
    ? { ok: false, reason: reasons.join(". ") }
    : { ok: true };
}
