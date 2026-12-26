import type { SshTransport } from "@eta/ssh";
import { existsSync, readFileSync } from "node:fs";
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
