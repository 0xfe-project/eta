import type { SshTransport } from "@eta/ssh";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConversationStore } from "../src/conversations/store";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { MachineStore } from "../src/machines/store";
import { ProjectStore } from "../src/projects/store";
import { prepareWorktree, workspaceChooser } from "../src/tasks/workspace";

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
      const dataDir = join(dir, "data");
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
      const dataDir = join(dir, "data");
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
      const dataDir = join(dir, "data");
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
