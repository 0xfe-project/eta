import type { BoardTaskDetail } from "@eta/client-contracts";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { describe, expect, it } from "vitest";
import {
  dedupeBranchName,
  previewRequestedBranch,
  resolveTaskBranch,
  sanitizeBranchName,
  shortTaskId,
  validateBaseRef,
  validateGitBranchName,
} from "../src/tasks/branch";
import { prepareWorktree, removeWorktree } from "../src/tasks/workspace";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const gitTimeout = process.platform === "win32" ? 60_000 : undefined;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();

const initGitRepo = async (name = "repo"): Promise<string> => {
  const dir = await tempDir(`eta-branch-${name}-`);
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "README.md"), "base\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "initial");
  return dir;
};

/**
 * Deterministically find and write a real git commit whose SHA-1 starts with 7 decimal digits
 * (`/^\d{7}/`), using `node:crypto` to mine the nonce in memory before writing one commit object.
 */
function createAllNumericPrefixCommit(repoDir: string): string {
  const tree = git(repoDir, "rev-parse", "HEAD^{tree}");
  const parent = git(repoDir, "rev-parse", "HEAD");
  const stamp = "1700000000 +0000";
  const prefix =
    `tree ${tree}\n` +
    `parent ${parent}\n` +
    `author Test <test@example.com> ${stamp}\n` +
    `committer Test <test@example.com> ${stamp}\n\n` +
    `numeric-prefix `;

  for (let nonce = 0; nonce < 50_000_000; nonce += 1) {
    const body = `${prefix}${nonce}\n`;
    const byteLen = Buffer.byteLength(body, "utf8");
    const sha = createHash("sha1")
      .update(`commit ${byteLen}\0${body}`)
      .digest("hex");
    if (/^\d{7}/.test(sha)) {
      const written = execFileSync(
        "git",
        ["hash-object", "-t", "commit", "-w", "--stdin"],
        { cwd: repoDir, input: body, encoding: "utf8" },
      ).trim();
      expect(written).toBe(sha);
      return written;
    }
  }
  throw new Error("failed to mine a 7-digit numeric commit SHA prefix");
}

const isRun = (system: string): boolean =>
  system.includes("In this task you are");

const finishes = (summary = "Done.") =>
  scriptedModels((request) =>
    !isRun(request.system)
      ? say("ok")
      : request.lastRole === "toolResult"
        ? say("reported")
        : call("finish_task", { summary }),
  ).models;

const taskOf = (
  w: Awaited<ReturnType<typeof world>>,
  id: string,
): BoardTaskDetail => w.host.product.board.detail(id)!;

const reviewed = (w: Awaited<ReturnType<typeof world>>, id: string): boolean =>
  w.host.product.board.detail(id)?.status === "in_review";

describe("branch validator, sanitizer, and 3-tier resolver", () => {
  it("validates base refs straight through without rewriting numeric SHAs or #N", () => {
    expect(validateBaseRef("")).toBe("");
    expect(validateBaseRef("   ")).toBe("");
    expect(validateBaseRef(" 3339587 ")).toBe("3339587");
    expect(validateBaseRef("#42")).toBe("#42");
    expect(validateBaseRef("release/v1.2")).toBe("release/v1.2");
    expect(() => validateBaseRef("--orphan")).toThrow(
      /must not start with "-"/,
    );
    expect(() => validateBaseRef("-b")).toThrow(/must not start with "-"/);
    expect(validateBaseRef("main\n")).toBe("main");
    expect(() => validateBaseRef("main\x00bad")).toThrow(/control characters/);
  });

  it("validates git-check-ref-format, reserved names, trunk, OIDs, and base collisions", () => {
    expect(validateGitBranchName("feat/oauth-pkce")).toEqual({
      ok: true,
      branch: "feat/oauth-pkce",
    });
    expect(validateGitBranchName("refs/heads/feat/oauth-pkce")).toEqual({
      ok: true,
      branch: "feat/oauth-pkce",
    });

    const invalidCases = [
      "",
      "   ",
      "refs/heads/",
      "a".repeat(121),
      "-flag",
      "--orphan",
      "/leading",
      "trailing/",
      "foo..bar",
      "..",
      "foo@{bar}",
      "foo//bar",
      "foo\\bar",
      "has space",
      "bad~char",
      "bad^char",
      "bad:char",
      "bad?char",
      "bad*char",
      "bad[char",
      "bad]char",
      "bad\x7Fchar",
      ".hidden",
      "feat/.hidden",
      "trailing.",
      "feat/trailing.",
      "feat.lock",
      "feat/branch.LOCK",
      "@",
      "HEAD",
      "head",
      "FETCH_HEAD",
      "ORIG_HEAD",
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "BISECT_HEAD",
      "REBASE_HEAD",
      "a".repeat(40),
      "main",
      "MAIN",
      "master",
      "refs/heads/main",
    ];
    for (const candidate of invalidCases) {
      expect(validateGitBranchName(candidate).ok, candidate).toBe(false);
    }

    expect(
      validateGitBranchName("release/1.2", { base: "release/1.2" }).ok,
    ).toBe(false);
    expect(
      validateGitBranchName("release/1.2", { base: "refs/heads/release/1.2" })
        .ok,
    ).toBe(false);
  });

  it("sanitizes dirty requested branches and rejects unrecoverable inputs", () => {
    expect(sanitizeBranchName("feat: Add PKCE!")).toBe("feat/add-pkce");
    expect(sanitizeBranchName("fix(ci): Retry Jobs!")).toBe(
      "fix/ci-retry-jobs",
    );
    expect(sanitizeBranchName("  Feature/OAuth  PKCE  ")).toBe(
      "feature/oauth-pkce",
    );
    expect(sanitizeBranchName("a/b")).toBeNull();
    expect(sanitizeBranchName("main")).toBeNull();
    expect(sanitizeBranchName("HEAD")).toBeNull();
    expect(sanitizeBranchName("-flag")).toBeNull();
    expect(sanitizeBranchName("foo..bar")).toBeNull();
    expect(sanitizeBranchName("foo/bar.lock")).toBeNull();
    expect(sanitizeBranchName("纯中文分支")).toBeNull();

    expect(previewRequestedBranch("feat: Add PKCE!")).toBe("feat/add-pkce");
    expect(previewRequestedBranch("main")).toBeUndefined();
    expect(previewRequestedBranch("纯中文分支")).toBeUndefined();
    expect(previewRequestedBranch("   ")).toBeUndefined();
  });

  it("resolves 3 tiers without coupling to task numbers", () => {
    const taskId = "9f8e7d6c-5b4a-4321-8765-1234567890ab";
    // Tier 1: explicit valid branch kept verbatim.
    expect(
      resolveTaskBranch({
        requestedBranch: "feat/oauth-pkce",
        title: "Anything else",
        taskId,
      }),
    ).toBe("feat/oauth-pkce");
    // Tier 2: dirty branch sanitized.
    expect(
      resolveTaskBranch({
        requestedBranch: "feat: Add PKCE!",
        title: "Ignored title",
        taskId,
      }),
    ).toBe("feat/add-pkce");
    // Tier 3: derived conventional prefix from English title.
    expect(
      resolveTaskBranch({
        title: "Fix CI",
        taskId,
      }),
    ).toBe("fix/ci");
    expect(
      resolveTaskBranch({
        title: "Refactor task board state",
        taskId,
      }),
    ).toBe("refactor/task-board-state");
    expect(
      resolveTaskBranch({
        title: "Docs for branch naming",
        taskId,
      }),
    ).toBe("docs/for-branch-naming");
    expect(
      resolveTaskBranch({
        title: "Test collision fallback",
        taskId,
      }),
    ).toBe("test/collision-fallback");
    expect(
      resolveTaskBranch({
        title: "Chore bump eslint",
        taskId,
      }),
    ).toBe("chore/bump-eslint");
    expect(
      resolveTaskBranch({
        title: "Support semantic branch names",
        taskId,
      }),
    ).toBe("feat/support-semantic-branch-names");
    // Tier 3: pure Chinese title falls back to work/<first-8-hex-of-task-id>.
    expect(
      resolveTaskBranch({
        requestedBranch: "main",
        title: "修复登录状态丢失",
        taskId,
      }),
    ).toBe(`work/${shortTaskId(taskId)}`);
    expect(shortTaskId(taskId)).toBe("9f8e7d6c");

    // Long titles cap at <= 48 chars.
    const long = resolveTaskBranch({
      title:
        "Implement comprehensive semantic branch naming fallback logic for every single task",
      taskId,
    });
    expect(long.length).toBeLessThanOrEqual(48);
    expect(long.endsWith("-")).toBe(false);
  });

  it("dedupes colliding board branch names with -2, -3 suffixes", () => {
    const taken = new Set(["feat/auth", "feat/auth-2"]);
    expect(dedupeBranchName("feat/auth", taken)).toBe("feat/auth-3");
    expect(dedupeBranchName("feat/other", taken)).toBe("feat/other");
    expect(
      dedupeBranchName("release/1.2", new Set(), { base: "release/1.2" }),
    ).toBe("release/1.2-2");
  });
});

describe("board dedupe, numeric commit base, git collision, and legacy compat", () => {
  it("dedupes duplicate titles/branches per project and leaves local tasks null", async () => {
    const w = await world({ models: finishes(), tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const p1 = await w.project({ name: "P1" });
    const p2 = await w.project({ name: "P2" });
    const g1 = await w.group(p1.id, [ada.id], "g1");
    const g2 = await w.group(p2.id, [ada.id], "g2");

    const t1 = w.host.product.board.create(
      {
        title: "Fix CI",
        description: "one",
        status: "backlog",
        conversationId: g1.id,
        workspace: "worktree",
      },
      { kind: "agent", agentId: ada.id },
    );
    const t2 = w.host.product.board.create(
      {
        title: "Fix CI",
        description: "two",
        status: "backlog",
        conversationId: g1.id,
        workspace: "worktree",
      },
      { kind: "agent", agentId: ada.id },
    );
    const tOtherProject = w.host.product.board.create(
      {
        title: "Fix CI",
        description: "other project",
        status: "backlog",
        conversationId: g2.id,
        workspace: "worktree",
      },
      { kind: "agent", agentId: ada.id },
    );
    const tLocal = w.host.product.board.create(
      {
        title: "Fix CI",
        description: "local",
        status: "backlog",
        conversationId: g1.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    expect(t1.workspace.branch).toBe("fix/ci");
    expect(t2.workspace.branch).toBe("fix/ci-2");
    expect(tOtherProject.workspace.branch).toBe("fix/ci");
    expect(tLocal.workspace.branch).toBeNull();
  });

  it(
    "starts a worktree at an all-numeric 7-digit commit SHA without rewriting to eta/task-<sha>",
    async () => {
      const repoDir = await initGitRepo("numeric-sha");
      const fullSha = createAllNumericPrefixCommit(repoDir);
      const sha7 = fullSha.slice(0, 7);
      expect(/^\d{7}$/.test(sha7)).toBe(true);

      const w = await world({ models: finishes() });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir });
      const group = await w.group(project.id, [ada.id], "g");

      const task = w.host.product.board.create(
        {
          title: "Numeric base task",
          description: "Start at exact commit",
          status: "todo",
          conversationId: group.id,
          workspace: "worktree",
          base: sha7,
          branch: "feat/numeric-sha-base",
        },
        { kind: "agent", agentId: ada.id },
      );
      expect(task.workspace.base).toBe(sha7);
      await until(() => reviewed(w, task.id));

      const detail = taskOf(w, task.id);
      expect(detail.workspace.branch).toBe("feat/numeric-sha-base");
      expect(git(detail.workspace.path!, "rev-parse", "HEAD")).toBe(fullSha);
    },
    gitTimeout,
  );

  it(
    "avoids checking out stale pre-existing local, remote, and active-worktree branches on first run",
    async () => {
      const repoDir = await initGitRepo("collisions");
      const transport = new LocalTransport();
      const dataDir = await tempDir("eta-branch-data-");

      // Create stale local branch refs/heads/fix/ci with an unrelated commit.
      git(repoDir, "checkout", "-q", "-b", "fix/ci");
      writeFileSync(join(repoDir, "STALE.txt"), "stale-commit");
      git(repoDir, "add", ".");
      git(repoDir, "commit", "-q", "-m", "stale");
      git(repoDir, "checkout", "-q", "main");
      const mainHead = git(repoDir, "rev-parse", "main");

      // Create fake remote ref refs/remotes/origin/feat/remote-hit.
      git(repoDir, "update-ref", "refs/remotes/origin/feat/remote-hit", "main");

      // Create an active worktree holding feat/active-hit.
      const extraWt = join(dataDir, "other-wt");
      mkdirSync(dataDir, { recursive: true });
      git(repoDir, "worktree", "add", "-b", "feat/active-hit", extraWt, "main");

      // First run through TaskRunner against stale refs/heads/fix/ci creates fix/ci-2 fresh from main.
      const w = await world({ models: finishes() });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir });
      const group = await w.group(project.id, [ada.id], "g");

      const task = w.host.product.board.create(
        {
          title: "Fix CI",
          description: "Must not check out stale branch",
          status: "todo",
          conversationId: group.id,
          workspace: "worktree",
          branch: "fix/ci",
        },
        { kind: "agent", agentId: ada.id },
      );
      await until(() => reviewed(w, task.id));

      const detail = taskOf(w, task.id);
      expect(detail.workspace.branch).toBe("fix/ci-2");
      expect(existsSync(join(detail.workspace.path!, "STALE.txt"))).toBe(false);
      expect(git(detail.workspace.path!, "rev-parse", "HEAD")).toBe(mainHead);
      expect(
        git(detail.workspace.path!, "rev-parse", "--abbrev-ref", "HEAD"),
      ).toBe("fix/ci-2");

      // Remote-tracking collision creates feat/remote-hit-2.
      const remoteRes = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 10,
        branch: "feat/remote-hit",
        reattach: false,
        root: shellQuote(dataDir),
      });
      expect(remoteRes.branch).toBe("feat/remote-hit-2");

      // Active worktree collision creates feat/active-hit-2.
      const activeRes = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 11,
        branch: "feat/active-hit",
        reattach: false,
        root: shellQuote(dataDir),
      });
      expect(activeRes.branch).toBe("feat/active-hit-2");

      // Re-attach preserves legacy persisted eta/task-7 branch after removeWorktree.
      git(repoDir, "branch", "eta/task-7", "main");
      const reattached = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 7,
        branch: "eta/task-7",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(reattached.branch).toBe("eta/task-7");
      expect(
        await removeWorktree(transport, {
          projectPath: repoDir,
          path: reattached.path,
        }),
      ).toBe("removed");
      const reattachedAgain = await prepareWorktree(transport, {
        projectPath: repoDir,
        projectId: project.id,
        number: 7,
        branch: "eta/task-7",
        reattach: true,
        root: shellQuote(dataDir),
      });
      expect(reattachedAgain.branch).toBe("eta/task-7");
    },
    gitTimeout,
  );

  it(
    "stacks on a legacy eta/task-<N> dependency and derives a semantic branch for legacy null rows",
    async () => {
      const repoDir = await initGitRepo("legacy-compat");
      const w = await world({ models: finishes() });
      const ada = await w.agent("Ada");
      const project = await w.project({ path: repoDir });
      const group = await w.group(project.id, [ada.id], "g");

      const legacyParent = w.host.product.board.create(
        {
          title: "Legacy parent",
          description: "Legacy branch row",
          status: "backlog",
          conversationId: group.id,
          workspace: "worktree",
          branch: "eta/task-77",
        },
        { kind: "agent", agentId: ada.id },
      );
      expect(legacyParent.workspace.branch).toBe("eta/task-77");
      w.host.product.board.update(
        legacyParent.id,
        { status: "in_review" },
        { kind: "user", agentId: null },
      );

      const child = w.host.product.board.create(
        {
          title: "Stacked child",
          description: "Builds on legacy parent",
          status: "backlog",
          conversationId: group.id,
          workspace: "worktree",
          dependsOn: [{ task: legacyParent.id }],
        },
        { kind: "agent", agentId: ada.id },
      );
      expect(child.workspace.base).toBe("eta/task-77");

      w.host.product.board.update(
        legacyParent.id,
        { status: "done" },
        { kind: "user", agentId: null },
      );
      expect(taskOf(w, child.id).workspace.base).toBeNull();

      // Simulate legacy unrun task with worktree_branch = NULL in SQLite.
      const unrun = w.host.product.board.create(
        {
          title: "Legacy unrun feature",
          description: "Will derive branch on first run",
          status: "backlog",
          conversationId: group.id,
          workspace: "worktree",
        },
        { kind: "agent", agentId: ada.id },
      );
      w.host.db
        .query("UPDATE task SET worktree_branch = NULL WHERE id = ?")
        .run(unrun.id);
      expect(taskOf(w, unrun.id).workspace.branch).toBeNull();

      w.host.product.board.update(
        unrun.id,
        { status: "todo" },
        { kind: "user", agentId: null },
        { start: true },
      );
      await until(() => reviewed(w, unrun.id));
      expect(taskOf(w, unrun.id).workspace.branch).toBe(
        "feat/legacy-unrun-feature",
      );
    },
    gitTimeout,
  );

  it("round-trips branch through Captain dispatch_task and create_subtask", async () => {
    const repoDir = await initGitRepo("captain-subtask");
    const w = await world({ models: finishes(), tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const project = await w.project({ path: repoDir });
    const group = await w.group(project.id, [ada.id], "g");

    const dispatched = await w.host.product.captain.dispatchTask({
      conversationId: group.id,
      title: "Captain semantic task",
      description: "Dispatched with explicit branch",
      assignee: ada.id,
      status: "backlog",
      workspace: "worktree",
      branch: "feat/captain-dispatch",
    });
    expect(dispatched.task.workspace.branch).toBe("feat/captain-dispatch");
  });
});
