import type { SshTransport } from "@eta/ssh";
import type { Request } from "./support/models";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { captainSessionTools } from "../src/captain/tools";
import { ConversationStore } from "../src/conversations/store";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import {
  taskSessionTools,
  WORKSPACE_PARAMETER_DESCRIPTION,
} from "../src/tasks/tools";
import { createWorkspaceInfoTool } from "../src/tasks/workspace-info";
import {
  createDefaultWorkspaceRegistry,
  defaultWorkspaceRegistry,
  GIT_TWIG_PROMPT,
  GIT_WORKTREE_PROMPT,
  gitTwigAdapter,
  JJ_PROMPT,
  jjAdapter,
  LAYERFS_PROMPT,
  layerfsAdapter,
  layerfsMountName,
  LOCAL_PROMPT,
  normalizeLayerfsBranchName,
} from "../src/tasks/workspaces";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const baseTransport = new LocalTransport();
const hasRealGitTwig =
  Bun.which("git-twig", { PATH: process.env.PATH ?? "" }) !== null;
const hasRealLayerfs =
  Bun.which("layerfs", { PATH: process.env.PATH ?? "" }) !== null;
const isWin = process.platform === "win32";
const timeout = isWin ? 60_000 : undefined;

const sh = async (cmd: string, transport: SshTransport = baseTransport) => {
  const res = await transport.run(cmd, { timeoutMs: 30_000 });
  if (res.code !== 0) throw new Error(res.stderr || `exit ${res.code}`);
  return res.stdout;
};

function posixPathForShell(dirPath: string): string {
  if (process.platform !== "win32") return dirPath;
  const normalized = dirPath.replaceAll("\\", "/");
  const drive = /^([a-z]):\/(.*)$/i.exec(normalized);
  return drive !== null
    ? `/${drive[1]!.toLowerCase()}/${drive[2]!}`
    : normalized;
}

function withBinPath(
  binDir: string,
  inner: SshTransport = baseTransport,
): SshTransport {
  const shellBinDir = posixPathForShell(binDir);
  return {
    overSsh: inner.overSsh,
    home: inner.home,
    async run(command, options) {
      return await inner.run(
        `export PATH=${shellQuote(shellBinDir)}:"$PATH"\n${command}`,
        options,
      );
    },
    async close() {},
  };
}

async function writeGitTwigShim(
  binDir: string,
  logPath: string,
): Promise<void> {
  await mkdir(binDir, { recursive: true });
  const script = `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> ${shellQuote(logPath.replaceAll("\\", "/"))}
cmd="\${1:-}"
shift || true
case "$cmd" in
  new)
    exec git worktree add "$@"
    ;;
  remove)
    exec git worktree remove "$@"
    ;;
  list)
    exec git worktree list "$@"
    ;;
  --version)
    echo "git-twig 0.6.0-shim"
    ;;
  *)
    exec git worktree "$cmd" "$@"
    ;;
esac
`;
  const path = join(binDir, "git-twig");
  await writeFile(path, script, "utf8");
  await chmod(path, 0o755);
}

/**
 * Stateful executable shim implementing the LayerFS v2 CLI surface used by `layerfsAdapter`.
 * Keeps projects, branches, commits, mounts, and overlay changes inside `stateDir`.
 */
async function writeLayerfsShim(
  binDir: string,
  stateDir: string,
  logPath: string,
): Promise<void> {
  await mkdir(binDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  const scriptPath = join(binDir, "layerfs");
  const script = `#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const STATE_FILE = ${JSON.stringify(join(stateDir, "state.json"))};
const LOG_FILE = ${JSON.stringify(logPath)};

const rawArgs = process.argv.slice(2);
appendFileSync(LOG_FILE, rawArgs.join(" ") + "\\n");

function load() {
  if (!existsSync(STATE_FILE)) {
    return { projects: {}, branches: {}, commits: {}, mounts: {}, statuses: {}, diffs: {} };
  }
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}
function save(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

if (rawArgs[0] === "--version") {
  console.log(JSON.stringify({ version: "2.0.0-shim", commit: "deadbeef", dirty: false, features: [] }));
  process.exit(0);
}

// Parse --caller and strip known options (LayerFS accepts flags before or after positionals).
let caller = "";
let json = false;
let detail = false;
let host = false;
let discard = false;
let mountPath = "";
let mountName = "";
let sandbox = "";
let at = "";
let from = "main";
let limit = 100;
const pos = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const a = rawArgs[i];
  if (a === "--caller") { caller = rawArgs[++i] ?? ""; continue; }
  if (a === "--json") { json = true; continue; }
  if (a === "--detail") { detail = true; continue; }
  if (a === "--host") { host = true; continue; }
  if (a === "--discard") { discard = true; continue; }
  if (a === "--path") { mountPath = rawArgs[++i] ?? ""; continue; }
  if (a === "--name") { mountName = rawArgs[++i] ?? ""; continue; }
  if (a === "--sandbox") { sandbox = rawArgs[++i] ?? ""; continue; }
  if (a === "--at") { at = rawArgs[++i] ?? ""; continue; }
  if (a === "--from") { from = rawArgs[++i] ?? "main"; continue; }
  if (a === "--limit") { limit = Number(rawArgs[++i] ?? "100"); continue; }
  if (a === "--cursor") { i += 1; continue; }
  if (a === "-m" || a === "--message") { i += 1; continue; }
  pos.push(a);
}

const family = pos[0];
const call = pos[1];
if (!caller && family !== "help") {
  console.error("error: --caller is required on every layerfs call");
  process.exit(2);
}

const state = load();

if (family === "project" && call === "list") {
  const items = Object.entries(state.projects).map(([project, info]) => ({
    project,
    state: info.state ?? "ready",
  }));
  console.log(JSON.stringify({ items }));
  process.exit(0);
}

if (family === "project" && call === "get") {
  const project = pos[2];
  const info = state.projects[project];
  if (!info) {
    console.error("NotFound: no such project " + project);
    process.exit(125);
  }
  console.log(JSON.stringify({ store: project.split("/")[0], state: info.state ?? "ready", commit: info.commit ?? "11111111" }));
  process.exit(0);
}

if (family === "branch" && call === "list") {
  const project = pos[2];
  const map = state.branches[project] ?? { main: "11111111" };
  const items = Object.entries(map).map(([branch, commit]) => ({ branch, commit }));
  console.log(JSON.stringify({ items }));
  process.exit(0);
}

if (family === "branch" && call === "get") {
  const project = pos[2];
  const branch = pos[3];
  const commit = state.branches[project]?.[branch];
  if (!commit) {
    console.error("NotFound: no such branch " + branch);
    process.exit(125);
  }
  console.log(JSON.stringify({ commit }));
  process.exit(0);
}

if (family === "branch" && call === "fork") {
  const project = pos[2];
  const branch = pos[3];
  const fromBranch = pos[4] ?? "main";
  state.branches[project] ??= { main: "11111111" };
  if (state.branches[project][branch]) {
    console.error("Exists: branch already exists");
    process.exit(125);
  }
  if (!at && !state.branches[project][fromBranch]) {
    console.error("NotFound: no such base branch " + fromBranch);
    process.exit(125);
  }
  const commit = at || state.branches[project][fromBranch];
  state.branches[project][branch] = commit;
  save(state);
  console.log(JSON.stringify({ commit }));
  process.exit(0);
}

if (family === "workspace" && call === "list") {
  const items = Object.values(state.mounts)
    .filter((m) => !sandbox || m.sandbox === sandbox)
    .map((m) => detail ? m : { workspace: m.workspace, branch: m.branch });
  console.log(JSON.stringify({ items }));
  process.exit(0);
}

if (family === "workspace" && call === "mount") {
  const project = pos[2];
  const branch = pos[3];
  if (!host || !mountPath || !mountName) {
    console.error("InvalidInput: expected --host --path --name");
    process.exit(2);
  }
  if (!existsSync(mountPath) || readdirSync(mountPath).length > 0) {
    console.error("InvalidInput: mount path must be an existing empty directory");
    process.exit(125);
  }
  const ws = "host:" + mountName;
  state.mounts[ws] = { workspace: ws, sandbox: "host", project, branch, path: mountPath };
  save(state);
  console.log(JSON.stringify({ workspace: ws, path: mountPath }));
  process.exit(0);
}

if (family === "workspace" && call === "status") {
  const ws = pos[2];
  if (!state.mounts[ws]) {
    console.error("NotFound: no such workspace " + ws);
    process.exit(125);
  }
  const changes = state.statuses[ws] ?? [];
  console.log(JSON.stringify({ changes }));
  process.exit(0);
}

if (family === "workspace" && call === "unmount") {
  const ws = pos[2];
  if (!state.mounts[ws]) {
    console.error("NotFound: no such workspace " + ws);
    process.exit(125);
  }
  const changes = state.statuses[ws] ?? [];
  if (changes.length > 0 && !discard) {
    console.error("Dirty: uncommitted changes");
    process.exit(125);
  }
  delete state.mounts[ws];
  delete state.statuses[ws];
  save(state);
  console.log(JSON.stringify({ ok: true }));
  process.exit(0);
}

if (family === "commit" && call === "diff") {
  const project = pos[2];
  const ref = pos[3];
  const key = project + ":" + ref + ":" + from;
  console.log(JSON.stringify({ items: state.diffs[key] ?? [] }));
  process.exit(0);
}

if (family === "commit" && call === "list") {
  const project = pos[2];
  const ref = pos[3];
  const key = project + ":" + ref;
  console.log(JSON.stringify({ items: state.commits[key] ?? [] }));
  process.exit(0);
}

console.error("Unsupported shim command: " + rawArgs.join(" "));
process.exit(2);
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
}

let dir: string;
const openDbs: ReturnType<typeof openDatabase>[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-ws-adapters-"));
});

afterEach(async () => {
  for (const db of openDbs.splice(0)) db.close();
  await rm(dir, { recursive: true, force: true });
});

async function initGitRepo(repoDir: string): Promise<void> {
  await mkdir(repoDir, { recursive: true });
  await sh(
    `cd ${shellQuote(repoDir)} && git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init`,
  );
}

function seedStores(projectPath: string) {
  const db = openDatabase(":memory:");
  openDbs.push(db);
  applyMigrations(db, loadMigrations());
  const machines = new MachineStore(db);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const machine = machines.ensurePrimary({
    name: "desk",
    home: dir,
    os: process.platform,
  });
  const project = projects.create({
    machineId: machine.id,
    path: projectPath,
    name: "Demo",
  });
  const group = conversations.create({
    projectId: project.id,
    kind: "group",
    name: "Dev",
    agentIds: [],
  });
  return { db, machines, projects, conversations, machine, project, group };
}

describe("workspaceAdapter registry and extensibility", () => {
  it("registers a custom VCS adapter without changing core code", async () => {
    const repoDir = join(dir, "custom-vcs-repo");
    await mkdir(join(repoDir, ".custom-vcs"), { recursive: true });

    const registry = createDefaultWorkspaceRegistry();
    registry.register({
      id: "custom-vcs",
      kind: "isolated",
      summary: "Custom VCS isolated workspace",
      prompt: "Use custom-vcs commands.",
      async detect(_transport, path) {
        return existsSync(join(path, ".custom-vcs"))
          ? { available: true, defaultBranch: "main", explicitBinding: true }
          : { available: false, reason: "not a custom-vcs repo" };
      },
      async prepare(_transport, input) {
        return {
          path: join(dir, "custom-wt", `task-${input.number}`),
          cwd: join(dir, "custom-wt", `task-${input.number}`),
          branch: input.branch,
        };
      },
      async undelivered() {
        return null;
      },
      async remove() {
        return "removed";
      },
    });

    const inspected = await registry.inspect(baseTransport, repoDir);
    expect(inspected.recommended).toBe("custom-vcs");
    expect(inspected.adapters.map((a) => a.id)).toEqual([
      "git-twig",
      "git-worktree",
      "layerfs",
      "jj",
      "local",
      "custom-vcs",
    ]);

    await expect(
      registry.resolveSelection(baseTransport, repoDir, "auto"),
    ).resolves.toEqual({ mode: "worktree", adapter: "custom-vcs" });
    await expect(
      registry.resolveSelection(baseTransport, repoDir, "worktree"),
    ).resolves.toEqual({ mode: "worktree", adapter: "custom-vcs" });
    await expect(
      registry.resolveSelection(baseTransport, repoDir, "custom-vcs"),
    ).resolves.toEqual({ mode: "worktree", adapter: "custom-vcs" });
    await expect(
      registry.resolveSelection(baseTransport, repoDir, "local"),
    ).resolves.toEqual({ mode: "local", adapter: "local" });
    await expect(
      registry.resolveSelection(baseTransport, repoDir, "no-such-adapter"),
    ).rejects.toThrow(/unknown workspace adapter "no-such-adapter"/);
  });

  it("handles offline transport gracefully for auto/worktree/explicit selection", async () => {
    const offline: SshTransport = {
      overSsh: false,
      home: dir,
      async run() {
        return { code: 127, stdout: "", stderr: "offline" };
      },
      async close() {},
    };
    await expect(
      defaultWorkspaceRegistry.resolveSelection(offline, dir, undefined),
    ).resolves.toEqual({ mode: "worktree", adapter: null });
    await expect(
      defaultWorkspaceRegistry.resolveSelection(offline, dir, "worktree"),
    ).resolves.toEqual({ mode: "worktree", adapter: null });
    await expect(
      defaultWorkspaceRegistry.resolveSelection(offline, dir, "git-twig"),
    ).resolves.toEqual({ mode: "worktree", adapter: "git-twig" });
  });
});

describe("git-twig adapter", () => {
  it(
    "detects, recommends, creates (--no-track -b), deduplicates, checks undelivered, removes clean only, and reattaches",
    async () => {
      const repoDir = join(dir, "twig-repo");
      const subDir = join(repoDir, "packages", "app");
      const binDir = join(dir, "twig-bin");
      const dataDir = join(dir, "twig-data");
      const logPath = join(dir, "twig.log");
      await initGitRepo(repoDir);
      await mkdir(subDir, { recursive: true });
      await writeGitTwigShim(binDir, logPath);

      const transport = withBinPath(binDir);
      const inspected = await defaultWorkspaceRegistry.inspect(
        transport,
        subDir,
      );
      expect(inspected.recommended).toBe("git-twig");
      expect(inspected.defaultBranch).toBe("main");
      expect(
        inspected.adapters.find((a) => a.id === "git-twig")?.available,
      ).toBe(true);

      const first = await gitTwigAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: "proj",
        number: 1,
        branch: "feat/cow",
        root: shellQuote(dataDir),
        base: "main",
      });
      expect(existsSync(first.path)).toBe(true);
      expect(first.cwd.replaceAll("\\", "/")).toMatch(/\/packages\/app$/);
      expect(first.branch).toBe("feat/cow");

      // Idempotent reuse of an already materialized worktree.
      const reused = await gitTwigAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: "proj",
        number: 1,
        branch: "feat/cow",
        root: shellQuote(dataDir),
      });
      expect(reused.path).toBe(first.path);
      expect(reused.branch).toBe("feat/cow");

      // Taken branch deduplicates to `-2`.
      const second = await gitTwigAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "proj",
        number: 2,
        branch: "feat/cow",
        root: shellQuote(dataDir),
      });
      expect(second.branch).toBe("feat/cow-2");

      // `.eta/` memory file is ignored; dirty real file is reported and kept on remove.
      await mkdir(join(first.path, ".eta"), { recursive: true });
      await writeFile(join(first.path, ".eta", "MEMORY.md"), "# mem");
      expect(
        await gitTwigAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: first.path,
        }),
      ).toMatchObject({ branch: "feat/cow", changes: 0, unpushed: 0 });

      await writeFile(join(first.path, "wip.txt"), "dirty");
      expect(
        await gitTwigAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: first.path,
        }),
      ).toMatchObject({
        branch: "feat/cow",
        changes: 1,
        changed: ["wip.txt"],
      });
      expect(
        await gitTwigAdapter.remove(transport, {
          projectPath: repoDir,
          path: first.path,
        }),
      ).toBe("kept");

      // Clean worktree (removing `.eta` and `wip.txt`) is removed via `git twig remove` and reattached from existing branch.
      await rm(join(first.path, "wip.txt"));
      await rm(join(first.path, ".eta"), { recursive: true, force: true });
      expect(
        await gitTwigAdapter.remove(transport, {
          projectPath: repoDir,
          path: first.path,
        }),
      ).toBe("removed");
      expect(existsSync(first.path)).toBe(false);

      const reattached = await gitTwigAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "proj",
        number: 1,
        branch: "feat/cow",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(existsSync(reattached.path)).toBe(true);
      expect(reattached.branch).toBe("feat/cow");

      const calls = (await readFile(logPath, "utf8")).trim().split(/\r?\n/);
      expect(
        calls.some((line) => line.startsWith("new --no-track -b feat/cow ")),
      ).toBe(true);
      expect(
        calls.some((line) => line.startsWith("new --no-track -b feat/cow-2 ")),
      ).toBe(true);
      expect(calls.some((line) => line.startsWith("remove "))).toBe(true);
      expect(
        calls.some(
          (line) =>
            line.startsWith("new ") &&
            !line.includes(" -b ") &&
            line.endsWith(" feat/cow"),
        ),
      ).toBe(true);
      expect(
        await gitTwigAdapter.remove(transport, {
          projectPath: repoDir,
          path: join(dir, "missing"),
        }),
      ).toBe("absent");
    },
    timeout,
  );
});

describe("layerfs adapter", () => {
  it("normalizes LayerFS branch names safely", () => {
    expect(normalizeLayerfsBranchName("feat/oauth-pkce", "abcd1234")).toBe(
      "feat-oauth-pkce",
    );
    expect(normalizeLayerfsBranchName("main", "abcd1234")).toBe(
      "task-abcd1234",
    );
    expect(normalizeLayerfsBranchName("aux", "abcd1234")).toBe("task-abcd1234");
    expect(normalizeLayerfsBranchName("con", "abcd1234")).toBe("task-abcd1234");
    const long = normalizeLayerfsBranchName(`feat/${"a".repeat(80)}`, "1234");
    expect(long.length).toBeLessThanOrEqual(63);
    expect(long).toMatch(/^[a-z0-9].*[a-z0-9]$/);
    expect(layerfsMountName(42, "deadbeef")).toBe("eta-task-42-deadbeef");
  });

  it(
    "detects bindings (.layerfs, .eta/layerfs.json, AGENTS.md, project list) and reports unbound dirs",
    async () => {
      const binDir = join(dir, "lfs-bin");
      const stateDir = join(dir, "lfs-state");
      const logPath = join(dir, "lfs.log");
      await writeLayerfsShim(binDir, stateDir, logPath);
      await writeFile(
        join(stateDir, "state.json"),
        JSON.stringify({
          projects: {
            "lab/web": { state: "ready", commit: "11111111" },
            "lab/api": { state: "ready", commit: "22222222" },
          },
          branches: {
            "lab/web": { main: "11111111" },
            "lab/api": { main: "22222222" },
          },
          commits: {},
          mounts: {},
          statuses: {},
          diffs: {},
        }),
      );
      const transport = withBinPath(binDir);

      // 1. `.layerfs` file binding takes precedence over git in `auto`.
      const dotDir = join(dir, "dot-repo");
      await initGitRepo(dotDir);
      await writeFile(join(dotDir, ".layerfs"), "lab/web\n");
      const dotInspected = await defaultWorkspaceRegistry.inspect(
        transport,
        dotDir,
      );
      expect(dotInspected.recommended).toBe("layerfs");
      expect(dotInspected.metadata).toEqual({ layerfsProject: "lab/web" });

      // 2. `.eta/layerfs.json` with custom baseBranch.
      const jsonDir = join(dir, "json-repo");
      await mkdir(join(jsonDir, ".eta"), { recursive: true });
      await writeFile(
        join(jsonDir, ".eta", "layerfs.json"),
        JSON.stringify({ project: "lab/api", baseBranch: "main" }),
      );
      expect(await layerfsAdapter.detect(transport, jsonDir)).toMatchObject({
        available: true,
        explicitBinding: true,
        defaultBranch: "main",
        metadata: { layerfsProject: "lab/api" },
      });

      // 3. `AGENTS.md` `## LayerFS` section.
      const agentsDir = join(dir, "agents-repo");
      await mkdir(agentsDir, { recursive: true });
      await writeFile(
        join(agentsDir, "AGENTS.md"),
        "# Guide\n\n## LayerFS\n- Project: lab/web\n- Sandbox: work\n\n## Other\n",
      );
      expect(await layerfsAdapter.detect(transport, agentsDir)).toMatchObject({
        available: true,
        explicitBinding: true,
        metadata: { layerfsProject: "lab/web" },
      });

      // 4. Unbound directory matching unique project basename via `layerfs project list`.
      const namedDir = join(dir, "web");
      await mkdir(namedDir, { recursive: true });
      expect(await layerfsAdapter.detect(transport, namedDir)).toMatchObject({
        available: true,
        explicitBinding: false,
        metadata: { layerfsProject: "lab/web" },
      });

      // 5. Completely unbound directory reports unavailable with a clear reason.
      const otherDir = join(dir, "unmapped");
      await mkdir(otherDir, { recursive: true });
      const missing = await layerfsAdapter.detect(transport, otherDir);
      expect(missing.available).toBe(false);
      expect(missing.reason).toMatch(/no LayerFS project binding/i);
    },
    timeout,
  );

  it(
    "runs full fork -> host mount -> undelivered -> clean unmount -> reattach contract with --caller",
    async () => {
      const binDir = join(dir, "lfs-bin");
      const stateDir = join(dir, "lfs-state");
      const logPath = join(dir, "lfs.log");
      const repoDir = join(dir, "lfs-proj");
      const subDir = join(repoDir, "pkg");
      const dataDir = join(dir, "lfs-data");
      await mkdir(subDir, { recursive: true });
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");
      await writeLayerfsShim(binDir, stateDir, logPath);

      const stateFile = join(stateDir, "state.json");
      await writeFile(
        stateFile,
        JSON.stringify({
          projects: { "lab/web": { state: "ready", commit: "aaaaaaaa" } },
          branches: { "lab/web": { main: "aaaaaaaa" } },
          commits: {},
          mounts: {},
          statuses: {},
          diffs: {},
        }),
      );
      const transport = withBinPath(binDir);

      const first = await layerfsAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: "p1",
        number: 11,
        branch: "feat/layerfs-flow",
        shortId: "cafe1234",
        root: shellQuote(dataDir),
      });
      expect(first.branch).toBe("feat-layerfs-flow");
      expect(existsSync(first.path)).toBe(true);
      expect(first.cwd.replaceAll("\\", "/")).toMatch(/\/pkg$/);

      // Idempotent reuse keeps the same mount.
      const reused = await layerfsAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: "p1",
        number: 11,
        branch: "feat/layerfs-flow",
        shortId: "cafe1234",
        root: shellQuote(dataDir),
      });
      expect(reused.path).toBe(first.path);

      // Dirty overlay (non-.eta) is reported by undelivered and kept on remove.
      const ws = `host:${layerfsMountName(11, "cafe1234")}`;
      const state = JSON.parse(readFileSync(stateFile, "utf8"));
      state.statuses[ws] = [
        { path: "/.eta/MEMORY.md", change: "modified" },
        { path: "/src/app.ts", change: "modified" },
      ];
      state.diffs["lab/web:feat-layerfs-flow:main"] = [{ path: "/src/app.ts" }];
      state.commits["lab/web:feat-layerfs-flow"] = [{ commit: "bbbbbbbb" }];
      await writeFile(stateFile, JSON.stringify(state));

      expect(
        await layerfsAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: first.path,
          number: 11,
          shortId: "cafe1234",
          branch: first.branch,
        }),
      ).toEqual({
        branch: "feat-layerfs-flow",
        changes: 1,
        changed: ["src/app.ts"],
        unpushed: 1,
        hasRemote: true,
      });
      expect(
        await layerfsAdapter.remove(transport, {
          projectPath: repoDir,
          path: first.path,
          number: 11,
          shortId: "cafe1234",
          branch: first.branch,
        }),
      ).toBe("kept");

      // Only `.eta/` left in overlay: unmount passes `--discard` and cleans empty mount dir.
      state.statuses[ws] = [{ path: "/.eta/MEMORY.md", change: "modified" }];
      state.diffs["lab/web:feat-layerfs-flow:main"] = [];
      await writeFile(stateFile, JSON.stringify(state));
      expect(
        await layerfsAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: first.path,
          number: 11,
          shortId: "cafe1234",
          branch: first.branch,
        }),
      ).toMatchObject({ changes: 0, unpushed: 0 });
      expect(
        await layerfsAdapter.remove(transport, {
          projectPath: repoDir,
          path: first.path,
          number: 11,
          shortId: "cafe1234",
          branch: first.branch,
        }),
      ).toBe("removed");
      expect(existsSync(first.path)).toBe(false);

      // Reattach reuses the existing branch without issuing a second `branch fork`.
      const logBefore = await readFile(logPath, "utf8");
      const forksBefore = logBefore
        .split("\n")
        .filter((line) => line.startsWith("branch fork ")).length;
      const reattached = await layerfsAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 11,
        branch: "feat/layerfs-flow",
        shortId: "cafe1234",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(reattached.branch).toBe("feat-layerfs-flow");
      const logAfter = await readFile(logPath, "utf8");
      const lines = logAfter.trim().split(/\r?\n/);
      const forksAfter = lines.filter((line) =>
        line.startsWith("branch fork "),
      ).length;
      expect(forksAfter).toBe(forksBefore);
      // Every single CLI call passes `--caller`.
      for (const line of lines) {
        if (line.startsWith("--version") || line.startsWith("help")) continue;
        expect(line).toContain("--caller ");
      }
      expect(
        lines.some(
          (line) =>
            line.includes("workspace unmount") && line.includes("--discard"),
        ),
      ).toBe(true);
    },
    timeout,
  );
});

describe("workspace_info tool and static schema invariant", () => {
  it("returns structured workspace info and keeps tool description/schema invariant across repos", async () => {
    const plainDir = join(dir, "plain");
    const repoDir = join(dir, "git-repo");
    const lfsDir = join(dir, "lfs-repo");
    await mkdir(plainDir, { recursive: true });
    await initGitRepo(repoDir);
    await mkdir(lfsDir, { recursive: true });
    await writeFile(join(lfsDir, ".layerfs"), "lab/web\n");

    const binDir = join(dir, "both-bin");
    const stateDir = join(dir, "both-state");
    const twigLog = join(dir, "both-twig.log");
    const lfsLog = join(dir, "both-lfs.log");
    await writeGitTwigShim(binDir, twigLog);
    await writeLayerfsShim(binDir, stateDir, lfsLog);
    await writeFile(
      join(stateDir, "state.json"),
      JSON.stringify({
        projects: { "lab/web": { state: "ready", commit: "11111111" } },
        branches: { "lab/web": { main: "11111111" } },
        commits: {},
        mounts: {},
        statuses: {},
        diffs: {},
      }),
    );

    const stores = seedStores(plainDir);
    const transport = withBinPath(binDir);
    const toolA = createWorkspaceInfoTool({
      conversations: stores.conversations,
      projects: stores.projects,
      machines: stores.machines,
      transport: () => transport,
      defaultConversationId: stores.group.id,
    });
    const repoProj = stores.projects.create({
      machineId: stores.machine.id,
      path: repoDir,
      name: "GitRepo",
    });
    const repoConv = stores.conversations.create({
      projectId: repoProj.id,
      kind: "group",
      name: "GitGroup",
      agentIds: [],
    });
    const toolB = createWorkspaceInfoTool({
      conversations: stores.conversations,
      projects: stores.projects,
      machines: stores.machines,
      transport: () => transport,
      defaultConversationId: repoConv.id,
    });

    // 100% static schema and description regardless of project/repo state.
    expect(toolA.description).toBe(toolB.description);
    expect(toolA.parameters).toEqual(toolB.parameters);

    const runTool = async (
      tool: typeof toolA,
      args: { project?: string; machine?: string },
      id: string,
    ) => {
      const result = await tool.execute(args, {
        call: { toolCallId: id, turn: 0, signal: new AbortController().signal },
        context: undefined,
        update: () => {},
      });
      const first = result.content[0];
      if (first?.type !== "text") {
        throw new Error("expected text result from workspace_info");
      }
      return JSON.parse(first.text) as Record<string, unknown>;
    };

    const plainInfo = await runTool(toolA, {}, "1");
    expect(plainInfo.recommended).toBe("local");
    expect(plainInfo.path).toBe(plainDir);

    const gitInfo = await runTool(toolB, {}, "2");
    expect(gitInfo.recommended).toBe("git-twig");
    expect(gitInfo.defaultBranch).toBe("main");

    const lfsInfo = await runTool(toolA, { project: lfsDir }, "3");
    expect(lfsInfo.recommended).toBe("layerfs");
    expect(lfsInfo.metadata).toEqual({ layerfsProject: "lab/web" });

    // draft_task, edit_draft_task, create_task, and Captain dispatch_task keep static workspace descriptions.
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain("workspace_info");
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain("auto");
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain("worktree");
    expect(WORKSPACE_PARAMETER_DESCRIPTION).toContain("local");

    const buildTaskTools = (
      conversationId: string,
      workspaceInfo: Parameters<typeof taskSessionTools>[0]["workspaceInfo"],
    ) =>
      taskSessionTools({
        board: {} as never,
        runner: { runOf: () => undefined } as never,
        agents: {} as never,
        groupInfo: () => "",
        workspaceFor: async () => "local",
        workspaceInfo,
      })({
        meta: {
          sessionId: "s-test",
          agentId: "agent-a",
          conversationId,
        } as never,
        session: {} as never,
      });

    const taskToolsA = buildTaskTools(stores.group.id, {
      conversations: stores.conversations,
      projects: stores.projects,
      machines: stores.machines,
      transport: () => transport,
    });
    const taskToolsB = buildTaskTools(repoConv.id, {
      conversations: stores.conversations,
      projects: stores.projects,
      machines: stores.machines,
      transport: () => transport,
    });

    interface ToolWithParams {
      parameters: {
        properties: { workspace?: { description?: string } };
      };
    }

    for (const name of ["draft_task", "edit_draft_task", "create_task"]) {
      const a = taskToolsA.find((t) => t.name === name) as
        | ToolWithParams
        | undefined;
      const b = taskToolsB.find((t) => t.name === name) as
        | ToolWithParams
        | undefined;
      expect(a).toBeDefined();
      expect(b).toBeDefined();
      expect(a!.parameters).toEqual(b!.parameters);
      const workspaceProp = a!.parameters.properties.workspace;
      expect(workspaceProp?.description).toBe(WORKSPACE_PARAMETER_DESCRIPTION);
    }

    const buildCaptainTools = (conversationId: string) =>
      captainSessionTools({
        service: { identity: () => ({ agentId: "captain-1" }) } as never,
        conversations: stores.conversations,
        agents: {} as never,
        machines: stores.machines,
        projects: stores.projects,
        timeline: {} as never,
        transport: () => transport,
      } as never)({
        meta: {
          sessionId: "s-cap",
          agentId: "captain-1",
          conversationId,
        } as never,
      });

    const directA = stores.conversations.create({
      projectId: stores.project.id,
      kind: "captain",
      name: "CaptainA",
      agentIds: [],
    });
    const directB = stores.conversations.create({
      projectId: repoProj.id,
      kind: "captain",
      name: "CaptainB",
      agentIds: [],
    });
    const capToolsA = buildCaptainTools(directA.id);
    const capToolsB = buildCaptainTools(directB.id);
    const dispatchA = capToolsA.find((t) => t.name === "dispatch_task") as
      | ToolWithParams
      | undefined;
    const dispatchB = capToolsB.find((t) => t.name === "dispatch_task") as
      | ToolWithParams
      | undefined;
    expect(dispatchA).toBeDefined();
    expect(dispatchB).toBeDefined();
    expect(dispatchA!.parameters).toEqual(dispatchB!.parameters);
    const dispatchWorkspaceProp = dispatchA!.parameters.properties.workspace;
    expect(dispatchWorkspaceProp?.description).toBe(
      WORKSPACE_PARAMETER_DESCRIPTION,
    );
    const capWsInfoA = capToolsA.find((t) => t.name === "workspace_info") as
      | (ToolWithParams & { description?: string })
      | undefined;
    const capWsInfoB = capToolsB.find((t) => t.name === "workspace_info") as
      | (ToolWithParams & { description?: string })
      | undefined;
    expect(capWsInfoA).toBeDefined();
    expect(capWsInfoB).toBeDefined();
    expect(capWsInfoA!.description).toBe(capWsInfoB!.description);
    expect(capWsInfoA!.parameters).toEqual(capWsInfoB!.parameters);
  });
});

describe("per-adapter prompt/skill injection and backward compatibility", () => {
  it(
    "injects only the selected adapter prompt and bundled LayerFS skill into task sessions, never leaking into chat/Captain/other adapters",
    async () => {
      const repoDir = join(dir, "live-repo");
      await initGitRepo(repoDir);
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");

      const binDir = join(dir, "live-bin");
      const stateDir = join(dir, "live-state");
      const twigLog = join(dir, "live-twig.log");
      const lfsLog = join(dir, "live-lfs.log");
      await writeGitTwigShim(binDir, twigLog);
      await writeLayerfsShim(binDir, stateDir, lfsLog);
      await writeFile(
        join(stateDir, "state.json"),
        JSON.stringify({
          projects: { "lab/web": { state: "ready", commit: "11111111" } },
          branches: { "lab/web": { main: "11111111" } },
          commits: {},
          mounts: {},
          statuses: {},
          diffs: {},
        }),
      );

      const oldPath = process.env.PATH ?? "";
      process.env.PATH = `${binDir}${delimiter}${oldPath}`;
      try {
        const requests: Request[] = [];
        const { models } = scriptedModels((request) => {
          requests.push(request);
          const isTask = request.system.includes("In this task you are");
          if (isTask) {
            return request.lastRole === "toolResult"
              ? say("finished")
              : call("finish_task", { summary: "done" });
          }
          return say("chat ok");
        });

        const w = await world({ models, captain: true });
        const ada = await w.agent("Ada");
        const project = await w.project({ path: repoDir, name: "LiveRepo" });
        const group = await w.group(project.id, [ada.id]);
        await w.watch(group.id);

        // 1. Conversation session never sees adapter prompt or develop-in-layerfs.
        const sent = await w.send(group.id, "hello");
        await w.settled(group.id, sent.replies[0]!.id);
        const chatReq = requests.at(-1)!;
        expect(chatReq.tools).toContain("workspace_info");
        expect(chatReq.system).not.toContain("develop-in-layerfs");
        expect(chatReq.system).not.toContain(LAYERFS_PROMPT);
        expect(chatReq.system).not.toContain(GIT_TWIG_PROMPT);
        expect(chatReq.system).not.toContain(LOCAL_PROMPT);

        // Composer catalog never lists bundled develop-in-layerfs.
        const catalog = (await w.client.call("conversations", "skills", {
          conversationId: group.id,
        })) as { skills: Array<{ name: string }> };
        expect(
          catalog.skills.some((s) => s.name === "develop-in-layerfs"),
        ).toBe(false);

        // Captain exposes workspace_info without task-only skill pollution.
        const captainConv = (await w.host.product.captain.conversation())
          .conversationId;
        await w.watch(captainConv);
        const capSent = await w.send(captainConv, "check workspace");
        await w.settled(captainConv, capSent.replies[0]!.id);
        const capReq = requests.at(-1)!;
        expect(capReq.tools).toContain("workspace_info");
        expect(capReq.system).not.toContain("develop-in-layerfs");

        const nextTaskRequest = (from: number): Request => {
          const found = requests
            .slice(from)
            .find((r) => r.system.includes("In this task you are"));
          expect(found).toBeDefined();
          return found!;
        };

        // 2. LayerFS task gets LAYERFS_PROMPT + develop-in-layerfs skill pointing to readable SKILL.md.
        const beforeLfs = requests.length;
        const lfsTask = w.host.product.board.create(
          {
            title: "LayerFS task",
            conversationId: group.id,
            workspace: "worktree",
            workspaceAdapter: "layerfs",
          },
          { kind: "agent", agentId: ada.id },
        );
        w.client.subscribe(`tasks.${lfsTask.id}`);
        await until(() => {
          const d = w.host.product.board.detail(lfsTask.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const lfsReq = nextTaskRequest(beforeLfs);
        expect(lfsReq.system).toContain(LAYERFS_PROMPT);
        expect(lfsReq.system).not.toContain(GIT_TWIG_PROMPT);
        expect(lfsReq.system).not.toContain(GIT_WORKTREE_PROMPT);
        expect(lfsReq.system).not.toContain(LOCAL_PROMPT);
        expect(lfsReq.system).toContain("<name>develop-in-layerfs</name>");
        const locMatch =
          /<name>develop-in-layerfs<\/name>[\s\S]*?<location>([^<]+)<\/location>/.exec(
            lfsReq.system,
          );
        expect(locMatch?.[1]).toBeTruthy();
        expect(readFileSync(locMatch![1]!, "utf8")).toContain(
          "name: develop-in-layerfs",
        );

        // Continuation run via comment reuses exact same session and keeps prompt identical.
        const firstSessionId = w.host.product.board.detail(lfsTask.id)!.runs[0]!
          .sessionId;
        const beforeCont = requests.length;
        w.host.product.board.comment(lfsTask.id, "please double check", {
          kind: "user",
          agentId: null,
        });
        await until(() => {
          const d = w.host.product.board.detail(lfsTask.id);
          return d!.runs.length === 2 && d!.runs[1]!.status === "completed";
        }, 15_000);
        const contDetail = w.host.product.board.detail(lfsTask.id)!;
        expect(contDetail.runs[1]!.sessionId).toBe(firstSessionId);
        expect(nextTaskRequest(beforeCont).system).toBe(lfsReq.system);

        // 3. git-twig task gets ONLY GIT_TWIG_PROMPT.
        const beforeTwig = requests.length;
        const twigTask = w.host.product.board.create(
          {
            title: "Twig task",
            conversationId: group.id,
            workspace: "worktree",
            workspaceAdapter: "git-twig",
          },
          { kind: "agent", agentId: ada.id },
        );
        await until(() => {
          const d = w.host.product.board.detail(twigTask.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const twigReq = nextTaskRequest(beforeTwig);
        expect(twigReq.system).toContain(GIT_TWIG_PROMPT);
        expect(twigReq.system).not.toContain(LAYERFS_PROMPT);
        expect(twigReq.system).not.toContain("develop-in-layerfs");

        // 4. local task gets ONLY LOCAL_PROMPT.
        const beforeLocal = requests.length;
        const localTask = w.host.product.board.create(
          {
            title: "Local task",
            conversationId: group.id,
            workspace: "local",
          },
          { kind: "agent", agentId: ada.id },
        );
        await until(() => {
          const d = w.host.product.board.detail(localTask.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const localReq = nextTaskRequest(beforeLocal);
        expect(localReq.system).toContain(LOCAL_PROMPT);
        expect(localReq.system).not.toContain(LAYERFS_PROMPT);
        expect(localReq.system).not.toContain("develop-in-layerfs");

        // 5. Legacy persisted task (`workspace_mode = 'worktree'`, `workspace_adapter = NULL`)
        // resolves dynamically and persists its chosen adapter id.
        const legacy = w.host.product.board.create(
          {
            title: "Legacy task",
            conversationId: group.id,
            workspace: "worktree",
            workspaceAdapter: null,
          },
          { kind: "agent", agentId: ada.id },
        );
        w.host.db
          .query("UPDATE task SET workspace_adapter = NULL WHERE id = ?")
          .run(legacy.id);
        await until(() => {
          const d = w.host.product.board.detail(legacy.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const legacyDetail = w.host.product.board.detail(legacy.id)!;
        expect(legacyDetail.workspace.mode).toBe("worktree");
        // `.layerfs` explicit binding picks `layerfs` even for legacy NULL adapter rows.
        expect(legacyDetail.workspace.adapter).toBe("layerfs");
      } finally {
        process.env.PATH = oldPath;
      }
    },
    timeout,
  );
});

describe.runIf(hasRealGitTwig)("git-twig real binary smoke", () => {
  it("detects installed git-twig binary", async () => {
    const repoDir = join(dir, "real-twig-repo");
    await initGitRepo(repoDir);
    const detection = await gitTwigAdapter.detect(baseTransport, repoDir);
    expect(detection.available).toBe(true);
  });
});

describe.runIf(hasRealLayerfs)("layerfs real binary smoke", () => {
  it("detects installed layerfs binary without crashing on unbound directory", async () => {
    const plainDir = join(dir, "real-lfs-unbound");
    await mkdir(plainDir, { recursive: true });
    const detection = await layerfsAdapter.detect(baseTransport, plainDir);
    expect(typeof detection.available).toBe("boolean");
  });
});

/**
 * Stateful executable shim implementing the Jujutsu (`jj`) CLI commands used by `jjAdapter`
 * so 3-platform CI verifies `jjAdapter` even when `jj` is not installed on the runner.
 */
async function writeJjShim(binDir: string, stateDir: string): Promise<void> {
  await mkdir(binDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  const scriptPath = join(binDir, "jj");
  const script = `#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const STATE_FILE = ${JSON.stringify(join(stateDir, "jj-state.json"))};
const rawArgs = process.argv.slice(2);

function load() {
  if (!existsSync(STATE_FILE)) return { repos: {} };
  return JSON.parse(readFileSync(STATE_FILE, "utf8"));
}
function save(state) {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}
function normPath(p) {
  const r = resolve(p);
  if (existsSync(r)) return realpathSync(r);
  const parent = dirname(r);
  return existsSync(parent) ? join(realpathSync(parent), basename(r)) : r;
}
function findRoot(startDir) {
  let cur = normPath(startDir);
  while (true) {
    if (existsSync(join(cur, ".jj"))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

let repoFlag = "";
const args = [];
for (let i = 0; i < rawArgs.length; i += 1) {
  const a = rawArgs[i];
  if (a === "--no-pager" || a.startsWith("--color=")) continue;
  if (a === "--color") { i += 1; continue; }
  if (a === "-R" || a === "--repository") { repoFlag = rawArgs[++i] ?? ""; continue; }
  args.push(a);
}

const cmd = args[0];
const baseDir = repoFlag ? normPath(repoFlag) : normPath(process.cwd());
const state = load();
const root = findRoot(baseDir);

function repoKey(p) {
  const repoPath = join(p, ".jj", "repo");
  if (existsSync(repoPath) && statSync(repoPath).isFile()) {
    const ptr = readFileSync(repoPath, "utf8").trim();
    if (ptr) return normPath(join(p, ".jj", ptr, "..", ".."));
  }
  return p;
}
function ensureRepo(key) {
  state.repos[key] ??= { root: key, bookmarks: ["main"], workspaces: { default: { path: key, bookmark: "main" } }, dirty: {}, remotes: [] };
  return state.repos[key];
}

if (cmd === "root") {
  if (!root) { console.error("Error: There is no jj repo in ."); process.exit(1); }
  console.log(root);
  process.exit(0);
}
if (!root) { console.error("Error: There is no jj repo in ."); process.exit(1); }
const key = repoKey(root);
const repo = ensureRepo(key);

if (cmd === "bookmark" && args[1] === "list") {
  for (const bm of repo.bookmarks) console.log(bm);
  process.exit(0);
}
if (cmd === "bookmark" && args[1] === "create") {
  const name = args[2];
  if (!repo.bookmarks.includes(name)) repo.bookmarks.push(name);
  const ws = Object.values(repo.workspaces).find((w) => normPath(w.path) === root);
  if (ws) ws.bookmark = name;
  save(state);
  process.exit(0);
}
if (cmd === "workspace" && args[1] === "list") {
  if (repo.failWorkspaceList) {
    console.error("Error: simulated workspace list failure");
    process.exit(1);
  }
  if (repo.emptyWorkspaceList) {
    process.exit(0);
  }
  const tmpl = args.includes("-T") ? args[args.indexOf("-T") + 1] : "";
  for (const [name, info] of Object.entries(repo.workspaces)) {
    if (tmpl.includes("current_working_copy")) {
      if (normPath(info.path) === root) console.log(name);
    } else if (tmpl.includes('name ++')) {
      console.log(name);
    } else {
      console.log(name + ": " + info.path);
    }
  }
  process.exit(0);
}
if (cmd === "workspace" && args[1] === "root") {
  const nameIdx = args.indexOf("--name");
  if (nameIdx >= 0) {
    const targetName = args[nameIdx + 1];
    const info = repo.workspaces[targetName];
    if (!info) {
      console.error("Error: No such workspace: " + targetName);
      process.exit(1);
    }
    console.log(info.path);
    process.exit(0);
  }
  console.log(root);
  process.exit(0);
}
if (cmd === "workspace" && args[1] === "forget") {
  delete repo.workspaces[args[2]];
  save(state);
  process.exit(0);
}
if (cmd === "workspace" && args[1] === "add") {
  const dest = resolve(args[2]);
  const nameIdx = args.indexOf("--name");
  const wsName = nameIdx >= 0 ? args[nameIdx + 1] : dest;
  const revIdx = args.indexOf("-r");
  const rev = revIdx >= 0 ? args[revIdx + 1] : "main";
  mkdirSync(join(dest, ".jj"), { recursive: true });
  const realDest = realpathSync(dest);
  const relStore = relative(join(realDest, ".jj"), join(key, ".jj", "repo")).replaceAll("\\\\", "/");
  writeFileSync(join(realDest, ".jj", "repo"), relStore);
  repo.workspaces[wsName] = { path: realDest, bookmark: rev };
  save(state);
  process.exit(0);
}
if (cmd === "log") {
  const rIdx = args.indexOf("-r");
  const rev = rIdx >= 0 ? args[rIdx + 1] : "@";
  const tIdx = args.indexOf("-T");
  const tmpl = tIdx >= 0 ? args[tIdx + 1] : "";
  if (tmpl.includes("local_bookmarks")) {
    const ws = Object.values(repo.workspaces).find((w) => normPath(w.path) === root);
    if (rev === "@-" && ws?.bookmark) console.log(ws.bookmark);
    process.exit(0);
  }
  if (rev === "no-such-jj-rev") { process.exit(1); }
  if (rev.includes("mutable()")) {
    const files = repo.dirty[root] ?? [];
    if (files.length > 0) console.log("deadbeef");
    process.exit(0);
  }
  console.log("deadbeef");
  process.exit(0);
}
if (cmd === "git" && args[1] === "remote" && args[2] === "list") {
  for (const r of repo.remotes) console.log(r);
  process.exit(0);
}
if (cmd === "diff" && args.includes("--name-only")) {
  if (repo.failDiff) {
    console.error("Error: simulated diff failure");
    process.exit(1);
  }
  const files = repo.dirty[root] ?? [];
  for (const f of files) console.log(f);
  process.exit(0);
}
console.error("Unsupported jj shim call: " + rawArgs.join(" "));
process.exit(2);
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
}

describe("jj adapter (cross-platform shim & session prompt isolation)", () => {
  it(
    "detects colocated precedence over git-twig, respects .layerfs precedence, runs prepare/dedup/undelivered/remove/reattach, and injects JJ_PROMPT only into jj task sessions",
    async () => {
      const binDir = join(dir, "jj-shim-bin");
      const stateDir = join(dir, "jj-shim-state");
      const twigLog = join(dir, "jj-shim-twig.log");
      const lfsLog = join(dir, "jj-shim-lfs.log");
      const repoDir = join(dir, "jj-shim-repo");
      const subDir = join(repoDir, "packages", "web");
      const lfsJjDir = join(dir, "jj-lfs-both");
      const dataDir = join(dir, "jj-shim-data");

      await initGitRepo(repoDir);
      await mkdir(join(repoDir, ".jj", "repo"), { recursive: true });
      await mkdir(subDir, { recursive: true });
      await initGitRepo(lfsJjDir);
      await mkdir(join(lfsJjDir, ".jj", "repo"), { recursive: true });
      await writeFile(join(lfsJjDir, ".layerfs"), "lab/web\n");

      await writeGitTwigShim(binDir, twigLog);
      await writeLayerfsShim(binDir, stateDir, lfsLog);
      await writeJjShim(binDir, stateDir);
      await writeFile(
        join(stateDir, "state.json"),
        JSON.stringify({
          projects: { "lab/web": { state: "ready", commit: "11111111" } },
          branches: { "lab/web": { main: "11111111" } },
          commits: {},
          mounts: {},
          statuses: {},
          diffs: {},
        }),
      );

      const transport = withBinPath(binDir);
      // Colocated jj repo without .layerfs prefers jj over git-twig/git-worktree.
      const inspected = await defaultWorkspaceRegistry.inspect(
        transport,
        subDir,
      );
      expect(inspected.recommended).toBe("jj");
      expect(inspected.defaultBranch).toBe("main");

      // Explicit .layerfs binding still takes precedence over jj.
      const bothInspected = await defaultWorkspaceRegistry.inspect(
        transport,
        lfsJjDir,
      );
      expect(bothInspected.recommended).toBe("layerfs");

      // Prepare from subdirectory, dedup second bookmark, and reject invalid base.
      const first = await jjAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: "proj-jj",
        number: 1,
        branch: "feat/jj-shim",
        base: "main",
        root: shellQuote(dataDir),
      });
      expect(first.branch).toBe("feat/jj-shim");
      expect(first.cwd.replaceAll("\\", "/")).toMatch(/\/packages\/web$/);

      const second = await jjAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "proj-jj",
        number: 2,
        branch: "feat/jj-shim",
        base: "main",
        root: shellQuote(dataDir),
      });
      expect(second.branch).toBe("feat/jj-shim-2");

      await expect(
        jjAdapter.prepare(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 3,
          branch: "feat/bad",
          base: "no-such-jj-rev",
          root: shellQuote(dataDir),
        }),
      ).rejects.toThrow(/invalid reference/i);

      // Undelivered ignores root .eta/MEMORY.md and .eta/memory/** (adjusting @ snapshot count)
      // while preserving non-memory .eta/ files (.eta/layerfs.json, sub/.eta/notes.md).
      const realRepo = realpathSync(repoDir);
      const realFirst = realpathSync(first.path);
      const jjStatePath = join(stateDir, "jj-state.json");
      const jjState = JSON.parse(readFileSync(jjStatePath, "utf8"));
      jjState.repos[realRepo].dirty[realFirst] = [
        ".eta/MEMORY.md",
        ".eta/memory/daily.md",
      ];
      await writeFile(jjStatePath, JSON.stringify(jjState));
      expect(
        await jjAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: first.path,
        }),
      ).toMatchObject({ branch: "feat/jj-shim", changes: 0, unpushed: 0 });
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          path: first.path,
        }),
      ).toBe("removed");

      // Reattach brings the workspace back on the persisted bookmark, and dirty keeps it.
      const reattached = await jjAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "proj-jj",
        number: 1,
        branch: "feat/jj-shim",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(reattached.branch).toBe("feat/jj-shim");
      const realReattached = realpathSync(reattached.path);
      const jjState2 = JSON.parse(readFileSync(jjStatePath, "utf8"));
      jjState2.repos[realRepo].dirty[realReattached] = ["feature.ts"];
      await writeFile(jjStatePath, JSON.stringify(jjState2));
      expect(
        await jjAdapter.undelivered(transport, {
          projectPath: repoDir,
          path: reattached.path,
        }),
      ).toMatchObject({
        branch: "feat/jj-shim",
        changes: 1,
        changed: ["feature.ts"],
        unpushed: 1,
      });
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          path: reattached.path,
        }),
      ).toBe("kept");

      // Non-memory .eta paths (.eta/layerfs.json, sub/.eta/notes.md, sub/.eta/MEMORY.md) are preserved.
      for (const rel of [
        ".eta/layerfs.json",
        "sub/.eta/notes.md",
        "sub/.eta/MEMORY.md",
      ]) {
        const s = JSON.parse(readFileSync(jjStatePath, "utf8"));
        s.repos[realRepo].dirty[realReattached] = [rel];
        await writeFile(jjStatePath, JSON.stringify(s));
        expect(
          await jjAdapter.undelivered(transport, {
            projectPath: repoDir,
            path: reattached.path,
          }),
        ).toMatchObject({ changes: 1, changed: [rel], unpushed: 1 });
        expect(
          await jjAdapter.remove(transport, {
            projectPath: repoDir,
            projectId: "proj-jj",
            number: 1,
            path: reattached.path,
          }),
        ).toBe("kept");
        expect(
          await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
            adapterId: "jj",
            projectPath: repoDir,
            projectId: "proj-jj",
            number: 1,
            shortId: "aaaa1111",
            root: shellQuote(dataDir),
          }),
        ).toMatchObject({ ok: false });
        expect(existsSync(reattached.path)).toBe(true);
      }

      // Workspace list failure, empty workspace name, and wrong workspace name preserve directory & registration.
      const sClean = JSON.parse(readFileSync(jjStatePath, "utf8"));
      sClean.repos[realRepo].dirty[realReattached] = [];
      sClean.repos[realRepo].failWorkspaceList = true;
      await writeFile(jjStatePath, JSON.stringify(sClean));
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          path: reattached.path,
        }),
      ).toBe("kept");
      expect(
        await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(reattached.path)).toBe(true);

      sClean.repos[realRepo].failWorkspaceList = false;
      sClean.repos[realRepo].emptyWorkspaceList = true;
      await writeFile(jjStatePath, JSON.stringify(sClean));
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          path: reattached.path,
        }),
      ).toBe("kept");
      expect(
        await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(reattached.path)).toBe(true);

      sClean.repos[realRepo].emptyWorkspaceList = false;
      const savedEntry =
        sClean.repos[realRepo].workspaces["eta-proj-jj-task-1"];
      delete sClean.repos[realRepo].workspaces["eta-proj-jj-task-1"];
      sClean.repos[realRepo].workspaces["other-user-ws"] = savedEntry;
      await writeFile(jjStatePath, JSON.stringify(sClean));
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          path: reattached.path,
        }),
      ).toBe("kept");
      expect(
        await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(reattached.path)).toBe(true);
      expect(
        JSON.parse(readFileSync(jjStatePath, "utf8")).repos[realRepo]
          .workspaces,
      ).toHaveProperty("other-user-ws");

      // Restore registration and mark dirty again for cleanupFailedJjPrepare dirty check.
      const sRestore = JSON.parse(readFileSync(jjStatePath, "utf8"));
      delete sRestore.repos[realRepo].workspaces["other-user-ws"];
      sRestore.repos[realRepo].workspaces["eta-proj-jj-task-1"] = savedEntry;
      sRestore.repos[realRepo].dirty[realReattached] = ["feature.ts"];
      await writeFile(jjStatePath, JSON.stringify(sRestore));

      // Standalone primary .jj/repo directory and foreign repo workspace are preserved.
      const standaloneWt = join(dataDir, "worktrees", "proj-jj", "task-8");
      await mkdir(join(standaloneWt, ".jj", "repo"), { recursive: true });
      await writeFile(join(standaloneWt, "keep.txt"), "keep\n");
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 8,
          path: standaloneWt,
        }),
      ).toBe("kept");
      expect(
        await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 8,
          shortId: "cccc3333",
          root: shellQuote(dataDir),
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(join(standaloneWt, "keep.txt"))).toBe(true);

      const foreignRepo = join(dir, "jj-shim-foreign");
      await mkdir(join(foreignRepo, ".jj", "repo"), { recursive: true });
      const foreignWt = await jjAdapter.prepare(transport, {
        projectPath: foreignRepo,
        projectId: "proj-jj",
        number: 9,
        branch: "feat/foreign",
        root: shellQuote(dataDir),
      });
      expect(
        await jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 9,
          path: foreignWt.path,
        }),
      ).toBe("kept");
      expect(
        await defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 9,
          shortId: "dddd4444",
          root: shellQuote(dataDir),
        }),
      ).toMatchObject({ ok: false });
      expect(existsSync(foreignWt.path)).toBe(true);

      // cleanupFailedJjPrepare preserves dirty workspaces and cleans clean ones.
      const dirtyCleanup = await defaultWorkspaceRegistry.cleanupFailedPrepare(
        transport,
        {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 1,
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
        },
      );
      expect(dirtyCleanup.ok).toBe(false);
      const cleanCleanup = await defaultWorkspaceRegistry.cleanupFailedPrepare(
        transport,
        {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: "proj-jj",
          number: 2,
          shortId: "bbbb2222",
          root: shellQuote(dataDir),
        },
      );
      expect(cleanCleanup.ok).toBe(true);

      // Verify JJ_PROMPT is injected only into jj task sessions (never chat/Captain/other adapters).
      const oldPath = process.env.PATH ?? "";
      process.env.PATH = `${binDir}${delimiter}${oldPath}`;
      try {
        const requests: Request[] = [];
        const { models } = scriptedModels((request) => {
          requests.push(request);
          if (request.system.includes("In this task you are")) {
            return request.lastRole === "toolResult"
              ? say("finished")
              : call("finish_task", { summary: "jj done" });
          }
          return say("chat ok");
        });
        const w = await world({ models, captain: true });
        const ada = await w.agent("Ada");
        const project = await w.project({ path: repoDir, name: "JjShimRepo" });
        const group = await w.group(project.id, [ada.id]);
        await w.watch(group.id);
        const sent = await w.send(group.id, "hello");
        await w.settled(group.id, sent.replies[0]!.id);
        expect(requests.at(-1)!.system).not.toContain(JJ_PROMPT);

        const capConv = (await w.host.product.captain.conversation())
          .conversationId;
        await w.watch(capConv);
        const capSent = await w.send(capConv, "hi captain");
        await w.settled(capConv, capSent.replies[0]!.id);
        expect(requests.at(-1)!.system).not.toContain(JJ_PROMPT);

        const beforeJj = requests.length;
        const jjTask = w.host.product.board.create(
          {
            title: "JJ task",
            conversationId: group.id,
            workspace: "worktree",
            workspaceAdapter: "jj",
          },
          { kind: "agent", agentId: ada.id },
        );
        await until(() => {
          const d = w.host.product.board.detail(jjTask.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const jjReq = requests
          .slice(beforeJj)
          .find((r) => r.system.includes("In this task you are"))!;
        expect(jjReq.system).toContain(JJ_PROMPT);
        expect(jjReq.system).not.toContain(LAYERFS_PROMPT);
        expect(jjReq.system).not.toContain(GIT_TWIG_PROMPT);
        expect(jjReq.system).not.toContain("develop-in-layerfs");
        expect(jjReq.last).toContain("isolated Jujutsu (jj) workspace");
        expect(jjReq.last).toContain("jj git push --bookmark");

        const beforeLocal = requests.length;
        const localTask = w.host.product.board.create(
          {
            title: "Plain local task",
            conversationId: group.id,
            workspace: "local",
          },
          { kind: "agent", agentId: ada.id },
        );
        await until(() => {
          const d = w.host.product.board.detail(localTask.id);
          return d?.status === "in_review" && d.runStatus === "completed";
        }, 15_000);
        const localReq = requests
          .slice(beforeLocal)
          .find((r) => r.system.includes("In this task you are"))!;
        expect(localReq.system).not.toContain(JJ_PROMPT);
      } finally {
        process.env.PATH = oldPath;
      }
    },
    timeout,
  );

  it(
    "keeps all generated jj shell scripts under 4.5 KiB for Windows sh.exe -c and valid POSIX sh syntax",
    async () => {
      const longProject =
        "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\eta-workspace-adapters-abcdef123456\\some-deep-project\\packages\\web";
      const longDataDir =
        "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\eta-workspace-adapters-abcdef123456\\eta-data-root";
      const longBin =
        "/c/Users/runneradmin/AppData/Local/Temp/eta-workspace-adapters-abcdef123456/jj-shim-bin";
      const wtPath = `${longDataDir}\\worktrees\\proj-jj-long-id\\task-42`;
      const captured: { label: string; script: string }[] = [];
      let currentLabel = "";
      const winRewrite = (script: string): string =>
        script.replace(
          /'([a-z]:[^']*)'/gi,
          (_m, v: string) => `'${v.replaceAll("\\", "/")}'`,
        );
      const recordingTransport: SshTransport = {
        overSsh: false,
        home: "C:\\Users\\runneradmin",
        async run(command) {
          captured.push({
            label: currentLabel,
            script: winRewrite(
              `export PATH=${shellQuote(longBin)}:"$PATH"\n${command}`,
            ),
          });
          return { code: 1, stdout: "", stderr: "recorded" };
        },
        async close() {},
      };

      currentLabel = "detect";
      await jjAdapter.detect(recordingTransport, longProject);
      currentLabel = "prepare:create";
      await jjAdapter
        .prepare(recordingTransport, {
          projectPath: longProject,
          projectId: "proj-jj-long-id",
          number: 42,
          branch: "feat/long-windows-jj-branch",
          base: "main",
          root: shellQuote(longDataDir),
        })
        .catch(() => {});
      currentLabel = "prepare:reattach";
      await jjAdapter
        .prepare(recordingTransport, {
          projectPath: longProject,
          projectId: "proj-jj-long-id",
          number: 42,
          branch: "feat/long-windows-jj-branch",
          base: "main",
          reattach: true,
          root: shellQuote(longDataDir),
        })
        .catch(() => {});
      currentLabel = "undelivered";
      await jjAdapter.undelivered(recordingTransport, {
        projectPath: longProject,
        path: wtPath,
      });
      currentLabel = "remove";
      await jjAdapter.remove(recordingTransport, {
        projectPath: longProject,
        projectId: "proj-jj-long-id",
        number: 42,
        path: wtPath,
      });
      currentLabel = "cleanupFailedPrepare";
      await defaultWorkspaceRegistry.cleanupFailedPrepare(recordingTransport, {
        adapterId: "jj",
        projectPath: longProject,
        projectId: "proj-jj-long-id",
        number: 42,
        shortId: "abcdef12",
        root: shellQuote(longDataDir),
      });

      expect(captured.length).toBeGreaterThanOrEqual(6);
      for (const entry of captured) {
        expect(entry.script.length, `${entry.label} byte length`).toBeLessThan(
          4500,
        );
        const syntax = await baseTransport.run("sh -n", {
          input: entry.script,
          timeoutMs: 10_000,
        });
        expect(syntax.code, `${entry.label} sh -n: ${syntax.stderr}`).toBe(0);
      }
    },
    timeout,
  );
});
