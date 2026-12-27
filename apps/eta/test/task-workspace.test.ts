import type { SshTransport } from "@eta/ssh";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConversationStore } from "../src/conversations/store";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import {
  defaultWorkspaceRegistry,
  prepareWorktree,
  workspaceChooser,
} from "../src/tasks/workspace";
import { jjAdapter } from "../src/tasks/workspaces";

const transport = new LocalTransport();
const gitTimeout = process.platform === "win32" ? 60_000 : undefined;

const sh = async (cmd: string) => {
  const result = await transport.run(cmd, { timeoutMs: 30_000 });
  if (result.code !== 0) throw new Error(result.stderr);
  return result.stdout;
};

const noCommitsError = (path: string): string =>
  `${path} has no commits yet, so a git worktree cannot be created; use local mode or make an initial commit first`;

let dir: string;
const open: ReturnType<typeof openDatabase>[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-workspace-"));
});

afterEach(async () => {
  for (const db of open.splice(0)) db.close();
  await rm(dir, { recursive: true, force: true });
});

function seedChooser(
  projectPath: string,
  customTransport: SshTransport = transport,
) {
  const db = openDatabase(":memory:");
  open.push(db);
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
    name: "Repo",
  });
  const conversation = conversations.create({
    projectId: project.id,
    kind: "group",
    name: "Plan",
    agentIds: [],
  });
  return {
    conversationId: conversation.id,
    project,
    choose: workspaceChooser({
      conversations,
      projects,
      machines,
      transport: () => customTransport,
    }),
  };
}

describe("workspaceChooser and prepareWorktree", () => {
  it(
    "falls back to local mode with no side effects for an empty git repo and rejects explicit worktree requests",
    async () => {
      const repoDir = join(dir, "empty-repo");
      const dataDir = join(dir, ".eta");
      await mkdir(repoDir, { recursive: true });
      await sh(`cd ${shellQuote(repoDir)} && git init -q`);

      const { conversationId, project, choose } = seedChooser(repoDir);

      await expect(choose(conversationId, undefined)).resolves.toBe("local");
      await expect(choose(conversationId, "local")).resolves.toBe("local");
      await expect(choose(conversationId, "worktree")).rejects.toThrow(
        noCommitsError(repoDir),
      );

      // Zero side effects: HEAD stays unborn, tree stays clean, no branches exist.
      const headCheck = await transport.run(
        `cd ${shellQuote(repoDir)} && git rev-parse --verify HEAD >/dev/null 2>&1`,
      );
      expect(headCheck.code).not.toBe(0);
      expect(
        (
          await sh(`cd ${shellQuote(repoDir)} && git status --porcelain`)
        ).trim(),
      ).toBe("");
      expect(
        (
          await sh(
            `cd ${shellQuote(repoDir)} && git for-each-ref --format='%(refname)' refs/heads`,
          )
        ).trim(),
      ).toBe("");

      for (const base of [undefined, "", "main"] as const) {
        await expect(
          prepareWorktree(transport, {
            projectPath: repoDir,
            projectId: project.id,
            number: 1,
            branch: "feat/empty-repo",
            root: shellQuote(dataDir),
            ...(base === undefined ? {} : { base }),
          }),
        ).rejects.toThrow(noCommitsError(repoDir));
      }
      expect(existsSync(join(dataDir, "worktrees"))).toBe(false);
    },
    gitTimeout,
  );

  it(
    "falls back to local mode and rejects explicit worktree requests for a non-git directory",
    async () => {
      const plainDir = join(dir, "plain");
      const dataDir = join(dir, ".eta");
      await mkdir(plainDir, { recursive: true });

      const { conversationId, project, choose } = seedChooser(plainDir);

      await expect(choose(conversationId, undefined)).resolves.toBe("local");
      await expect(choose(conversationId, "worktree")).rejects.toThrow(
        /is not a git repository/,
      );
      await expect(
        prepareWorktree(transport, {
          projectPath: plainDir,
          projectId: project.id,
          number: 2,
          branch: "feat/plain",
          root: shellQuote(dataDir),
        }),
      ).rejects.toThrow(/is not a git repository/);
    },
    gitTimeout,
  );

  it(
    "keeps worktree default and creation for a git repository with commits",
    async () => {
      const repoDir = join(dir, "repo");
      const dataDir = join(dir, ".eta");
      await mkdir(repoDir, { recursive: true });
      await sh(
        `cd ${shellQuote(repoDir)} && git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init`,
      );

      const { conversationId, project, choose } = seedChooser(repoDir);

      await expect(choose(conversationId, undefined)).resolves.toBe("worktree");
      await expect(choose(conversationId, "worktree")).resolves.toBe(
        "worktree",
      );
      await expect(choose(conversationId, "local")).resolves.toBe("local");

      const made = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 3,
        branch: "feat/init-repo",
        root: shellQuote(dataDir),
      });
      expect(existsSync(made.path)).toBe(true);
      expect(made.branch).toBe("feat/init-repo");
      expect(
        (
          await sh(
            `cd ${shellQuote(made.path)} && git rev-parse --abbrev-ref HEAD`,
          )
        ).trim(),
      ).toBe("feat/init-repo");

      // A missing explicit base on a repo with commits reports git's invalid reference error, not no-commits.
      let missingBaseMessage = "";
      try {
        await prepareWorktree(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 4,
          branch: "feat/missing-base",
          root: shellQuote(dataDir),
          base: "no-such-branch",
        });
      } catch (error) {
        missingBaseMessage =
          error instanceof Error ? error.message : String(error);
      }
      expect(missingBaseMessage).not.toBe("");
      expect(missingBaseMessage).not.toContain("has no commits yet");
      expect(missingBaseMessage).toMatch(/invalid reference/i);

      // A resolvable explicit base still works even when checkout HEAD is on an unborn orphan branch.
      await sh(`cd ${shellQuote(repoDir)} && git checkout -q --orphan unborn`);
      const fromBase = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 5,
        branch: "feat/from-base",
        root: shellQuote(dataDir),
        base: "main",
      });
      expect(existsSync(fromBase.path)).toBe(true);
      expect(fromBase.branch).toBe("feat/from-base");
    },
    gitTimeout,
  );

  it("keeps the choice when the machine cannot be reached", async () => {
    const offline: SshTransport = {
      overSsh: false,
      home: dir,
      async run() {
        return { code: 127, stdout: "", stderr: "offline" };
      },
      async close() {},
    };
    const { conversationId, choose } = seedChooser(
      join(dir, "remote"),
      offline,
    );

    await expect(choose(conversationId, undefined)).resolves.toBe("worktree");
    await expect(choose(conversationId, "worktree")).resolves.toBe("worktree");
  });
});

const hasJj = (await transport.run("command -v jj >/dev/null 2>&1")).code === 0;

describe.runIf(hasJj)("jj workspace adapter", () => {
  it(
    "detects, creates, deduplicates, inspects, removes, and reattaches jj workspaces in a colocated repo",
    async () => {
      const repoDir = join(dir, "jj-colocated");
      const subDir = join(repoDir, "packages", "web");
      const dataDir = join(dir, ".eta");
      await mkdir(subDir, { recursive: true });
      await sh(
        `cd ${shellQuote(repoDir)} && jj --no-pager git init --colocate . && jj --no-pager config set --repo user.name t && jj --no-pager config set --repo user.email t@t`,
      );
      await writeFile(join(repoDir, "README.md"), "hello\n");
      await sh(
        `cd ${shellQuote(repoDir)} && jj --no-pager describe -m init && jj --no-pager new && jj --no-pager bookmark create main -r @-`,
      );

      const { conversationId, project, choose } = seedChooser(subDir);
      await expect(choose(conversationId, undefined)).resolves.toBe("worktree");
      await expect(choose(conversationId, "worktree")).resolves.toBe(
        "worktree",
      );

      const inspected = await defaultWorkspaceRegistry.inspect(
        transport,
        subDir,
      );
      expect(inspected.recommended).toBe("jj");
      expect(inspected.defaultBranch).toBe("main");
      expect(inspected.adapters.find((a) => a.id === "jj")?.available).toBe(
        true,
      );
      await expect(
        defaultWorkspaceRegistry.resolveSelection(transport, subDir, "auto"),
      ).resolves.toEqual({ mode: "worktree", adapter: "jj" });

      // Create workspace from subdirectory with explicit base
      const made = await jjAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: project.id,
        number: 1,
        branch: "feat/jj-demo",
        base: "main",
        root: shellQuote(dataDir),
      });
      expect(existsSync(made.path)).toBe(true);
      expect(existsSync(join(made.path, ".jj"))).toBe(true);
      expect(made.cwd).toBe(join(made.path, "packages", "web"));
      expect(made.branch).toBe("feat/jj-demo");

      // Idempotent call on existing workspace keeps the same bookmark
      const again = await jjAdapter.prepare(transport, {
        projectPath: subDir,
        projectId: project.id,
        number: 1,
        branch: "feat/other",
        root: shellQuote(dataDir),
      });
      expect(again.path).toBe(made.path);
      expect(again.branch).toBe("feat/jj-demo");

      // Second task requesting the same bookmark deduplicates to -2
      const second = await jjAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 2,
        branch: "feat/jj-demo",
        base: "main",
        root: shellQuote(dataDir),
      });
      expect(second.branch).toBe("feat/jj-demo-2");

      // Invalid explicit base fails cleanly
      await expect(
        jjAdapter.prepare(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 3,
          branch: "feat/bad-base",
          base: "no-such-jj-rev",
          root: shellQuote(dataDir),
        }),
      ).rejects.toThrow(/invalid reference/i);

      // Undelivered ignores root .eta/MEMORY.md and .eta/memory/** (including @ snapshot adjustment),
      // while preserving non-memory .eta/layerfs.json and nested sub/.eta/notes.md.
      await mkdir(join(made.path, ".eta", "memory"), { recursive: true });
      await writeFile(join(made.path, ".eta", "MEMORY.md"), "notes\n");
      await writeFile(
        join(made.path, ".eta", "memory", "daily.md"),
        "daily note\n",
      );
      const cleanInfo = await jjAdapter.undelivered(transport, {
        projectPath: repoDir,
        path: made.path,
      });
      expect(cleanInfo).not.toBeNull();
      expect(cleanInfo?.branch).toBe("feat/jj-demo");
      expect(cleanInfo?.changes).toBe(0);
      expect(cleanInfo?.unpushed).toBe(0);

      await writeFile(
        join(made.path, ".eta", "layerfs.json"),
        '{"project":"lab/web"}\n',
      );
      await mkdir(join(made.path, "packages", "web", ".eta"), {
        recursive: true,
      });
      await writeFile(
        join(made.path, "packages", "web", ".eta", "notes.md"),
        "keep me\n",
      );
      const nonMemEta = await jjAdapter.undelivered(transport, {
        projectPath: repoDir,
        path: made.path,
      });
      expect(nonMemEta?.changes).toBe(2);
      expect(nonMemEta?.changed).toContain(".eta/layerfs.json");
      expect(nonMemEta?.changed).toContain("packages/web/.eta/notes.md");
      await expect(
        jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 1,
          path: made.path,
        }),
      ).resolves.toBe("kept");
      expect(existsSync(join(made.path, ".eta", "layerfs.json"))).toBe(true);
      await rm(join(made.path, ".eta", "layerfs.json"));
      await rm(join(made.path, "packages", "web", ".eta"), {
        recursive: true,
        force: true,
      });

      await writeFile(join(made.path, "feature.ts"), "export const x = 1;\n");
      const dirtyInfo = await jjAdapter.undelivered(transport, {
        projectPath: repoDir,
        path: made.path,
      });
      expect(dirtyInfo?.changes).toBe(1);
      expect(dirtyInfo?.changed).toContain("feature.ts");
      expect(dirtyInfo?.unpushed).toBeGreaterThanOrEqual(1);

      // Dirty workspace is kept by remove
      await expect(
        jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 1,
          path: made.path,
        }),
      ).resolves.toBe("kept");
      expect(existsSync(made.path)).toBe(true);

      // After committing in jj (new empty working copy), wrong workspace name still preserves directory and registration
      await rm(join(made.path, ".eta"), { recursive: true, force: true });
      await sh(
        `cd ${shellQuote(made.path)} && jj --no-pager describe -m "add feature" && jj --no-pager new && jj --no-pager bookmark set feat/jj-demo -r @-`,
      );
      await sh(
        `cd ${shellQuote(made.path)} && jj --no-pager workspace rename custom-ws`,
      );
      await expect(
        jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 1,
          path: made.path,
        }),
      ).resolves.toBe("kept");
      await expect(
        defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: project.id,
          number: 1,
          shortId: "aaaa1111",
          root: shellQuote(dataDir),
        }),
      ).resolves.toMatchObject({ ok: false });
      expect(existsSync(made.path)).toBe(true);
      expect(
        await sh(
          `cd ${shellQuote(repoDir)} && jj --no-pager --color=never workspace list`,
        ),
      ).toContain("custom-ws");

      // Rename back to the expected task workspace name -> clean remove succeeds and forgets it
      await sh(
        `cd ${shellQuote(made.path)} && jj --no-pager workspace rename ${shellQuote(`eta-${project.id}-task-1`)}`,
      );
      await expect(
        jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 1,
          path: made.path,
        }),
      ).resolves.toBe("removed");
      expect(existsSync(made.path)).toBe(false);
      const wsList = await sh(
        `cd ${shellQuote(repoDir)} && jj --no-pager --color=never workspace list`,
      );
      expect(wsList).not.toContain(`eta-${project.id}-task-1`);

      // Foreign jj repo's workspace at the task path is preserved even if named identically
      const foreignRepo = join(dir, "jj-foreign");
      const foreignWt = join(dataDir, "worktrees", project.id, "task-99");
      await mkdir(foreignRepo, { recursive: true });
      await sh(
        `cd ${shellQuote(foreignRepo)} && jj --no-pager git init --no-colocate . && jj --no-pager config set --repo user.name t && jj --no-pager config set --repo user.email t@t && jj --no-pager workspace add ${shellQuote(foreignWt)} --name ${shellQuote(`eta-${project.id}-task-99`)}`,
      );
      await expect(
        jjAdapter.remove(transport, {
          projectPath: repoDir,
          projectId: project.id,
          number: 99,
          path: foreignWt,
        }),
      ).resolves.toBe("kept");
      await expect(
        defaultWorkspaceRegistry.cleanupFailedPrepare(transport, {
          adapterId: "jj",
          projectPath: repoDir,
          projectId: project.id,
          number: 99,
          shortId: "bbbb2222",
          root: shellQuote(dataDir),
        }),
      ).resolves.toMatchObject({ ok: false });
      expect(existsSync(foreignWt)).toBe(true);
      await sh(
        `cd ${shellQuote(foreignRepo)} && jj --no-pager workspace forget ${shellQuote(`eta-${project.id}-task-99`)}`,
      );
      await rm(foreignWt, { recursive: true, force: true });

      // Reattach brings the workspace back on top of the persisted bookmark
      const reattached = await jjAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 1,
        branch: "feat/jj-demo",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(existsSync(join(reattached.path, "feature.ts"))).toBe(true);
      expect(reattached.branch).toBe("feat/jj-demo");

      // Nested git repo inside jj parent falls back away from jj
      const nestedGit = join(repoDir, "vendor", "sub-git");
      await mkdir(nestedGit, { recursive: true });
      await sh(
        `cd ${shellQuote(nestedGit)} && git init -q -b main && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init`,
      );
      await expect(
        jjAdapter.detect(transport, nestedGit),
      ).resolves.toMatchObject({
        available: false,
        reason: "nested git repository inside parent jj workspace",
      });
      const nestedInfo = await defaultWorkspaceRegistry.inspect(
        transport,
        nestedGit,
      );
      expect(nestedInfo.recommended).not.toBe("jj");
    },
    gitTimeout,
  );

  it(
    "supports non-colocated jj repositories without a .git directory",
    async () => {
      const repoDir = join(dir, "jj-pure");
      const dataDir = join(dir, ".eta");
      await mkdir(repoDir, { recursive: true });
      await sh(
        `cd ${shellQuote(repoDir)} && jj --no-pager git init --no-colocate . && jj --no-pager config set --repo user.name t && jj --no-pager config set --repo user.email t@t`,
      );
      expect(existsSync(join(repoDir, ".git"))).toBe(false);

      const { conversationId, project, choose } = seedChooser(repoDir);
      await expect(choose(conversationId, undefined)).resolves.toBe("worktree");
      await expect(
        defaultWorkspaceRegistry.resolveSelection(transport, repoDir, "auto"),
      ).resolves.toEqual({ mode: "worktree", adapter: "jj" });

      const made = await jjAdapter.prepare(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 10,
        branch: "feat/pure-jj",
        root: shellQuote(dataDir),
      });
      expect(existsSync(join(made.path, ".jj"))).toBe(true);
      expect(made.branch).toBe("feat/pure-jj");

      await expect(
        jjAdapter.remove(transport, { projectPath: repoDir, path: made.path }),
      ).resolves.toBe("removed");
      expect(existsSync(made.path)).toBe(false);
    },
    gitTimeout,
  );
});
