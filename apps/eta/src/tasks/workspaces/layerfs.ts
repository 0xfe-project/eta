import type { SshTransport } from "@eta/ssh";
import type {
  Undelivered,
  WorkspaceAdapter,
  WorkspaceProbeContext,
} from "./types";
import process from "node:process";
import { shellQuote } from "@eta/ssh";
import { shortTaskId, validateBaseRef } from "../branch";

const LAYERFS_TIMEOUT_MS = 60_000;
const DETECT_CALLER = "eta_host_detect";
const MAX_LAYERFS_NAME = 63;

const LAYERFS_NAME_RE = /^[a-z0-9](?:[a-z0-9_.-]*[a-z0-9])?$/;
const LAYERFS_PROJECT_RE =
  /^[a-z0-9][a-z0-9_.-]{0,62}\/[a-z0-9][a-z0-9_.-]{0,62}$/;
const WINDOWS_DEVICE_NAMES = new Set([
  "con",
  "nul",
  "aux",
  "prn",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

export const LAYERFS_PROMPT = [
  "Workspace adapter: `layerfs` (LayerFS v2 CLI).",
  "This directory is a writable LayerFS host mount on a forked task Branch; follow the bundled `develop-in-layerfs` skill for full CLI rules and workflows.",
  "Always pass `--caller <caller>` on every `layerfs` call (except `help` and `--version`), guard writes (`--create` / `--unchanged-since`), check each write's exit status (`|| exit`), and never pass `--force` or remove Stores/Branches.",
  "Save host-mount changes with `layerfs workspace commit` before finishing, prefer a Sandbox (`layerfs workspace exec`) for heavy or parallel builds, and do not unmount Eta's task host mount yourself.",
].join(" ");

interface LayerfsBinding {
  project: string;
  baseBranch: string | null;
  explicitBinding: boolean;
  prefix: string;
}

interface LayerfsWorkspaceRow {
  workspace: string;
  branch?: string;
  project?: string;
  path?: string;
  sandbox?: string;
}

function isValidLayerfsName(name: string): boolean {
  return (
    name.length >= 1 &&
    name.length <= MAX_LAYERFS_NAME &&
    LAYERFS_NAME_RE.test(name) &&
    !WINDOWS_DEVICE_NAMES.has(name)
  );
}

/**
 * Normalize an arbitrary branch string into a valid LayerFS v2 Branch name:
 * 1..63 lowercase `[a-z0-9_.-]`, starting and ending with `[a-z0-9]`, no `/`,
 * not `main`, and not a reserved Windows device name.
 */
export function normalizeLayerfsBranchName(
  raw: string,
  shortId?: string,
): string {
  const fallback = `task-${shortTaskId(shortId?.trim() || "00000000")}`;
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll("/", "-")
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  if (cleaned.length > MAX_LAYERFS_NAME) {
    cleaned = cleaned.slice(0, MAX_LAYERFS_NAME).replace(/[-._]+$/g, "");
  }
  if (
    cleaned === "" ||
    cleaned === "main" ||
    WINDOWS_DEVICE_NAMES.has(cleaned) ||
    !isValidLayerfsName(cleaned)
  ) {
    return fallback;
  }
  return cleaned;
}

function dedupeLayerfsBranch(
  candidate: string,
  taken: ReadonlySet<string>,
  shortId: string,
): string {
  const pick = (base: string, suffix = ""): string => {
    const stemMax = Math.max(1, MAX_LAYERFS_NAME - suffix.length);
    const stem = base.slice(0, stemMax).replace(/[-._]+$/g, "") || "task";
    const full = `${stem}${suffix}`;
    return full === "main" || WINDOWS_DEVICE_NAMES.has(full)
      ? `task-${shortId}`.slice(0, MAX_LAYERFS_NAME)
      : full;
  };
  if (
    !taken.has(candidate) &&
    isValidLayerfsName(candidate) &&
    candidate !== "main"
  ) {
    return candidate;
  }
  for (let i = 2; i <= 50; i += 1) {
    const next = pick(candidate, `-${i}`);
    if (!taken.has(next)) return next;
  }
  const withId = pick(candidate, `-${shortId}`);
  if (!taken.has(withId)) return withId;
  for (let j = 2; j <= 50; j += 1) {
    const next = pick(withId, `-${j}`);
    if (!taken.has(next)) return next;
  }
  throw new Error(
    `could not find a free LayerFS branch name starting from ${candidate}`,
  );
}

/** Stable, valid LayerFS host mount name (`host:eta-task-<n>-<shortId>`). */
export function layerfsMountName(number: number, shortId?: string): string {
  const suffix = shortId?.trim() ? `-${shortTaskId(shortId)}` : "";
  const raw = `eta-task-${number}${suffix}`;
  return raw.slice(0, MAX_LAYERFS_NAME).replace(/[-._]+$/g, "");
}

function callerFor(number?: number): string {
  return number === undefined ? "eta_host" : `eta_task_${number}`;
}

function isEtaPath(path: string): boolean {
  const normalized = path.replaceAll("\\", "/").replace(/^\/+/, "");
  return normalized.split("/").includes(".eta");
}

function normalizeComparePath(path: string): string {
  const forward = path.replaceAll("\\", "/").replace(/\/+$/, "");
  if (process.platform !== "win32") return forward;
  const msysDrive = /^\/([a-z])\/(.*)$/i.exec(forward);
  return msysDrive !== null
    ? `${msysDrive[1]!.toLowerCase()}:/${msysDrive[2]!.toLowerCase()}`
    : forward.toLowerCase();
}

function parseJsonObject(stdout: string): Record<string, unknown> | null {
  const lines = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const parsed: unknown = JSON.parse(lines[i]!);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Keep scanning in case CLI printed a preceding status line.
    }
  }
  return null;
}

function parseBindingText(
  fileName: string,
  content: string,
): { project: string; baseBranch: string | null } | null {
  const trimmed = content.trim();
  if (trimmed === "") return null;
  if (
    fileName.endsWith(".json") ||
    (fileName === ".layerfs" && trimmed.startsWith("{"))
  ) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const project =
        typeof parsed.project === "string" ? parsed.project.trim() : "";
      if (!LAYERFS_PROJECT_RE.test(project)) return null;
      const rawBase =
        typeof parsed.baseBranch === "string"
          ? parsed.baseBranch.trim()
          : typeof parsed.base === "string"
            ? parsed.base.trim()
            : "";
      return { project, baseBranch: rawBase === "" ? null : rawBase };
    } catch {
      return null;
    }
  }
  if (fileName === ".layerfs") {
    for (const rawLine of trimmed.split("\n")) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#")) continue;
      const token = line.split(/\s+/)[0] ?? "";
      if (LAYERFS_PROJECT_RE.test(token)) {
        return { project: token, baseBranch: null };
      }
      break;
    }
    return null;
  }
  // `AGENTS.md` / `CLAUDE.md` `## LayerFS` section with `- Project: <store>/<name>`.
  const section =
    /^##\s+LayerFS[^\S\r\n]*\r?\n([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(
      content,
    )?.[1];
  const body = section ?? "";
  if (body === "") return null;
  const projectMatch =
    /^\s*(?:-\s*)?[Pp]roject:\s*([a-z0-9][a-z0-9_.-]{0,62}\/[a-z0-9][a-z0-9_.-]{0,62})\b/m.exec(
      body,
    );
  if (projectMatch === null) return null;
  const baseMatch =
    /^\s*(?:-\s*)?(?:[Bb]ase|[Bb]ranch):\s*([a-z0-9][a-z0-9_.-]{0,62})\b/m.exec(
      body,
    );
  return {
    project: projectMatch[1]!,
    baseBranch: baseMatch?.[1] ?? null,
  };
}

interface LayerfsBindingProbe {
  hasCli: boolean;
  dirExists: boolean;
  binding: LayerfsBinding | null;
  reason?: string | undefined;
}

async function probeLayerfsBinding(
  transport: SshTransport,
  projectPath: string,
  context?: WorkspaceProbeContext,
): Promise<LayerfsBindingProbe> {
  const run = async (): Promise<LayerfsBindingProbe> => {
    const script = [
      `if ! command -v layerfs >/dev/null 2>&1; then printf 'NO_CLI\\n'; exit 0; fi`,
      `target=${shellQuote(projectPath)}`,
      `if [ ! -d "$target" ]; then printf 'NO_DIR\\n'; exit 0; fi`,
      `root=$(cd "$target" && pwd -P)`,
      `cur="$root"`,
      `rel=""`,
      `found=""`,
      `while true; do`,
      `  for candidate in .layerfs .layerfs.json .eta/layerfs.json AGENTS.md CLAUDE.md; do`,
      `    if [ -f "$cur/$candidate" ]; then`,
      `      if [ "$candidate" = "AGENTS.md" ] || [ "$candidate" = "CLAUDE.md" ]; then`,
      `        if grep -q '^## LayerFS' "$cur/$candidate" 2>/dev/null; then`,
      `          found="$candidate"`,
      `          break`,
      `        fi`,
      `      else`,
      `        found="$candidate"`,
      `        break`,
      `      fi`,
      `    fi`,
      `  done`,
      `  if [ -n "$found" ]; then break; fi`,
      `  parent=$(dirname "$cur")`,
      `  if [ "$parent" = "$cur" ]; then break; fi`,
      `  base=$(basename "$cur")`,
      `  if [ -z "$rel" ]; then rel="$base"; else rel="$base/$rel"; fi`,
      `  cur="$parent"`,
      `done`,
      `if [ -n "$found" ]; then`,
      `  printf 'BINDING\\n%s\\n%s\\n%s\\n' "$found" "$rel" "$(basename "$root")"`,
      `  cat "$cur/$found"`,
      `else`,
      `  printf 'UNBOUND\\n%s\\n' "$(basename "$root")"`,
      `fi`,
    ].join("\n");
    const result = await transport.run(script, { timeoutMs: 15_000 });
    if (result.timedOut === true) {
      throw new Error(result.stderr.trim() || "the machine did not answer");
    }
    if (result.code !== 0) {
      return {
        hasCli: false,
        dirExists: true,
        binding: null,
        reason: result.stderr.trim() || "layerfs probe failed",
      };
    }
    const lines = result.stdout.split("\n");
    const tag = lines[0]?.trim() ?? "";
    if (tag === "NO_CLI") {
      return {
        hasCli: false,
        dirExists: true,
        binding: null,
        reason: "layerfs CLI is not installed on this machine",
      };
    }
    if (tag === "NO_DIR") {
      return {
        hasCli: true,
        dirExists: false,
        binding: null,
        reason: `no such directory: ${projectPath}`,
      };
    }
    let candidateProject: string | null = null;
    let baseBranch: string | null = null;
    let explicitBinding = false;
    let prefix = "";
    let dirBase = (lines[1] ?? "").trim();
    if (tag === "BINDING") {
      const fileName = lines[1]?.trim() ?? "";
      prefix = (lines[2] ?? "").trim().replace(/^\/+|\/+$/g, "");
      dirBase = (lines[3] ?? "").trim();
      const body = lines.slice(4).join("\n");
      const parsed = parseBindingText(fileName, body);
      if (parsed !== null) {
        candidateProject = parsed.project;
        baseBranch = parsed.baseBranch;
        explicitBinding = true;
      }
    }
    if (candidateProject === null) {
      const normalizedBase = normalizeLayerfsBranchName(dirBase, "00000000");
      const listRes = await transport.run(
        `layerfs project list --caller ${DETECT_CALLER} --limit 1000 --json`,
        { timeoutMs: 15_000 },
      );
      if (listRes.code !== 0 || listRes.timedOut === true) {
        return {
          hasCli: true,
          dirExists: true,
          binding: null,
          reason:
            "no LayerFS project binding found (add .layerfs or .eta/layerfs.json, or run layerfs project init)",
        };
      }
      const listed = parseJsonObject(listRes.stdout);
      const items = Array.isArray(listed?.items)
        ? (listed.items as Record<string, unknown>[])
        : [];
      const matches = items
        .map((item) => ({
          project: typeof item.project === "string" ? item.project : "",
          state: typeof item.state === "string" ? item.state : "ready",
        }))
        .filter((item) => {
          if (!LAYERFS_PROJECT_RE.test(item.project)) return false;
          const name = item.project.split("/")[1] ?? "";
          return (
            name === dirBase.toLowerCase() ||
            (normalizedBase !== "" && name === normalizedBase)
          );
        });
      if (matches.length === 0) {
        return {
          hasCli: true,
          dirExists: true,
          binding: null,
          reason:
            "no LayerFS project binding found for this directory (add .layerfs or .eta/layerfs.json, or import into a LayerFS store)",
        };
      }
      if (matches.length > 1) {
        return {
          hasCli: true,
          dirExists: true,
          binding: null,
          reason: `multiple LayerFS projects match "${dirBase}" (${matches.map((m) => m.project).join(", ")}); add .layerfs to disambiguate`,
        };
      }
      candidateProject = matches[0]!.project;
    }

    const getRes = await transport.run(
      `layerfs project get --caller ${DETECT_CALLER} ${shellQuote(candidateProject)} --json`,
      { timeoutMs: 15_000 },
    );
    if (getRes.code !== 0 || getRes.timedOut === true) {
      return {
        hasCli: true,
        dirExists: true,
        binding: null,
        reason:
          getRes.stderr.trim() ||
          `LayerFS project "${candidateProject}" is not reachable`,
      };
    }
    const info = parseJsonObject(getRes.stdout);
    const state = typeof info?.state === "string" ? info.state : "unknown";
    if (state !== "ready") {
      return {
        hasCli: true,
        dirExists: true,
        binding: null,
        reason: `LayerFS project "${candidateProject}" is ${state}`,
      };
    }
    return {
      hasCli: true,
      dirExists: true,
      binding: {
        project: candidateProject,
        baseBranch,
        explicitBinding,
        prefix,
      },
    };
  };
  return context === undefined
    ? await run()
    : await context.memo("layerfs", run);
}

async function listHostWorkspaces(
  transport: SshTransport,
  caller: string,
): Promise<LayerfsWorkspaceRow[]> {
  const result = await transport.run(
    `layerfs workspace list --caller ${shellQuote(caller)} --sandbox host --limit 1000 --detail --json`,
    { timeoutMs: 15_000 },
  );
  if (result.code !== 0 || result.timedOut === true) return [];
  const parsed = parseJsonObject(result.stdout);
  if (!Array.isArray(parsed?.items)) return [];
  return parsed.items.filter(
    (item): item is LayerfsWorkspaceRow =>
      typeof item === "object" &&
      item !== null &&
      typeof (item as LayerfsWorkspaceRow).workspace === "string",
  );
}

async function resolveMountPath(
  transport: SshTransport,
  root: string,
  projectId: string,
  number: number,
): Promise<string> {
  const res = await transport.run(
    `printf '%s' ${root}/worktrees/${shellQuote(projectId)}/task-${number}`,
    { timeoutMs: 15_000 },
  );
  if (res.code !== 0 || res.stdout.trim() === "") {
    throw new Error(
      res.stderr.trim() || "could not resolve LayerFS workspace mount path",
    );
  }
  return res.stdout.trim();
}

async function listProjectBranches(
  transport: SshTransport,
  caller: string,
  project: string,
): Promise<Set<string>> {
  const taken = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const cursorArg =
      cursor === undefined ? "" : ` --cursor ${shellQuote(cursor)}`;
    const res = await transport.run(
      `layerfs branch list --caller ${shellQuote(caller)} ${shellQuote(project)} --limit 1000${cursorArg} --json`,
      { timeoutMs: 15_000 },
    );
    if (res.code !== 0 || res.timedOut === true) break;
    const parsed = parseJsonObject(res.stdout);
    const items = Array.isArray(parsed?.items)
      ? (parsed.items as Record<string, unknown>[])
      : [];
    for (const item of items) {
      if (typeof item.branch === "string") taken.add(item.branch);
    }
    const next =
      typeof parsed?.next_cursor === "string" && parsed.next_cursor !== ""
        ? parsed.next_cursor
        : undefined;
    if (next === undefined) break;
    cursor = next;
  }
  return taken;
}

function nativePathFor(transport: SshTransport, path: string): string {
  return transport.overSsh === false && process.platform === "win32"
    ? path.replaceAll("/", "\\")
    : path;
}

function findMatchingMount(
  mounts: readonly LayerfsWorkspaceRow[],
  targetPath: string,
  wsName?: string,
): LayerfsWorkspaceRow | undefined {
  const expectedHandle = wsName === undefined ? undefined : `host:${wsName}`;
  const normalizedTarget = normalizeComparePath(targetPath);
  return mounts.find(
    (row) =>
      (expectedHandle !== undefined && row.workspace === expectedHandle) ||
      (row.path !== undefined &&
        normalizeComparePath(row.path) === normalizedTarget),
  );
}

export const layerfsAdapter: WorkspaceAdapter = {
  id: "layerfs",
  kind: "isolated",
  summary: "Ephemeral LayerFS v2 branch fork and writable host workspace mount",
  prompt: LAYERFS_PROMPT,
  skillSubdir: "layerfs",
  skillName: "develop-in-layerfs",

  normalizeBranch(branch, shortId) {
    return normalizeLayerfsBranchName(branch, shortId);
  },

  describeWorkingIn({ cwd, branch }) {
    return branch === null
      ? `You work in ${cwd}, a LayerFS workspace mount.`
      : `You work in ${cwd}, a writable LayerFS host workspace mounted on branch ${branch}. Follow the bundled \`develop-in-layerfs\` skill (always pass \`--caller\`). Commit overlay edits with \`layerfs workspace commit\` before finishing; Eta cleans up the mount once the task finishes.`;
  },

  describeDelivering({ branch, again }) {
    return branch !== null
      ? `- Code: commit your LayerFS workspace overlay (\`layerfs workspace commit --caller <caller> <ws> -m '<msg>'\`) on branch ${branch}, verify \`layerfs commit diff --caller <caller> <project> ${branch} --from main\`, and either publish to \`main\` (\`layerfs branch publish --expected <main_head>\`) when there is no Git upstream or push and open a pull request when backed by a Git upstream.${again ? " Update the existing branch/PR and note it in the summary." : ""} Do not pass \`--force\` or merge unless the task says to.`
      : "- Code: commit your LayerFS workspace changes and list the changed paths in the summary.";
  },

  async detect(transport, projectPath, context) {
    const probe = await probeLayerfsBinding(transport, projectPath, context);
    if (!probe.binding) {
      return {
        available: false,
        reason: probe.reason ?? "layerfs is not available for this project",
      };
    }
    return {
      available: true,
      defaultBranch: probe.binding.baseBranch ?? "main",
      explicitBinding: probe.binding.explicitBinding,
      metadata: { layerfsProject: probe.binding.project },
    };
  },

  async prepare(transport, input) {
    const probe = await probeLayerfsBinding(transport, input.projectPath);
    if (!probe.binding) {
      throw new Error(
        probe.reason ??
          `${input.projectPath} is not bound to a ready LayerFS project`,
      );
    }
    const { project, baseBranch, prefix } = probe.binding;
    const caller = callerFor(input.number);
    const shortId = shortTaskId(input.shortId?.trim() || crypto.randomUUID());
    const wsName = layerfsMountName(input.number, shortId);
    const wt = await resolveMountPath(
      transport,
      input.root,
      input.projectId,
      input.number,
    );
    const nativeRoot = nativePathFor(transport, wt);
    const inside = prefix.replace(/^\/+|\/+$/g, "");
    const cwd =
      inside === ""
        ? nativeRoot
        : `${nativeRoot}${transport.overSsh === false && process.platform === "win32" ? "\\" : "/"}${inside}`;

    const mounts = await listHostWorkspaces(transport, caller);
    const existing = findMatchingMount(mounts, wt, wsName);
    if (existing !== undefined) {
      const checkDir = await transport.run(`[ -d ${shellQuote(wt)} ]`, {
        timeoutMs: 10_000,
      });
      if (checkDir.code === 0) {
        return {
          path: nativeRoot,
          cwd,
          branch:
            existing.branch ||
            normalizeLayerfsBranchName(input.branch, shortId),
        };
      }
    }

    const candidate = normalizeLayerfsBranchName(input.branch, shortId);
    let resolved = candidate;
    let needsFork = true;

    if (input.reattach === true) {
      const branchCheck = await transport.run(
        `layerfs branch get --caller ${shellQuote(caller)} ${shellQuote(project)} ${shellQuote(candidate)} --json`,
        { timeoutMs: 15_000 },
      );
      if (branchCheck.code === 0) {
        needsFork = false;
      }
    }

    if (needsFork) {
      const taken = await listProjectBranches(transport, caller, project);
      resolved = dedupeLayerfsBranch(candidate, taken, shortId);
      const rawBase = input.base == null ? "" : validateBaseRef(input.base);
      let fromBranch = baseBranch ?? "main";
      let atCommit: string | undefined;
      if (rawBase !== "") {
        if (/^[0-9a-f]{8,64}$/i.test(rawBase)) {
          atCommit = rawBase;
        } else {
          const normalizedBase =
            rawBase === "main"
              ? "main"
              : normalizeLayerfsBranchName(rawBase, shortId);
          const hasExact = taken.has(rawBase);
          const hasNormalized = taken.has(normalizedBase);
          if (hasExact) fromBranch = rawBase;
          else if (hasNormalized) fromBranch = normalizedBase;
          else
            throw new Error(
              `invalid LayerFS base reference "${rawBase}" in project ${project}`,
            );
        }
      }
      const forkCmd = [
        `layerfs branch fork`,
        `--caller ${shellQuote(caller)}`,
        shellQuote(project),
        shellQuote(resolved),
        shellQuote(fromBranch),
        ...(atCommit === undefined ? [] : [`--at ${shellQuote(atCommit)}`]),
        `--json`,
      ].join(" ");
      const forkRes = await transport.run(forkCmd, {
        timeoutMs: LAYERFS_TIMEOUT_MS,
      });
      if (forkRes.code !== 0) {
        throw new Error(
          forkRes.stderr.trim() ||
            `could not fork LayerFS branch "${resolved}" (exit ${forkRes.code})`,
        );
      }
    }

    const mkdirRes = await transport.run(`mkdir -p ${shellQuote(wt)}`, {
      timeoutMs: 15_000,
    });
    if (mkdirRes.code !== 0) {
      throw new Error(
        mkdirRes.stderr.trim() ||
          `could not create LayerFS mount directory ${wt}`,
      );
    }

    const mountCmd = [
      `layerfs workspace mount`,
      `--caller ${shellQuote(caller)}`,
      shellQuote(project),
      shellQuote(resolved),
      `--host`,
      `--path ${shellQuote(wt)}`,
      `--name ${shellQuote(wsName)}`,
      `--json`,
    ].join(" ");
    const mountRes = await transport.run(mountCmd, {
      timeoutMs: LAYERFS_TIMEOUT_MS,
    });
    if (mountRes.code !== 0) {
      throw new Error(
        mountRes.stderr.trim() ||
          `could not mount LayerFS workspace "${wsName}" (exit ${mountRes.code})`,
      );
    }
    return { path: nativeRoot, cwd, branch: resolved };
  },

  async undelivered(transport, input): Promise<Undelivered | null> {
    try {
      const caller = callerFor(input.number);
      const wsName =
        input.number === undefined
          ? undefined
          : layerfsMountName(input.number, input.shortId);
      const mounts = await listHostWorkspaces(transport, caller);
      const mount = findMatchingMount(mounts, input.path, wsName);
      if (mount === undefined) return null;

      const statusRes = await transport.run(
        `layerfs workspace status --caller ${shellQuote(caller)} ${shellQuote(mount.workspace)} --json`,
        { timeoutMs: 15_000 },
      );
      if (statusRes.code !== 0 || statusRes.timedOut === true) return null;
      const status = parseJsonObject(statusRes.stdout);
      const rawChanges = Array.isArray(status?.changes)
        ? (status.changes as Record<string, unknown>[])
        : [];
      const changed = rawChanges
        .map((entry) => (typeof entry.path === "string" ? entry.path : ""))
        .filter((file) => file !== "" && !isEtaPath(file))
        .map((file) => file.replace(/^\/+/, ""));

      const branch =
        mount.branch ?? (input.branch?.trim() ? input.branch.trim() : null);
      let project = mount.project;
      if (project === undefined) {
        const probe = await probeLayerfsBinding(transport, input.projectPath);
        project = probe.binding?.project;
      }

      let unpushed = 0;
      if (project !== undefined && branch !== null && branch !== "main") {
        const diffRes = await transport.run(
          `layerfs commit diff --caller ${shellQuote(caller)} ${shellQuote(project)} ${shellQuote(branch)} --from main --json`,
          { timeoutMs: 15_000 },
        );
        if (diffRes.code === 0 && diffRes.timedOut !== true) {
          const diff = parseJsonObject(diffRes.stdout);
          const diffItems = Array.isArray(diff?.items)
            ? diff.items
            : Array.isArray(diff?.changes)
              ? diff.changes
              : [];
          if (diffItems.length > 0) {
            const listRes = await transport.run(
              `layerfs commit list --caller ${shellQuote(caller)} ${shellQuote(project)} ${shellQuote(branch)} --limit 100 --json`,
              { timeoutMs: 15_000 },
            );
            const listed =
              listRes.code === 0 ? parseJsonObject(listRes.stdout) : null;
            const commits = Array.isArray(listed?.items)
              ? listed.items.length
              : 0;
            unpushed = Math.max(1, commits);
          }
        }
      }

      return {
        branch,
        changes: changed.length,
        changed: changed.slice(0, 5),
        unpushed,
        hasRemote: true,
      };
    } catch {
      return null;
    }
  },

  async remove(transport, input) {
    const caller = callerFor(input.number);
    const wsName =
      input.number === undefined
        ? undefined
        : layerfsMountName(input.number, input.shortId);
    const mounts = await listHostWorkspaces(transport, caller);
    const mount = findMatchingMount(mounts, input.path, wsName);
    if (mount === undefined) {
      const check = await transport.run(
        `if [ ! -d ${shellQuote(input.path)} ]; then echo absent; elif [ -z "$(ls -A ${shellQuote(input.path)} 2>/dev/null)" ]; then rmdir ${shellQuote(input.path)} 2>/dev/null || true; echo absent; else echo kept; fi`,
        { timeoutMs: 15_000 },
      );
      return check.stdout.trim() === "kept" ? "kept" : "absent";
    }

    const statusRes = await transport.run(
      `layerfs workspace status --caller ${shellQuote(caller)} ${shellQuote(mount.workspace)} --json`,
      { timeoutMs: 15_000 },
    );
    if (statusRes.code !== 0 || statusRes.timedOut === true) {
      throw new Error(
        statusRes.stderr.trim() ||
          `could not inspect LayerFS workspace "${mount.workspace}"`,
      );
    }
    const status = parseJsonObject(statusRes.stdout);
    const rawChanges = Array.isArray(status?.changes)
      ? (status.changes as Record<string, unknown>[])
      : [];
    const nonEta = rawChanges.filter(
      (entry) => typeof entry.path === "string" && !isEtaPath(entry.path),
    );
    if (
      nonEta.length > 0 ||
      (status?.partial === true && rawChanges.length === 0)
    ) {
      return "kept";
    }
    const discardFlag = rawChanges.length > 0 ? " --discard" : "";
    const unmountRes = await transport.run(
      `layerfs workspace unmount --caller ${shellQuote(caller)} ${shellQuote(mount.workspace)}${discardFlag}`,
      { timeoutMs: LAYERFS_TIMEOUT_MS },
    );
    if (unmountRes.code !== 0) {
      throw new Error(
        unmountRes.stderr.trim() ||
          `could not unmount LayerFS workspace "${mount.workspace}" (exit ${unmountRes.code})`,
      );
    }
    await transport.run(`rmdir ${shellQuote(input.path)} 2>/dev/null || true`, {
      timeoutMs: 10_000,
    });
    return "removed";
  },
};

/**
 * Clean up strictly provably owned, clean LayerFS mounts or empty mount stubs left by a failed
 * initial `prepare` call. Preserves dirty overlays and non-empty directories.
 */
export async function cleanupFailedLayerfsPrepare(
  transport: SshTransport,
  input: {
    projectId: string;
    number: number;
    shortId: string;
    root: string;
  },
): Promise<{ ok: boolean; reason?: string | undefined }> {
  try {
    const caller = callerFor(input.number);
    const wsName = layerfsMountName(input.number, input.shortId);
    const wt = await resolveMountPath(
      transport,
      input.root,
      input.projectId,
      input.number,
    );
    const mounts = await listHostWorkspaces(transport, caller);
    const mount = findMatchingMount(mounts, wt, wsName);
    if (mount !== undefined) {
      const statusRes = await transport.run(
        `layerfs workspace status --caller ${shellQuote(caller)} ${shellQuote(mount.workspace)} --json`,
        { timeoutMs: 15_000 },
      );
      if (statusRes.code !== 0 || statusRes.timedOut === true) {
        return {
          ok: false,
          reason:
            statusRes.stderr.trim() ||
            `could not inspect LayerFS workspace "${mount.workspace}"`,
        };
      }
      const status = parseJsonObject(statusRes.stdout);
      const rawChanges = Array.isArray(status?.changes)
        ? (status.changes as Record<string, unknown>[])
        : [];
      const nonEta = rawChanges.filter(
        (entry) => typeof entry.path === "string" && !isEtaPath(entry.path),
      );
      if (
        nonEta.length > 0 ||
        (status?.partial === true && rawChanges.length === 0)
      ) {
        return {
          ok: false,
          reason: "LayerFS mount has uncommitted changes and was preserved",
        };
      }
      const discardFlag = rawChanges.length > 0 ? " --discard" : "";
      const unmountRes = await transport.run(
        `layerfs workspace unmount --caller ${shellQuote(caller)} ${shellQuote(mount.workspace)}${discardFlag}`,
        { timeoutMs: LAYERFS_TIMEOUT_MS },
      );
      if (unmountRes.code !== 0) {
        return {
          ok: false,
          reason:
            unmountRes.stderr.trim() ||
            `could not unmount LayerFS workspace "${mount.workspace}" (exit ${unmountRes.code})`,
        };
      }
    }
    const dirCheck = await transport.run(
      `if [ ! -e ${shellQuote(wt)} ]; then echo CLEAN; elif [ -d ${shellQuote(wt)} ] && [ -z "$(ls -A ${shellQuote(wt)} 2>/dev/null)" ]; then rmdir ${shellQuote(wt)} && echo CLEAN || echo FAIL; else echo PARTIAL; fi`,
      { timeoutMs: 10_000 },
    );
    const tag = dirCheck.stdout.trim();
    if (tag === "CLEAN") return { ok: true };
    if (tag === "PARTIAL") {
      return {
        ok: false,
        reason:
          "partially created workspace directory is non-empty and was preserved",
      };
    }
    return {
      ok: false,
      reason:
        dirCheck.stderr.trim() ||
        "could not remove empty LayerFS mount directory",
    };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}
