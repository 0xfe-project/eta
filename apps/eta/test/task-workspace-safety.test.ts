import type { SshTransport } from "@eta/ssh";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConversationStore } from "../src/conversations/store";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import { TaskStore } from "../src/tasks/store";
import { workspaceTaskResolver } from "../src/tasks/workspace";
import {
  defaultWorkspaceRegistry,
  GIT_WORKTREE_PROMPT,
  gitTwigAdapter,
  LAYERFS_PROMPT,
  layerfsAdapter,
  layerfsMountName,
} from "../src/tasks/workspaces";
import { cleanupFailedGitPrepare } from "../src/tasks/workspaces/git-common";
import { cleanupFailedLayerfsPrepare } from "../src/tasks/workspaces/layerfs";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const baseTransport = new LocalTransport();
const isWin = process.platform === "win32";
const timeout = isWin ? 60_000 : undefined;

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

const sh = async (cmd: string, transport: SshTransport = baseTransport) => {
  const res = await transport.run(cmd, { timeoutMs: 30_000 });
  if (res.code !== 0) throw new Error(res.stderr || `exit ${res.code}`);
  return res.stdout;
};

async function initGitRepo(repoDir: string): Promise<void> {
  await mkdir(repoDir, { recursive: true });
  await sh(
    [
      `cd ${shellQuote(repoDir)}`,
      `git init -q -b main`,
      `git config user.email test@example.com`,
      `git config user.name Test`,
      `echo init > README.md`,
      `git add README.md`,
      `git commit -q -m init`,
    ].join(" && "),
  );
}

/**
 * Configurable LayerFS v2 CLI shim supporting custom `statusPayload`, `listExitCode`,
 * `statusExitCode`, `mountExitCode`, and `branchGetBehavior`.
 */
async function writeLayerfsSafetyShim(
  binDir: string,
  stateDir: string,
  logPath: string,
): Promise<void> {
  await mkdir(binDir, { recursive: true });
  await mkdir(stateDir, { recursive: true });
  const scriptPath = join(binDir, "layerfs");
  const script = `#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const stateFile = ${JSON.stringify(join(stateDir, "state.json"))};
const logFile = ${JSON.stringify(logPath.replaceAll("\\", "/"))};
const rawArgs = process.argv.slice(2);
appendFileSync(logFile, rawArgs.join(" ") + "\\n");

const load = () => JSON.parse(readFileSync(stateFile, "utf8"));
const save = (state) => {
  mkdirSync(${JSON.stringify(stateDir)}, { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state, null, 2));
};

const pos = [];
let mountPath = "";
let mountName = "";
let host = false;
let discard = false;
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a === "--caller" || a === "--limit" || a === "--cursor" || a === "--from" || a === "--at" || a === "--sandbox") { i++; continue; }
  if (a === "--path") { mountPath = rawArgs[++i] ?? ""; continue; }
  if (a === "--name") { mountName = rawArgs[++i] ?? ""; continue; }
  if (a === "--host") { host = true; continue; }
  if (a === "--discard") { discard = true; continue; }
  if (a === "--json" || a === "--detail") continue;
  pos.push(a);
}

const [family, call] = pos;
const state = load();

if (family === "project" && call === "list") {
  const items = Object.entries(state.projects ?? {}).map(([project, info]) => ({ project, state: info.state ?? "ready" }));
  console.log(JSON.stringify({ items }));
  process.exit(0);
}
if (family === "project" && call === "get") {
  const proj = pos[2];
  const info = state.projects?.[proj];
  if (!info) { console.error("NotFound: " + proj); process.exit(125); }
  console.log(JSON.stringify({ project: proj, state: info.state ?? "ready" }));
  process.exit(0);
}
if (family === "branch" && call === "list") {
  const proj = pos[2];
  const branches = state.branches?.[proj] ?? { main: "11111111" };
  console.log(JSON.stringify({ items: Object.entries(branches).map(([branch, head]) => ({ branch, head })) }));
  process.exit(0);
}
if (family === "branch" && call === "get") {
  const proj = pos[2];
  const branch = pos[3];
  if (state.branchGetExitCode !== undefined) {
    console.error(state.branchGetStderr ?? "InternalError");
    process.exit(state.branchGetExitCode);
  }
  const head = state.branches?.[proj]?.[branch];
  if (!head) { console.error("NotFound: no such branch " + branch); process.exit(125); }
  console.log(JSON.stringify({ project: proj, branch, head }));
  process.exit(0);
}
if (family === "branch" && call === "fork") {
  const proj = pos[2];
  const branch = pos[3];
  const from = pos[4] ?? "main";
  state.branches[proj] ??= {};
  state.branches[proj][branch] = state.branches[proj][from] ?? "11111111";
  save(state);
  console.log(JSON.stringify({ project: proj, branch, head: state.branches[proj][branch] }));
  process.exit(0);
}
if (family === "branch" && call === "remove") {
  const proj = pos[2];
  const branch = pos[3];
  delete state.branches?.[proj]?.[branch];
  save(state);
  console.log(JSON.stringify({ ok: true }));
  process.exit(0);
}
if (family === "workspace" && call === "list") {
  if (state.listExitCode !== undefined) {
    console.error("list failed");
    process.exit(state.listExitCode);
  }
  console.log(JSON.stringify(state.listPayload ?? { items: Object.values(state.mounts ?? {}) }));
  process.exit(0);
}
if (family === "workspace" && call === "mount") {
  if (state.mountExitCode !== undefined) {
    if (state.mountLeaveActive && host && mountPath && mountName) {
      const ws = "host:" + mountName;
      state.mounts[ws] = { workspace: ws, sandbox: "host", project: pos[2], branch: pos[3], path: mountPath };
      if (state.mountLeaveDirty) {
        state.statusPayloads ??= {};
        state.statusPayloads[ws] = { partial: false, changes: [{ path: "/wip.ts", change: "added" }] };
      }
      save(state);
    }
    console.error(state.mountStderr ?? "mount failed");
    process.exit(state.mountExitCode);
  }
  if (!host || !mountPath || !mountName) { console.error("bad mount args"); process.exit(2); }
  const ws = "host:" + mountName;
  state.mounts[ws] = { workspace: ws, sandbox: "host", project: pos[2], branch: pos[3], path: mountPath };
  save(state);
  console.log(JSON.stringify({ workspace: ws, path: mountPath }));
  process.exit(0);
}
if (family === "workspace" && call === "status") {
  if (state.statusExitCode !== undefined) {
    console.error("status failed");
    process.exit(state.statusExitCode);
  }
  const ws = pos[2];
  if (!state.mounts?.[ws]) { console.error("NotFound: " + ws); process.exit(125); }
  const payload = state.statusPayloads?.[ws] ?? { changes: state.statuses?.[ws] ?? [] };
  console.log(JSON.stringify(payload));
  process.exit(0);
}
if (family === "workspace" && call === "unmount") {
  const ws = pos[2];
  if (!state.mounts?.[ws]) { console.error("NotFound: " + ws); process.exit(125); }
  delete state.mounts[ws];
  delete state.statuses?.[ws];
  delete state.statusPayloads?.[ws];
  save(state);
  console.log(JSON.stringify({ ok: true, discarded: discard }));
  process.exit(0);
}
console.error("unsupported: " + rawArgs.join(" "));
process.exit(2);
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
}

let dir: string;
let savedPath: string;
const openDbs: ReturnType<typeof openDatabase>[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-ws-safety-"));
  savedPath = process.env.PATH ?? "";
});

afterEach(async () => {
  process.env.PATH = savedPath;
  for (const db of openDbs.splice(0)) db.close();
  await rm(dir, { recursive: true, force: true });
});

function readLog(logPath: string): string[] {
  return existsSync(logPath)
    ? readFileSync(logPath, "utf8")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
}

function seedStores(projectPath: string) {
  const db = openDatabase(":memory:");
  openDbs.push(db);
  applyMigrations(db, loadMigrations());
  const machines = new MachineStore(db);
  const projects = new ProjectStore(db);
  const conversations = new ConversationStore(db);
  const tasks = new TaskStore(db);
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
  return {
    db,
    machines,
    projects,
    conversations,
    tasks,
    machine,
    project,
    group,
  };
}

describe("item 1: LayerFS undelivered and mount release/cleanup safety", () => {
  it(
    "preserves mounts and never passes --discard on partial+MEMORY, non-memory .eta paths, malformed status, handle/path conflicts, and list/status failures; discards only complete root memory",
    async () => {
      const binDir = join(dir, "lfs-bin");
      const stateDir = join(dir, "lfs-state");
      const logPath = join(dir, "lfs.log");
      const projDir = join(dir, "proj");
      const dataDir = join(dir, "data");
      await mkdir(projDir, { recursive: true });
      await writeFile(join(projDir, ".layerfs"), "lab/web\n");
      await writeLayerfsSafetyShim(binDir, stateDir, logPath);
      const stateFile = join(stateDir, "state.json");
      const transport = withBinPath(binDir);

      const wsName = layerfsMountName(1, "abcd1234");
      const ws = `host:${wsName}`;
      const mountPath = join(dataDir, "worktrees", "p1", "task-1");
      await mkdir(mountPath, { recursive: true });

      const baseState = () => ({
        projects: { "lab/web": { state: "ready" } },
        branches: { "lab/web": { main: "11111111", "task-1": "11111111" } },
        mounts: {
          [ws]: {
            workspace: ws,
            sandbox: "host",
            project: "lab/web",
            branch: "task-1",
            path: mountPath,
          },
        },
        statuses: {},
        statusPayloads: {},
      });

      const writeAndResetLog = async (state: unknown) => {
        await writeFile(stateFile, JSON.stringify(state));
        await writeFile(logPath, "");
      };

      const checkKeptNoUnmount = async (label: string, state: unknown) => {
        await writeAndResetLog(state);
        const rmOutcome = await layerfsAdapter
          .remove(transport, {
            projectPath: projDir,
            path: mountPath,
            number: 1,
            shortId: "abcd1234",
            branch: "task-1",
          })
          .catch(() => "threw" as const);
        expect(rmOutcome, `remove(${label})`).not.toBe("removed");
        expect(rmOutcome, `remove(${label})`).not.toBe("absent");

        const cleanupOutcome = await cleanupFailedLayerfsPrepare(transport, {
          projectId: "p1",
          number: 1,
          shortId: "abcd1234",
          root: shellQuote(dataDir),
        });
        expect(cleanupOutcome.ok, `cleanup(${label})`).toBe(false);
        const log = readLog(logPath);
        expect(
          log.some((l) => l.includes("workspace unmount")),
          `no unmount for ${label}`,
        ).toBe(false);
        expect(
          log.some((l) => l.includes("--discard")),
          `no --discard for ${label}`,
        ).toBe(false);
      };

      // 1a. partial: true + only /.eta/MEMORY.md.
      const sPartial = baseState();
      (sPartial.statusPayloads as Record<string, unknown>)[ws] = {
        partial: true,
        changes: [{ path: "/.eta/MEMORY.md", change: "modified" }],
      };
      await checkKeptNoUnmount("partial+MEMORY", sPartial);

      // 1b. Non-memory .eta files (config & nested user files).
      for (const badPath of [
        "/.eta/layerfs.json",
        "/packages/a/.eta/MEMORY.md",
        "/sub/.eta/notes.md",
      ]) {
        const sBadEta = baseState();
        (sBadEta.statusPayloads as Record<string, unknown>)[ws] = {
          partial: false,
          changes: [{ path: badPath, change: "modified" }],
        };
        await writeAndResetLog(sBadEta);
        const undeliv = await layerfsAdapter.undelivered(transport, {
          projectPath: projDir,
          path: mountPath,
          number: 1,
          shortId: "abcd1234",
          branch: "task-1",
        });
        expect(undeliv?.changes, `undelivered(${badPath})`).toBe(1);
        await checkKeptNoUnmount(`badEta:${badPath}`, sBadEta);
      }

      // 1c. Malformed / unknown status payloads.
      for (const [label, payload] of [
        ["missing-changes", {}],
        ["entry-missing-path", { changes: [{ file: "/a.ts" }] }],
      ] as const) {
        const sMalformed = baseState();
        (sMalformed.statusPayloads as Record<string, unknown>)[ws] = payload;
        await checkKeptNoUnmount(label, sMalformed);
      }

      // 1d. Handle/path conflicts.
      const sSamePathForeignHandle = baseState();
      sSamePathForeignHandle.mounts = {
        "host:someone-else": {
          workspace: "host:someone-else",
          sandbox: "host",
          project: "lab/web",
          branch: "other",
          path: mountPath,
        },
      };
      await checkKeptNoUnmount(
        "same-path-foreign-handle",
        sSamePathForeignHandle,
      );

      const sSameHandleOtherPath = baseState();
      sSameHandleOtherPath.mounts = {
        [ws]: {
          workspace: ws,
          sandbox: "host",
          project: "lab/web",
          branch: "task-1",
          path: join(dir, "other-mount"),
        },
      };
      await checkKeptNoUnmount("same-handle-other-path", sSameHandleOtherPath);

      // 1e. workspace list & workspace status non-zero exits.
      await checkKeptNoUnmount("list-exit-1", {
        ...baseState(),
        listExitCode: 1,
      });
      await checkKeptNoUnmount("status-exit-1", {
        ...baseState(),
        statusExitCode: 1,
      });

      // 1f. Positive control: complete non-partial status with only root memory files unmounts cleanly with --discard.
      const sClean = baseState();
      (sClean.statusPayloads as Record<string, unknown>)[ws] = {
        partial: false,
        changes: [
          { path: "/.eta/MEMORY.md", change: "modified" },
          { path: "/.eta/memory/topics/note.md", change: "added" },
        ],
      };
      await writeAndResetLog(sClean);
      expect(
        await layerfsAdapter.remove(transport, {
          projectPath: projDir,
          path: mountPath,
          number: 1,
          shortId: "abcd1234",
          branch: "task-1",
        }),
      ).toBe("removed");
      expect(
        readLog(logPath).some(
          (l) => l.includes("workspace unmount") && l.includes("--discard"),
        ),
      ).toBe(true);
    },
    timeout,
  );
});

describe("item 2: pre-0088 legacy NULL Git tasks and unbound same-name LayerFS dirs", () => {
  it(
    "keeps pre-0088 established Git tasks on git-worktree (including reattach, undelivered, and release) after .layerfs is added, while unestablished NULL rows still auto-select layerfs",
    async () => {
      const repoDir = join(dir, "legacy-repo");
      const binDir = join(dir, "legacy-bin");
      const stateDir = join(dir, "legacy-state");
      const lfsLog = join(dir, "legacy-lfs.log");
      await initGitRepo(repoDir);
      await writeLayerfsSafetyShim(binDir, stateDir, lfsLog);
      await writeFile(
        join(stateDir, "state.json"),
        JSON.stringify({
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: {},
          statuses: {},
        }),
      );
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("done")
            : call("finish_task", { summary: "continued on git" });
        }
        return say("ok");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "LegacyRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      // Prepare a real pre-0088 Git worktree.
      const wtPath = join(w.host.dataDir, "worktrees", project.id, "task-1");
      await mkdir(join(w.host.dataDir, "worktrees", project.id), {
        recursive: true,
      });
      await sh(
        `git -C ${shellQuote(repoDir)} worktree add -b feat/legacy-git ${shellQuote(wtPath)}`,
      );
      await writeFile(join(wtPath, "dirty.txt"), "uncommitted");

      // Insert legacy task as backlog (non-workable so no async run starts before SQL seeds legacy state),
      // then stamp established worktree_path, worktree_branch, workspace_adapter = NULL, and status = 'in_review'.
      const created = w.host.product.board.create(
        {
          title: "Legacy git task",
          conversationId: group.id,
          workspace: "worktree",
          status: "backlog",
        },
        { kind: "agent", agentId: ada.id },
      );
      w.host.db
        .query(
          "UPDATE task SET worktree_path = ?, worktree_branch = ?, workspace_adapter = NULL, status = 'in_review' WHERE id = ?",
        )
        .run(wtPath, "feat/legacy-git", created.id);

      // Now add `.layerfs` AFTER the task already had a Git worktree!
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");

      // 1. resolveForRun preserves git-worktree for established NULL row, while unestablished NULL still chooses layerfs.
      const transport = withBinPath(binDir);
      const establishedAdapter = await defaultWorkspaceRegistry.resolveForRun(
        transport,
        repoDir,
        {
          workspaceMode: "worktree",
          workspaceAdapter: null,
          worktreePath: wtPath,
        } as never,
      );
      expect(establishedAdapter.id).toBe("git-worktree");

      const unestablishedAdapter = await defaultWorkspaceRegistry.resolveForRun(
        transport,
        repoDir,
        {
          workspaceMode: "worktree",
          workspaceAdapter: null,
          worktreePath: null,
        } as never,
      );
      expect(unestablishedAdapter.id).toBe("layerfs");

      // 2. undelivered still reports the Git dirty file.
      const undeliv = await establishedAdapter.undelivered(transport, {
        projectPath: repoDir,
        path: wtPath,
        number: created.number,
        branch: "feat/legacy-git",
      });
      expect(undeliv?.changes).toBe(1);
      expect(undeliv?.changed).toContain("dirty.txt");

      // 3. Remove dirty file, delete wtPath to simulate cleaned worktree, and resume: must reattach Git branch, never call LayerFS fork/mount.
      await rm(wtPath, { recursive: true, force: true });
      await sh(`git -C ${shellQuote(repoDir)} worktree prune`);
      const taskPrompts: string[] = [];
      w.host.db
        .query("UPDATE task SET status = 'todo' WHERE id = ?")
        .run(created.id);
      w.host.product.board.update(
        created.id,
        {},
        { kind: "agent", agentId: ada.id },
        { start: true },
      );
      await until(() => {
        const d = w.host.product.board.detail(created.id);
        return d?.status === "in_review" && d.runStatus === "completed";
      }, 15_000);
      expect(existsSync(wtPath)).toBe(true);
      const lfsCalls = readLog(lfsLog);
      expect(
        lfsCalls.filter(
          (l) =>
            l.startsWith("branch fork ") || l.startsWith("workspace mount "),
        ),
      ).toEqual([]);
      // Verify adapter stayed git-worktree, not layerfs.
      expect(w.host.product.board.detail(created.id)?.workspace.adapter).toBe(
        "git-worktree",
      );
      expect(GIT_WORKTREE_PROMPT).not.toBe(LAYERFS_PROMPT);
      void taskPrompts;

      // 4. Moving to done releases the Git worktree cleanly via git worktree remove.
      w.host.product.board.update(
        created.id,
        { status: "done" },
        { kind: "user", agentId: null },
      );
      await until(() => !existsSync(wtPath), 10_000);
      expect(existsSync(wtPath)).toBe(false);
    },
    timeout,
  );

  it(
    "does not auto-select LayerFS solely from a unique basename match in layerfs project list",
    async () => {
      const binDir = join(dir, "name-bin");
      const stateDir = join(dir, "name-state");
      const logPath = join(dir, "name.log");
      const unboundWeb = join(dir, "web");
      await mkdir(unboundWeb, { recursive: true });
      await writeLayerfsSafetyShim(binDir, stateDir, logPath);
      await writeFile(
        join(stateDir, "state.json"),
        JSON.stringify({
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: {},
          statuses: {},
        }),
      );
      const transport = withBinPath(binDir);
      const det = await layerfsAdapter.detect(transport, unboundWeb);
      expect(det.available).toBe(false);
      expect(det.reason ?? "").toContain("lab/web");
      await expect(
        defaultWorkspaceRegistry.resolveSelection(
          transport,
          unboundWeb,
          "auto",
        ),
      ).resolves.toEqual({ mode: "local", adapter: "local" });
      await expect(
        defaultWorkspaceRegistry.resolveSelection(
          transport,
          unboundWeb,
          "layerfs",
        ),
      ).rejects.toThrow(/lab\/web|no LayerFS project binding/i);
    },
    timeout,
  );
});

describe("item 3: Captain dispatch_task + create_subtask rollback isolation", () => {
  it(
    "does not delete parent task_card or cancel Captain assignment when a subtask fails initial prepare",
    async () => {
      const repoDir = join(dir, "sub-repo");
      const binDir = join(dir, "sub-bin");
      const counterFile = join(dir, "twig-count");
      await initGitRepo(repoDir);
      await mkdir(binDir, { recursive: true });
      await writeFile(counterFile, "0");
      const twigScript = `#!/usr/bin/env bash
set -euo pipefail
cmd="\${1:-}"
shift || true
case "$cmd" in
  new)
    n=$(cat ${shellQuote(counterFile.replaceAll("\\", "/"))})
    n=$((n + 1))
    echo "$n" > ${shellQuote(counterFile.replaceAll("\\", "/"))}
    if [ "$n" -eq 1 ]; then
      exec git worktree add "$@"
    fi
    echo "simulated twig failure on subtask" >&2
    exit 1
    ;;
  remove)
    exec git worktree remove "$@"
    ;;
  *)
    exec git worktree "$cmd" "$@"
    ;;
esac
`;
      await writeFile(join(binDir, "git-twig"), twigScript, "utf8");
      await chmod(join(binDir, "git-twig"), 0o755);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      let capDispatched = false;
      let subtaskAttempted = false;
      let parkedForSubtask = false;
      let sawSubtaskRollback = false;
      let groupConvId = "";
      const capRollbackReviews: string[] = [];

      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          const hasRollback =
            req.last.includes("rolled back") ||
            req.transcript.some((line) => line.includes("rolled back"));
          if (hasRollback) {
            sawSubtaskRollback = true;
            return req.lastRole === "toolResult" &&
              req.last.includes("is now [in_review]")
              ? say("parent finished")
              : call("finish_task", {
                  summary: "handled subtask rollback without harming parent",
                });
          }
          if (!subtaskAttempted) {
            subtaskAttempted = true;
            return call("create_subtask", {
              title: "Failing subtask",
              description: "Triggers initial prepare failure",
            });
          }
          if (!parkedForSubtask && req.lastRole === "toolResult") {
            parkedForSubtask = true;
            return call("wait_external", {
              summary: "wait for subtask",
              watch: {
                mode: "event",
                condition: { kind: "subtasks_done" },
                timeoutMs: 60_000,
              },
            });
          }
          return say("parked for subtask");
        }
        if (
          req.agent === "Captain" ||
          req.system.includes("You are Captain") ||
          req.tools.includes("dispatch_task")
        ) {
          if (req.last.includes("workspace_rollback")) {
            capRollbackReviews.push(req.last);
            return say("unexpected");
          }
          if (!capDispatched) {
            capDispatched = true;
            return call("dispatch_task", {
              conversationId: groupConvId,
              title: "Captain parent task",
              description: "Splits into a failing subtask",
            });
          }
          return say("captain done");
        }
        return say("ok");
      });

      const w = await world({ models, captain: true });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "SubRepo" });
      const group = await w.group(project.id, [ada.id]);
      groupConvId = group.id;
      const capConv = (await w.host.product.captain.conversation())
        .conversationId;
      await w.watch(capConv);
      await w.watch(group.id);

      const sent = await w.send(capConv, "dispatch parent task");
      await w.settled(capConv, sent.replies[0]!.id);

      await until(() => {
        const list = w.host.product.board.list();
        return (
          sawSubtaskRollback &&
          list.length === 1 &&
          list[0]!.status === "in_review"
        );
      }, 20_000);

      const parent = w.host.product.board.list()[0]!;
      expect(parent.title).toBe("Captain parent task");
      const parentCard = w
        .rows(group.id)
        .find(
          (row) => row.kind === "task_card" && row.data.taskId === parent.id,
        )!;
      expect(parentCard).toBeDefined();
      expect(parentCard.data.deleted).not.toBe(true);
      expect(parentCard.data.title).toBe("Captain parent task");
      expect(String(parentCard.data.summary ?? "")).not.toContain(
        "Rolled back:",
      );
      expect(capRollbackReviews).toHaveLength(0);
      const assignments = w.host.product.captain.store.assignments(10);
      expect(assignments[0]?.status).not.toBe("cancelled");
    },
    timeout,
  );
});

describe("item 4: safe compensating recovery, scoped cleanup, and side-effect tracking", () => {
  it("refuses unknown adapter cleanup without running git and does not prune offline worktrees", async () => {
    const repoDir = join(dir, "prune-repo");
    await initGitRepo(repoDir);
    const offlineWt = join(dir, "offline-wt");
    const offlineMoved = join(dir, "offline-wt-moved");
    await sh(
      `git -C ${shellQuote(repoDir)} worktree add -b keep/offline ${shellQuote(offlineWt)}`,
    );
    await rename(offlineWt, offlineMoved);

    // 4a. Unknown adapter must fail closed without invoking git cleanup.
    const unknownOutcome = await defaultWorkspaceRegistry.cleanupFailedPrepare(
      baseTransport,
      {
        adapterId: "unknown-vcs",
        projectPath: repoDir,
        projectId: "p1",
        number: 99,
        shortId: "deadbeef",
        root: shellQuote(dir),
      },
    );
    expect(unknownOutcome.ok).toBe(false);

    // 4b. cleanupFailedGitPrepare must not prune the offline worktree registration.
    const gitOutcome = await cleanupFailedGitPrepare(baseTransport, {
      projectPath: repoDir,
      projectId: "p1",
      number: 2,
      root: shellQuote(dir),
      useTwig: false,
    });
    expect(gitOutcome.ok).toBe(true);
    const listOut = await sh(
      `git -C ${shellQuote(repoDir)} worktree list --porcelain`,
    );
    expect(listOut).toContain("refs/heads/keep/offline");
  });

  it(
    "refuses workspaceTaskResolver on residue-check error/timeout and forbids implicit auto/empty downgrade to local on isolated tasks",
    async () => {
      const plainDir = join(dir, "plain-resolve");
      await mkdir(plainDir, { recursive: true });
      const stores = seedStores(plainDir);
      const task = stores.tasks.create({
        title: "Isolated task",
        projectId: stores.project.id,
        conversationId: stores.group.id,
        workspaceMode: "worktree",
        workspaceAdapter: "git-worktree",
        status: "blocked",
      });

      const failCheckTransport: SshTransport = {
        overSsh: false,
        home: dir,
        async run(cmd) {
          if (cmd.includes("worktrees/")) {
            return { code: 1, stdout: "", stderr: "permission denied" };
          }
          return baseTransport.run(cmd);
        },
        async close() {},
      };
      const resolver = workspaceTaskResolver({
        tasks: stores.tasks,
        projects: stores.projects,
        machines: stores.machines,
        transport: () => failCheckTransport,
        dataDir: dir,
      });

      // Empty and auto must NOT silently fall back to local on an isolated task.
      await expect(resolver(task.id, "")).rejects.toThrow();
      await expect(resolver(task.id, "auto")).rejects.toThrow();
      // Residue check failure blocks even explicit local switch.
      await expect(resolver(task.id, "local")).rejects.toThrow(
        /permission denied|could not verify|workspace/i,
      );
    },
    timeout,
  );

  it("tracks newly created git-twig branch side effects: CAS-cleans untouched branch, preserves moved branch and pre-existing branch", async () => {
    const repoDir = join(dir, "branch-fx-repo");
    const binDir = join(dir, "branch-fx-bin");
    const dataDir = join(dir, "branch-fx-data");
    await initGitRepo(repoDir);
    await mkdir(binDir, { recursive: true });

    const script = `#!/usr/bin/env bash
set -euo pipefail
cmd="\${1:-}"
shift || true
if [ "$cmd" = "new" ]; then
  b=""
  prev=""
  for a in "$@"; do
    if [ "$prev" = "-b" ]; then b="$a"; break; fi
    prev="$a"
  done
  if [ -n "$b" ] && ! git show-ref --verify --quiet "refs/heads/$b"; then
    git branch "$b" HEAD
  fi
  if [ "\${ADVANCE_BRANCH:-0}" = "1" ] && [ -n "$b" ]; then
    # Advance branch to a distinct commit using plumbing so we don't touch checkout.
    tree=$(git rev-parse "$b^{tree}")
    parent=$(git rev-parse "$b")
    next=$(echo "extra" | git commit-tree "$tree" -p "$parent")
    git update-ref "refs/heads/$b" "$next"
  fi
  echo "simulated failure after branch creation" >&2
  exit 1
fi
exec git worktree "$cmd" "$@"
`;
    await writeFile(join(binDir, "git-twig"), script, "utf8");
    await chmod(join(binDir, "git-twig"), 0o755);
    const transport = withBinPath(binDir);

    // 1. Pre-existing branch stays untouched on failed reattach.
    await sh(`git -C ${shellQuote(repoDir)} branch feat/existing HEAD`);
    const reattachFx: Record<string, unknown> = {};
    await expect(
      gitTwigAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 1,
        branch: "feat/existing",
        reattach: true,
        shortId: "aaaa1111",
        root: shellQuote(dataDir),
        effects: reattachFx,
      } as never),
    ).rejects.toThrow(/simulated failure/);
    const cleanExisting = await cleanupFailedGitPrepare(transport, {
      projectPath: repoDir,
      projectId: "p1",
      number: 1,
      root: shellQuote(dataDir),
      useTwig: true,
      effects: reattachFx,
    } as never);
    expect(cleanExisting.ok).toBe(true);
    expect(
      (
        await sh(`git -C ${shellQuote(repoDir)} branch --list feat/existing`)
      ).trim(),
    ).toContain("feat/existing");

    // 2. Newly created untouched branch is CAS-deleted and verified absent.
    const untouchedFx: Record<string, unknown> = {};
    await expect(
      gitTwigAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 2,
        branch: "feat/new-untouched",
        shortId: "bbbb2222",
        root: shellQuote(dataDir),
        effects: untouchedFx,
      } as never),
    ).rejects.toThrow(/simulated failure/);
    const cleanUntouched = await cleanupFailedGitPrepare(transport, {
      projectPath: repoDir,
      projectId: "p1",
      number: 2,
      root: shellQuote(dataDir),
      useTwig: true,
      effects: untouchedFx,
    } as never);
    expect(cleanUntouched.ok).toBe(true);
    expect(
      (
        await sh(
          `git -C ${shellQuote(repoDir)} branch --list feat/new-untouched`,
        )
      ).trim(),
    ).toBe("");

    // 3. Newly created branch that advanced to a new commit is preserved and rollback is refused.
    const advTransport: SshTransport = {
      overSsh: false,
      home: dir,
      run: (cmd, opts) =>
        transport.run(`export ADVANCE_BRANCH=1\n${cmd}`, opts),
      close: async () => {},
    };
    const advancedFx: Record<string, unknown> = {};
    await expect(
      gitTwigAdapter.prepare(advTransport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 3,
        branch: "feat/new-advanced",
        shortId: "cccc3333",
        root: shellQuote(dataDir),
        effects: advancedFx,
      } as never),
    ).rejects.toThrow(/simulated failure/);
    const cleanAdvanced = await cleanupFailedGitPrepare(transport, {
      projectPath: repoDir,
      projectId: "p1",
      number: 3,
      root: shellQuote(dataDir),
      useTwig: true,
      effects: advancedFx,
    } as never);
    expect(cleanAdvanced.ok).toBe(false);
    expect(cleanAdvanced.reason ?? "").toContain("feat/new-advanced");
    expect(
      (
        await sh(
          `git -C ${shellQuote(repoDir)} branch --list feat/new-advanced`,
        )
      ).trim(),
    ).toContain("feat/new-advanced");
  });

  it(
    "retains task [blocked] without deleting forked LayerFS branch when branch fork succeeds but workspace mount fails, then recovers via update_task",
    async () => {
      const repoDir = join(dir, "lfs-mount-fail");
      const binDir = join(dir, "lfs-mf-bin");
      const stateDir = join(dir, "lfs-mf-state");
      const logPath = join(dir, "lfs-mf.log");
      await initGitRepo(repoDir);
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");
      await writeLayerfsSafetyShim(binDir, stateDir, logPath);
      const stateFile = join(stateDir, "state.json");
      await writeFile(
        stateFile,
        JSON.stringify({
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: {},
          statuses: {},
          mountExitCode: 1,
          mountStderr: "simulated fuse mount failure",
        }),
      );
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      let phase = 0;
      let retainedNum = 0;
      const notices: string[] = [];
      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("finished")
            : call("finish_task", { summary: "recovered on git-worktree" });
        }
        if (phase === 0) {
          phase = 1;
          return call("create_task", {
            title: "LayerFS mount fail",
            description: "Fork succeeds then mount fails",
          });
        }
        if (phase === 1 && req.lastRole === "toolResult") {
          phase = 2;
          return say("created");
        }
        if (phase === 2 && req.last.includes("remains [blocked]")) {
          notices.push(req.last);
          phase = 3;
          return call("update_task", {
            task: `#${retainedNum}`,
            workspace: "git-worktree",
            start: true,
          });
        }
        return say("ok");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "LfsMfRepo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      const sent = await w.send(group.id, "create lfs task");
      await w.settled(group.id, sent.replies[0]!.id);

      await until(() => {
        const list = w.host.product.board.list();
        if (list.length === 1) retainedNum = list[0]!.number;
        return list.length === 1 && list[0]!.status === "in_review";
      }, 20_000);

      expect(notices).toHaveLength(1);
      expect(notices[0]).toContain("was already forked");
      const stateAfter = JSON.parse(await readFile(stateFile, "utf8"));
      expect(
        Object.keys(stateAfter.branches["lab/web"]).length,
      ).toBeGreaterThan(1);
      expect(readLog(logPath).some((l) => l.startsWith("branch remove "))).toBe(
        false,
      );
    },
    timeout,
  );
});

describe("pR #1825 follow-up review regressions", () => {
  it(
    "finding 1: never unmounts or discards a foreign/missing-project LayerFS mount matching handle+path during prepare->cleanup or normal remove",
    async () => {
      const repoDir = join(dir, "f1-repo");
      const binDir = join(dir, "f1-bin");
      const stateDir = join(dir, "f1-state");
      const logPath = join(dir, "f1.log");
      await initGitRepo(repoDir);
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");
      await writeLayerfsSafetyShim(binDir, stateDir, logPath);
      const stateFile = join(stateDir, "state.json");
      const transport = withBinPath(binDir);
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      // 1a. End-to-end prepare -> automatic failed-prepare cleanup with mismatched & missing project.
      for (const [label, foreignProject] of [
        ["other-project", "other/app"],
        ["missing-project", undefined],
      ] as const) {
        let phase = 0;
        const notices: string[] = [];
        const { models } = scriptedModels((req) => {
          if (req.system.includes("In this task you are")) {
            return say("unexpected");
          }
          if (phase === 0) {
            phase = 1;
            return call("create_task", {
              title: `Conflict ${label}`,
              description: "Should not unmount foreign mount",
              workspace: "layerfs",
            });
          }
          if (phase === 1 && req.lastRole === "toolResult") {
            phase = 2;
            return say("created");
          }
          if (phase === 2 && req.last.includes("remains [blocked]")) {
            notices.push(req.last);
            return say("noted");
          }
          return say("ok");
        });

        await writeFile(
          stateFile,
          JSON.stringify({
            projects: { "lab/web": { state: "ready" } },
            branches: { "lab/web": { main: "11111111" } },
            mounts: {},
            statuses: {},
            statusPayloads: {},
          }),
        );
        await writeFile(logPath, "");

        const w = await world({ models });
        const ada = await w.agent("Ada");
        const project = await w.project({
          path: repoDir,
          name: `F1-${label}`,
        });
        const group = await w.group(project.id, [ada.id]);
        await w.watch(group.id);

        // First verify direct prepare -> cleanupFailedLayerfsPrepare and normal remove against a synthetic handle/path.
        const synthNumber = 77;
        const synthShortId = "7777aaaa";
        const synthWs = `host:${layerfsMountName(synthNumber, synthShortId)}`;
        const synthPath = join(
          w.host.dataDir,
          "worktrees",
          project.id,
          `task-${synthNumber}`,
        );
        await mkdir(synthPath, { recursive: true });
        const synthRow: Record<string, unknown> = {
          workspace: synthWs,
          sandbox: "host",
          branch: "foreign-branch",
          path: synthPath,
          ...(foreignProject === undefined ? {} : { project: foreignProject }),
        };
        const synthState = {
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: { [synthWs]: synthRow },
          statuses: {},
          statusPayloads: {
            [synthWs]: {
              partial: false,
              changes: [{ path: "/.eta/MEMORY.md", change: "modified" }],
            },
          },
        };
        await writeFile(stateFile, JSON.stringify(synthState));
        await writeFile(logPath, "");

        const fx: Record<string, unknown> = {};
        await expect(
          layerfsAdapter.prepare(transport, {
            projectPath: repoDir,
            projectId: project.id,
            number: synthNumber,
            branch: "task-conflict",
            shortId: synthShortId,
            root: shellQuote(w.host.dataDir),
            effects: fx,
          } as never),
        ).rejects.toThrow(/project/i);
        const cleanupRes = await cleanupFailedLayerfsPrepare(transport, {
          projectId: project.id,
          number: synthNumber,
          shortId: synthShortId,
          root: shellQuote(w.host.dataDir),
          effects: fx,
        });
        expect(cleanupRes.ok, `direct cleanup(${label})`).toBe(false);
        expect(
          readLog(logPath).some((l) => l.includes("workspace unmount")),
          `no direct unmount(${label})`,
        ).toBe(false);
        expect(
          readLog(logPath).some((l) => l.includes("--discard")),
          `no direct discard(${label})`,
        ).toBe(false);

        // Normal remove must also refuse when mount project mismatches or is missing.
        await writeFile(logPath, "");
        await expect(
          layerfsAdapter.remove(transport, {
            projectPath: repoDir,
            path: synthPath,
            number: synthNumber,
            shortId: synthShortId,
            branch: "foreign-branch",
          }),
          `remove(${label})`,
        ).rejects.toThrow(/project/i);
        expect(
          readLog(logPath).some((l) => l.includes("workspace unmount")),
          `no remove unmount(${label})`,
        ).toBe(false);
        expect(
          readLog(logPath).some((l) => l.includes("--discard")),
          `no remove discard(${label})`,
        ).toBe(false);

        // End-to-end TaskRunner automatic cleanup on initial creation: create directly as todo
        // (no backlog -> todo status row that would disqualify isInitialUnstartedCreation) and
        // seed the colliding foreign mount synchronously before TaskRunner.#drive yields.
        const seeded = w.host.product.board.create(
          {
            title: `Preseed ${label}`,
            conversationId: group.id,
            workspace: "worktree",
            workspaceAdapter: "layerfs",
            status: "todo",
          },
          { kind: "agent", agentId: ada.id },
        );
        const wsName = layerfsMountName(seeded.number, seeded.id.slice(0, 8));
        const ws = `host:${wsName}`;
        const mountPath = join(
          w.host.dataDir,
          "worktrees",
          project.id,
          `task-${seeded.number}`,
        );
        mkdirSync(mountPath, { recursive: true });
        const mountRow: Record<string, unknown> = {
          workspace: ws,
          sandbox: "host",
          branch: "foreign-branch",
          path: mountPath,
          ...(foreignProject === undefined ? {} : { project: foreignProject }),
        };
        const foreignState = {
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: { [ws]: mountRow },
          statuses: {},
          statusPayloads: {
            [ws]: {
              partial: false,
              changes: [{ path: "/.eta/MEMORY.md", change: "modified" }],
            },
          },
        };
        writeFileSync(stateFile, JSON.stringify(foreignState));
        writeFileSync(logPath, "");
        await until(
          () => {
            const d = w.host.product.board.detail(seeded.id);
            return d?.status === "blocked";
          },
          15_000,
          () =>
            JSON.stringify({
              status: w.host.product.board.detail(seeded.id)?.status,
              runs: w.host.product.board.detail(seeded.id)?.runs,
              log: readLog(logPath),
            }),
        );
        const stateAfter = JSON.parse(await readFile(stateFile, "utf8"));
        expect(stateAfter.mounts[ws], `mount kept e2e(${label})`).toBeDefined();
        expect(
          readLog(logPath).some((l) => l.includes("workspace unmount")),
          `no e2e unmount(${label})`,
        ).toBe(false);
        expect(
          readLog(logPath).some((l) => l.includes("--discard")),
          `no e2e discard(${label})`,
        ).toBe(false);
        const detail = w.host.product.board.detail(seeded.id);
        expect(detail?.status).toBe("blocked");
        const failedBody =
          w.host.product.board
            .activity(seeded.id)
            .find((a) => a.kind === "run_failed")?.body ?? "";
        expect(failedBody).toMatch(/project/i);
        void notices;
      }

      // 1b. Normal remove when project binding is missing from projectPath must also refuse.
      const unboundDir = join(dir, "f1-unbound");
      await mkdir(unboundDir, { recursive: true });
      const uName = layerfsMountName(9, "9999aaaa");
      const uWs = `host:${uName}`;
      const uPath = join(dir, "f1-unbound-mount");
      await mkdir(uPath, { recursive: true });
      await writeFile(
        stateFile,
        JSON.stringify({
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: {
            [uWs]: {
              workspace: uWs,
              sandbox: "host",
              project: "lab/web",
              branch: "task-9",
              path: uPath,
            },
          },
          statuses: {},
          statusPayloads: {
            [uWs]: {
              partial: false,
              changes: [{ path: "/.eta/MEMORY.md", change: "modified" }],
            },
          },
        }),
      );
      await writeFile(logPath, "");
      await expect(
        layerfsAdapter.remove(transport, {
          projectPath: unboundDir,
          path: uPath,
          number: 9,
          shortId: "9999aaaa",
          branch: "task-9",
        }),
      ).rejects.toThrow(/project/i);
      expect(
        readLog(logPath).some((l) => l.includes("workspace unmount")),
      ).toBe(false);

      // 1c. Positive control: matching project binding still unmounts cleanly.
      await writeFile(logPath, "");
      expect(
        await layerfsAdapter.remove(transport, {
          projectPath: repoDir,
          path: uPath,
          number: 9,
          shortId: "9999aaaa",
          branch: "task-9",
        }),
      ).toBe("removed");
      expect(
        readLog(logPath).some(
          (l) => l.includes("workspace unmount") && l.includes("--discard"),
        ),
      ).toBe(true);
    },
    timeout,
  );

  it(
    "finding 2: preserves concurrently raced same-SHA Git branch and fails closed on worktree list error, while still rolling back side-effect-free failures",
    async () => {
      const repoDir = join(dir, "f2-repo");
      const binDir = join(dir, "f2-bin");
      const dataDir = join(dir, "f2-data");
      await initGitRepo(repoDir);
      await mkdir(binDir, { recursive: true });

      const shimScript = `#!/usr/bin/env bash
set -euo pipefail
cmd="\${1:-}"
shift || true
if [ "$cmd" = "new" ]; then
  b=""
  prev=""
  for a in "$@"; do
    if [ "$prev" = "-b" ]; then b="$a"; break; fi
    prev="$a"
  done
  if [ "\${RACE_FOREIGN:-0}" = "1" ] && [ -n "$b" ]; then
    # Simulate another process creating the branch at the exact same HEAD SHA without Eta's claim marker.
    env -u GIT_COMMITTER_EMAIL -u GIT_CONFIG_COUNT -u GIT_CONFIG_KEY_0 -u GIT_CONFIG_VALUE_0 git branch "$b" HEAD
    echo "fatal: a branch named '$b' already exists" >&2
    exit 128
  fi
  if [ "\${CREATE_CLAIMED:-0}" = "1" ] && [ -n "$b" ]; then
    git branch "$b" HEAD
    echo "simulated failure after claimed branch creation" >&2
    exit 1
  fi
  echo "simulated side-effect-free twig failure" >&2
  exit 1
fi
exec git worktree "$cmd" "$@"
`;
      await writeFile(join(binDir, "git-twig"), shimScript, "utf8");
      await chmod(join(binDir, "git-twig"), 0o755);
      const binTransport = withBinPath(binDir);

      // 2a. Concurrent race creating same-name branch at same HEAD SHA without claim marker.
      const raceTransport: SshTransport = {
        overSsh: false,
        home: dir,
        run: (cmd, opts) =>
          binTransport.run(`export RACE_FOREIGN=1\n${cmd}`, opts),
        close: async () => {},
      };
      const raceFx: Record<string, unknown> = {};
      await expect(
        gitTwigAdapter.prepare(raceTransport, {
          projectPath: repoDir,
          projectId: "p1",
          number: 1,
          branch: "feat/raced",
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
          effects: raceFx,
        } as never),
      ).rejects.toThrow(/already exists/);
      const cleanRace = await cleanupFailedGitPrepare(binTransport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 1,
        root: shellQuote(dataDir),
        useTwig: true,
        effects: raceFx,
      });
      expect(cleanRace.ok).toBe(false);
      expect(cleanRace.reason ?? "").toMatch(/FOREIGN_BRANCH|preserved/i);
      expect(
        (
          await sh(`git -C ${shellQuote(repoDir)} branch --list feat/raced`)
        ).trim(),
      ).toContain("feat/raced");

      // 2b. git worktree list --porcelain failure during cleanup after claimed branch creation.
      const claimedTransport: SshTransport = {
        overSsh: false,
        home: dir,
        run: (cmd, opts) =>
          binTransport.run(`export CREATE_CLAIMED=1\n${cmd}`, opts),
        close: async () => {},
      };
      const listFailFx: Record<string, unknown> = {};
      await expect(
        gitTwigAdapter.prepare(claimedTransport, {
          projectPath: repoDir,
          projectId: "p1",
          number: 2,
          branch: "feat/list-fail",
          shortId: "bbbb2222",
          root: shellQuote(dataDir),
          effects: listFailFx,
        } as never),
      ).rejects.toThrow(/simulated failure after claimed branch/);
      const listFailTransport: SshTransport = {
        overSsh: false,
        home: dir,
        async run(cmd, opts) {
          if (cmd.includes("git worktree list --porcelain")) {
            return {
              code: 128,
              stdout: "",
              stderr: "fatal: worktree list failed",
            };
          }
          return await binTransport.run(cmd, opts);
        },
        async close() {},
      };
      const cleanListFail = await cleanupFailedGitPrepare(listFailTransport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 2,
        root: shellQuote(dataDir),
        useTwig: true,
        effects: listFailFx,
      });
      expect(cleanListFail.ok).toBe(false);
      expect(cleanListFail.reason ?? "").toMatch(/WT_LIST_FAILED|preserved/i);
      expect(
        (
          await sh(`git -C ${shellQuote(repoDir)} branch --list feat/list-fail`)
        ).trim(),
      ).toContain("feat/list-fail");

      // 2c. Side-effect-free failure still returns ok: true and allows full primary rollback.
      const cleanNoopFx: Record<string, unknown> = {};
      await expect(
        gitTwigAdapter.prepare(binTransport, {
          projectPath: repoDir,
          projectId: "p1",
          number: 3,
          branch: "feat/noop",
          shortId: "cccc3333",
          root: shellQuote(dataDir),
          effects: cleanNoopFx,
        } as never),
      ).rejects.toThrow(/side-effect-free/);
      const cleanNoop = await cleanupFailedGitPrepare(binTransport, {
        projectPath: repoDir,
        projectId: "p1",
        number: 3,
        root: shellQuote(dataDir),
        useTwig: true,
        effects: cleanNoopFx,
      });
      expect(cleanNoop.ok).toBe(true);

      // End-to-end: side-effect-free failure rolls back the task cleanly via TaskRunner.
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;
      const { models } = scriptedModels((req) => {
        if (req.lastRole === "toolResult") return say("ok");
        if (req.last.includes("make task")) {
          return call("create_task", {
            title: "Noop rollback",
            description: "Should roll back cleanly",
            workspace: "git-twig",
          });
        }
        return say("noted");
      });
      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "F2Repo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);
      const sent = await w.send(group.id, "make task");
      await w.settled(group.id, sent.replies[0]!.id);
      await until(() => w.host.product.board.list().length === 0, 15_000);
      expect(w.host.product.board.list()).toHaveLength(0);
    },
    timeout,
  );

  it("finding 3a: sends receiver-accurate rolled-back subtask guidance to parent executor and recovers via ask_group preserving parent-child relation", async () => {
    const repoDir = join(dir, "f3a-repo");
    const binDir = join(dir, "f3a-bin");
    const counterFile = join(dir, "f3a-count");
    await initGitRepo(repoDir);
    await mkdir(binDir, { recursive: true });
    await writeFile(counterFile, "0");
    const twigScript = `#!/usr/bin/env bash
set -euo pipefail
cmd="\${1:-}"
shift || true
case "$cmd" in
  new)
    n=$(cat ${shellQuote(counterFile.replaceAll("\\", "/"))})
    n=$((n + 1))
    echo "$n" > ${shellQuote(counterFile.replaceAll("\\", "/"))}
    if [ "$n" -eq 1 ]; then
      exec git worktree add "$@"
    fi
    echo "simulated twig failure on subtask" >&2
    exit 1
    ;;
  remove)
    exec git worktree remove "$@"
    ;;
  *)
    exec git worktree "$cmd" "$@"
    ;;
esac
`;
    await writeFile(join(binDir, "git-twig"), twigScript, "utf8");
    await chmod(join(binDir, "git-twig"), 0o755);
    process.env.PATH = `${binDir}${delimiter}${savedPath}`;

    let capDispatched = false;
    let subtaskAttempted = false;
    let parkedOnce = false;
    let parentAskedGroup = false;
    let groupAskedInfo = false;
    let groupRecreated = false;
    const parentNotices: string[] = [];
    let groupConvId = "";
    let parentNum = 0;

    const { models } = scriptedModels((req) => {
      if (req.system.includes("In this task you are")) {
        const isParent =
          req.last.includes("Captain parent 3a") ||
          req.transcript.some((line) => line.includes("Captain parent 3a"));
        if (isParent) {
          const seenRollback =
            req.last.includes("rolled back") ||
            req.transcript.some((line) => line.includes("rolled back"));
          if (seenRollback && !parentAskedGroup) {
            parentNotices.push(req.last);
            parentAskedGroup = true;
            return call("ask_group", {
              question:
                "Subtask #2 rolled back on git-twig; please call workspace_info and re-create it with parent #1 on git-worktree.",
              mention: ["Ada"],
            });
          }
          if (
            parentAskedGroup &&
            req.lastRole === "toolResult" &&
            req.last.includes("Posted your question")
          ) {
            return call("wait_external", {
              summary: "wait for group reply",
              watch: {
                mode: "event",
                condition: { kind: "reply" },
                timeoutMs: 60_000,
              },
            });
          }
          if (
            req.lastRole === "toolResult" &&
            req.last.includes("Waiting on ")
          ) {
            return say("parked");
          }
          if (parentAskedGroup && req.last.includes("Recovered subtask")) {
            return call("finish_task", {
              summary: "subtask recovered via ask_group",
            });
          }
          if (!subtaskAttempted) {
            subtaskAttempted = true;
            return call("create_subtask", {
              title: "Failing subtask",
              description: "Initial prepare fails on git-twig",
            });
          }
          if (!parkedOnce && req.lastRole === "toolResult") {
            parkedOnce = true;
            return call("wait_external", {
              summary: "wait for subtask",
              watch: {
                mode: "event",
                condition: { kind: "subtasks_done" },
                timeoutMs: 60_000,
              },
            });
          }
          return call("finish_task", { summary: "parent complete" });
        }
        // Replacement subtask #3 completes.
        return req.lastRole === "toolResult"
          ? say("subtask done")
          : call("finish_task", { summary: "recreated subtask done" });
      }
      if (
        req.agent === "Captain" ||
        req.system.includes("You are Captain") ||
        req.tools.includes("dispatch_task")
      ) {
        if (!capDispatched) {
          capDispatched = true;
          return call("dispatch_task", {
            conversationId: groupConvId,
            title: "Captain parent 3a",
            description: "Splits into subtask",
          });
        }
        return say("captain ok");
      }
      // Group @Ada handles ask_group handoff.
      if (
        req.agent === "Ada" &&
        (req.last.includes("re-create") || (groupAskedInfo && !groupRecreated))
      ) {
        if (!groupAskedInfo) {
          groupAskedInfo = true;
          return call("workspace_info", {});
        }
        if (!groupRecreated) {
          groupRecreated = true;
          return call("create_task", {
            title: "Recovered subtask",
            description: "Runs on git-worktree under parent",
            parent: `#${parentNum}`,
            workspace: "git-worktree",
          });
        }
      }
      return say("group ok");
    });

    const w = await world({ models, captain: true });
    const ada = await w.agent("Ada");
    const project = await w.project({ path: repoDir, name: "F3aRepo" });
    const group = await w.group(project.id, [ada.id]);
    groupConvId = group.id;
    const capConv = (await w.host.product.captain.conversation())
      .conversationId;
    await w.watch(capConv);
    await w.watch(group.id);

    const sent = await w.send(capConv, "dispatch parent 3a");
    await w.settled(capConv, sent.replies[0]!.id);

    await until(
      () => {
        const list = w.host.product.board.list();
        const parent = list.find((t) => t.title === "Captain parent 3a");
        if (parent) parentNum = parent.number;
        return (
          groupRecreated &&
          list.some(
            (t) => t.title === "Recovered subtask" && t.status === "in_review",
          )
        );
      },
      30_000,
      () =>
        JSON.stringify({
          parentAskedGroup,
          groupAskedInfo,
          groupRecreated,
          parentNoticesLen: parentNotices.length,
          tasks: w.host.product.board
            .list()
            .map((t) => ({ n: t.number, title: t.title, status: t.status })),
        }),
    );

    expect(parentNotices).toHaveLength(1);
    const notice = parentNotices[0]!;
    expect(notice).toMatch(/ask_group/);
    expect(notice).toMatch(/parent.*#1|"#1"/);
    expect(notice).toMatch(/not available|unavailable/i);
    expect(notice).toMatch(/update_task.*only|edits parent/i);
    expect(notice).toMatch(/create_subtask.*inherits/i);
    expect(notice).toMatch(/reply/i);
    expect(groupAskedInfo).toBe(true);

    const list = w.host.product.board.list();
    const parent = list.find((t) => t.title === "Captain parent 3a")!;
    const child = list.find((t) => t.title === "Recovered subtask")!;
    expect(child.parentId).toBe(parent.id);
    expect(w.host.product.board.detail(child.id)?.workspace.adapter).toBe(
      "git-worktree",
    );
    const parentCard = w
      .rows(group.id)
      .find(
        (row) => row.kind === "task_card" && row.data.taskId === parent.id,
      )!;
    expect(parentCard?.data.deleted).not.toBe(true);
    expect(w.host.product.captain.store.assignments(10)[0]?.status).not.toBe(
      "cancelled",
    );
  }, 60_000);

  it("finding 3b: sends receiver-accurate retained [blocked] subtask guidance to parent executor and recovers subtask in place via ask_group", async () => {
    const repoDir = join(dir, "f3b-repo");
    await initGitRepo(repoDir);

    let groupPhase = 0;
    let subtaskAttempted = false;
    let parkedOnce = false;
    let parentAskedGroup = false;
    let groupAskedInfo = false;
    let groupUpdatedChild = false;
    const parentNotices: string[] = [];
    let blockedChildNum = 0;
    let dataDirPath = "";
    let projectId = "";

    const { models } = scriptedModels((req) => {
      if (req.system.includes("In this task you are")) {
        const isParent =
          req.last.includes("Group parent 3b") ||
          req.transcript.some((line) => line.includes("Group parent 3b"));
        if (isParent) {
          const seenBlocked =
            req.last.includes("remains [blocked]") ||
            req.transcript.some((line) => line.includes("remains [blocked]"));
          if (seenBlocked && !parentAskedGroup) {
            parentNotices.push(req.last);
            parentAskedGroup = true;
            return call("ask_group", {
              question: `Subtask #${blockedChildNum} is blocked after failed rollback; please inspect workspace_info and recover #${blockedChildNum} in place with update_task.`,
              mention: ["Ada"],
            });
          }
          if (
            parentAskedGroup &&
            req.lastRole === "toolResult" &&
            req.last.includes("Posted your question")
          ) {
            return call("wait_external", {
              summary: "wait for blocked subtask recovery",
              watch: {
                mode: "event",
                condition: { kind: "subtasks_done" },
                timeoutMs: 60_000,
              },
            });
          }
          if (!subtaskAttempted) {
            subtaskAttempted = true;
            return call("create_subtask", {
              title: "Dirty partial subtask",
              description: "Hits partial dir conflict",
            });
          }
          if (!parkedOnce && req.lastRole === "toolResult") {
            parkedOnce = true;
            return call("wait_external", {
              summary: "wait for subtask",
              watch: {
                mode: "event",
                condition: { kind: "subtasks_done" },
                timeoutMs: 60_000,
              },
            });
          }
          return call("finish_task", { summary: "parent done" });
        }
        // Child #2 runs after recovery.
        return req.lastRole === "toolResult"
          ? say("child done")
          : call("finish_task", { summary: "recovered in place" });
      }
      if (req.agent === "Ada") {
        if (groupPhase === 0) {
          groupPhase = 1;
          return call("create_task", {
            title: "Group parent 3b",
            description: "Creates subtask with dirty partial dir",
            workspace: "git-worktree",
          });
        }
        if (
          req.last.includes("recover #") ||
          (groupAskedInfo && !groupUpdatedChild)
        ) {
          if (!groupAskedInfo) {
            groupAskedInfo = true;
            return call("workspace_info", {});
          }
          if (!groupUpdatedChild) {
            groupUpdatedChild = true;
            return call("update_task", {
              task: `#${blockedChildNum}`,
              workspace: "git-worktree",
              start: true,
            });
          }
        }
      }
      return say("group ok");
    });

    const w = await world({ models });
    dataDirPath = w.host.dataDir;
    const ada = await w.agent("Ada");
    const project = await w.project({ path: repoDir, name: "F3bRepo" });
    projectId = project.id;
    const group = await w.group(project.id, [ada.id]);
    await w.watch(group.id);

    // Pre-create a dirty non-worktree directory at task-2 so subtask #2 fails initial prepare and stays [blocked].
    const dirtyTask2 = join(dataDirPath, "worktrees", projectId, "task-2");
    await mkdir(dirtyTask2, { recursive: true });
    await writeFile(join(dirtyTask2, "partial.txt"), "keep me");

    const sent = await w.send(group.id, "start parent 3b");
    await w.settled(group.id, sent.replies[0]!.id);

    await until(
      () => {
        const child = w.host.product.board
          .list()
          .find((t) => t.title === "Dirty partial subtask");
        if (child) blockedChildNum = child.number;
        return child?.status === "blocked" && parentAskedGroup;
      },
      30_000,
      () =>
        JSON.stringify({
          parentAskedGroup,
          groupAskedInfo,
          groupUpdatedChild,
          parentNoticesLen: parentNotices.length,
          tasks: w.host.product.board
            .list()
            .map((t) => ({ n: t.number, title: t.title, status: t.status })),
        }),
    );

    expect(parentNotices).toHaveLength(1);
    const notice = parentNotices[0]!;
    expect(notice).toMatch(/ask_group/);
    expect(notice).toMatch(/do not call update_task|only modifies parent/i);
    expect(notice).toMatch(/wait_external/);
    expect(notice).toContain(`#${blockedChildNum}`);

    // Clear dirty dir, then ensure group @Ada recovers subtask #2 in place (retrying once if Ada raced before rm).
    await rm(dirtyTask2, { recursive: true, force: true });
    await until(() => groupUpdatedChild, 5_000).catch(() => {});
    const childNow = w.host.product.board
      .list()
      .find((t) => t.title === "Dirty partial subtask");
    if (childNow?.status === "blocked") {
      groupUpdatedChild = false;
      const recovery = await w.send(
        group.id,
        `@Ada please recover #${blockedChildNum} now that partial.txt is cleared`,
      );
      await w.settled(group.id, recovery.replies[0]!.id);
    }

    await until(
      () => {
        const child = w.host.product.board
          .list()
          .find((t) => t.title === "Dirty partial subtask");
        return child?.status === "in_review";
      },
      30_000,
      () =>
        JSON.stringify({
          groupAskedInfo,
          groupUpdatedChild,
          tasks: w.host.product.board
            .list()
            .map((t) => ({ n: t.number, title: t.title, status: t.status })),
        }),
    );
    const parent = w.host.product.board
      .list()
      .find((t) => t.title === "Group parent 3b")!;
    const child = w.host.product.board
      .list()
      .find((t) => t.title === "Dirty partial subtask")!;
    expect(child.parentId).toBe(parent.id);
  }, 60_000);

  it(
    "finding 4: preserves retry cleanupError across snapshot restore and refuses switching adapters while failed LayerFS mount residue or list error remains",
    async () => {
      const repoDir = join(dir, "f4-repo");
      const binDir = join(dir, "f4-bin");
      const stateDir = join(dir, "f4-state");
      const logPath = join(dir, "f4.log");
      await initGitRepo(repoDir);
      await writeFile(join(repoDir, ".layerfs"), "lab/web\n");
      await writeLayerfsSafetyShim(binDir, stateDir, logPath);
      const stateFile = join(stateDir, "state.json");
      await writeFile(
        stateFile,
        JSON.stringify({
          projects: { "lab/web": { state: "ready" } },
          branches: { "lab/web": { main: "11111111" } },
          mounts: {},
          statuses: {},
          statusPayloads: {},
          mountExitCode: 1,
          mountLeaveActive: true,
          mountLeaveDirty: true,
          mountStderr: "simulated mount failure leaving dirty active mount",
        }),
      );
      process.env.PATH = `${binDir}${delimiter}${savedPath}`;

      const retryNotices: string[] = [];
      const { models } = scriptedModels((req) => {
        if (req.system.includes("In this task you are")) {
          return req.lastRole === "toolResult"
            ? say("done")
            : call("finish_task", { summary: "completed on git-worktree" });
        }
        if (req.last.includes("retry failed")) {
          retryNotices.push(req.last);
          return say("saw retry failure");
        }
        return say("ok");
      });

      const w = await world({ models });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir, name: "F4Repo" });
      const group = await w.group(project.id, [ada.id]);
      await w.watch(group.id);

      // Seed an existing unstarted Git task with prior comment history.
      const task = w.host.product.board.create(
        {
          title: "Retry residue task",
          conversationId: group.id,
          workspace: "worktree",
          workspaceAdapter: "git-worktree",
          status: "backlog",
        },
        { kind: "agent", agentId: ada.id },
      );
      w.host.product.board.comment(task.id, "important prior history", {
        kind: "user",
        agentId: null,
      });
      w.host.product.board.update(
        task.id,
        { status: "blocked" },
        { kind: "user", agentId: null },
      );

      // Switch to layerfs and start: fork succeeds, mount fails leaving active dirty mount.
      w.host.product.board.update(
        task.id,
        { workspaceSelection: { mode: "worktree", adapter: "layerfs" } },
        { kind: "agent", agentId: ada.id },
        { start: true },
      );
      await until(() => {
        const d = w.host.product.board.detail(task.id);
        return (
          d?.status === "blocked" &&
          d.workspace.adapter === "git-worktree" &&
          d.runs.length === 1 &&
          d.runs[0]!.status === "failed" &&
          retryNotices.length >= 1
        );
      }, 20_000);

      const detailAfterFail = w.host.product.board.detail(task.id)!;
      expect(detailAfterFail.number).toBe(task.number);
      expect(detailAfterFail.workspace.adapter).toBe("git-worktree");
      const activity = w.host.product.board.activity(task.id);
      expect(
        activity.some((a) => a.body?.includes("important prior history")),
      ).toBe(true);
      const blockedStatus = activity.filter((a) => a.kind === "status").at(-1);
      expect(blockedStatus?.data?.cleanupError).toBeDefined();
      expect(String(blockedStatus?.data?.cleanupError)).toMatch(
        /uncommitted changes/i,
      );
      expect(String(blockedStatus?.data?.cleanupError)).toMatch(
        /was also already forked/i,
      );
      const runFailed = activity.find((a) => a.kind === "run_failed");
      expect(runFailed?.body ?? "").toMatch(/cleanup|residue/i);
      expect(retryNotices.join("\n")).toMatch(/cleanup|residue/i);

      // While active LayerFS mount remains, switching to git-worktree must be refused!
      const resolver = workspaceTaskResolver({
        tasks: new TaskStore(w.host.db),
        projects: new ProjectStore(w.host.db),
        machines: new MachineStore(w.host.db),
        transport: () => withBinPath(binDir),
        dataDir: w.host.dataDir,
      });
      await expect(resolver(task.id, "git-worktree")).rejects.toThrow(
        /LayerFS mount|still exists/i,
      );

      // While workspace list fails, switching must also be refused!
      const curState = JSON.parse(await readFile(stateFile, "utf8"));
      await writeFile(
        stateFile,
        JSON.stringify({ ...curState, listExitCode: 1 }),
      );
      await expect(resolver(task.id, "git-worktree")).rejects.toThrow(
        /list failed|LayerFS/i,
      );

      // Clear active mount and list error (leaving the non-mounted forked branch intact).
      await writeFile(
        stateFile,
        JSON.stringify({
          ...curState,
          mounts: {},
          statusPayloads: {},
          listExitCode: undefined,
        }),
      );
      const resolved = await resolver(task.id, "git-worktree");
      expect(resolved).toEqual({ mode: "worktree", adapter: "git-worktree" });

      // Now switch back to git-worktree and finish preserving #1 and prior history.
      w.host.product.board.update(
        task.id,
        { workspaceSelection: { mode: "worktree", adapter: "git-worktree" } },
        { kind: "agent", agentId: ada.id },
        { start: true },
      );
      await until(() => {
        const d = w.host.product.board.detail(task.id);
        return d?.status === "in_review" && d.runStatus === "completed";
      }, 20_000);
      const finalDetail = w.host.product.board.detail(task.id)!;
      expect(finalDetail.id).toBe(task.id);
      expect(finalDetail.number).toBe(task.number);
      expect(
        w.host.product.board
          .activity(task.id)
          .some((a) => a.body?.includes("important prior history")),
      ).toBe(true);
    },
    timeout,
  );
});
