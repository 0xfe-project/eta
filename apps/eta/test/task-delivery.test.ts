/**
 * Before an executor reports a task done, its result has to be where the user can see it. The
 * brief says how for the kind of work and the workspace; `finish_task` with in_review then looks
 * at a worktree and says what is still only in it (uncommitted changes, commits no remote has),
 * without refusing anything. Git runs for real, in temporary repositories with a bare "remote".
 */
import type { BoardTaskDetail } from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { undeliveredNote } from "../src/tasks/runner";
import { undelivered } from "../src/tasks/workspace";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const transport = new LocalTransport();
const sh = async (cmd: string): Promise<string> => {
  const r = await transport.run(cmd, { timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const GIT = "git -c user.name=t -c user.email=t@t";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-delivery-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A repository with a pushed main, cloned from a bare remote, on a task branch of its own. */
async function clone(): Promise<string> {
  const q = shellQuote(dir);
  await sh(
    `cd ${q} && git init -q --bare remote.git && git clone -q remote.git repo 2>/dev/null && cd repo && ${GIT} commit -q --allow-empty -m init && git push -q origin HEAD:main 2>/dev/null && git checkout -q -b eta/task-7`,
  );
  return join(dir, "repo");
}

describe("what a worktree has not delivered", () => {
  it("notes uncommitted changes", async () => {
    const repo = await clone();
    await writeFile(join(repo, "a.txt"), "a");
    await writeFile(join(repo, "b.txt"), "b");
    const found = await undelivered(transport, repo);
    expect(found).toMatchObject({
      branch: "eta/task-7",
      changes: 2,
      changed: ["a.txt", "b.txt"],
      unpushed: 0,
      hasRemote: true,
    });
    const note = undeliveredNote(found!, repo)!;
    expect(note).toContain("Check delivery");
    expect(note).toContain(`${repo} has 2 uncommitted changes (a.txt, b.txt)`);
    expect(note).not.toContain("no remote has");
  });

  it("leaves eta's own project memory out", async () => {
    const repo = await clone();
    await sh(`mkdir -p ${shellQuote(join(repo, ".eta"))}`);
    await writeFile(join(repo, ".eta", "MEMORY.md"), "# eta memory");
    const found = await undelivered(transport, repo);
    expect(found).toMatchObject({ changes: 0, unpushed: 0 });
    expect(undeliveredNote(found!, repo)).toBeUndefined();
  });

  it("notes commits that no remote has", async () => {
    const repo = await clone();
    await sh(`cd ${shellQuote(repo)} && ${GIT} commit -q --allow-empty -m one`);
    await sh(`cd ${shellQuote(repo)} && ${GIT} commit -q --allow-empty -m two`);
    const found = await undelivered(transport, repo);
    expect(found).toMatchObject({ changes: 0, unpushed: 2, hasRemote: true });
    const note = undeliveredNote(found!, repo)!;
    expect(note).toContain("eta/task-7 has 2 commits that no remote has");
    expect(note).not.toContain("uncommitted");
  });

  it("says nothing once the work is committed and pushed", async () => {
    const repo = await clone();
    await writeFile(join(repo, "a.txt"), "a");
    await sh(
      `cd ${shellQuote(repo)} && git add a.txt && ${GIT} commit -q -m a && git push -q origin eta/task-7 2>/dev/null`,
    );
    const found = await undelivered(transport, repo);
    expect(found).toMatchObject({ changes: 0, unpushed: 0 });
    expect(undeliveredNote(found!, repo)).toBeUndefined();
  });

  it("counts only the branch's own commits when there is no remote", async () => {
    const q = shellQuote(dir);
    await sh(
      `cd ${q} && git init -q repo && cd repo && ${GIT} commit -q --allow-empty -m init && git checkout -q -b eta/task-7 && ${GIT} commit -q --allow-empty -m mine`,
    );
    const found = await undelivered(transport, join(dir, "repo"));
    expect(found).toMatchObject({ unpushed: 1, hasRemote: false });
    const note = undeliveredNote(found!, join(dir, "repo"));
    expect(note).toContain("The repository has no remote");
    expect(note).toContain("attach a reviewed patch or usable files");
    expect(note).toContain("already accessible");
  });

  it("gives nothing for a directory that is not a git work tree, or is not there", async () => {
    expect(await undelivered(transport, dir)).toBeNull();
    expect(await undelivered(transport, join(dir, "nowhere"))).toBeNull();
  });
});

/* ------------------------------------------------------------------ on a host */

const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

/**
 * A host whose executor, Ada, leaves `leave` in its workspace (if anything) and then reports.
 * Every result `finish_task` gave is kept, and so is the brief.
 */
async function room(options: {
  workspace: "worktree" | "local";
  git: boolean;
  leave?: "dirty" | "unpushed" | "pushed";
  status?: "in_review" | "blocked";
}) {
  const results: string[] = [];
  const briefs: string[] = [];
  const { models } = scriptedModels(async (request) => {
    if (!onTask(request)) return say("ok");
    if (request.lastRole === "toolResult") {
      results.push(request.last);
      return say("done");
    }
    const brief = request.transcript[0] ?? "";
    briefs.push(brief);
    const where =
      /You work in (\S+), a git worktree/.exec(brief)?.[1] ??
      /the project's directory, (\S+), itself/.exec(brief)?.[1];
    if (where !== undefined) {
      const q = shellQuote(where.replace(/,$/, ""));
      if (options.leave === "dirty")
        await writeFile(join(where.replace(/,$/, ""), "wip.txt"), "wip");
      if (options.leave === "unpushed")
        await sh(`cd ${q} && ${GIT} commit -q --allow-empty -m work`);
      if (options.leave === "pushed")
        await sh(
          `cd ${q} && ${GIT} commit -q --allow-empty -m work && git push -q origin HEAD 2>/dev/null`,
        );
    }
    return call("finish_task", {
      summary: "Did it.",
      status: options.status ?? "in_review",
    });
  });
  const w: World = await world({ models });
  const ada = await w.agent("Ada");
  let path: string | undefined;
  if (options.git) {
    await clone();
    // The project's checkout is back on main, so the task's branch is the worktree's alone.
    await sh(`cd ${shellQuote(join(dir, "repo"))} && git checkout -q main`);
    path = join(dir, "repo");
  }
  const project = await w.project(path === undefined ? {} : { path });
  const group = await w.group(project.id, [ada.id], "work");
  const task: BoardTaskDetail = w.host.product.board.create(
    {
      title: "Do it",
      description: "Do the thing.",
      status: "todo",
      conversationId: group.id,
      workspace: options.workspace,
    },
    { kind: "agent", agentId: ada.id },
  );
  await until(() => results.length > 0, 15_000);
  return { w, task, results, briefs };
}

describe("finish_task on a worktree", () => {
  it("still moves the task to review, and says what is uncommitted", async () => {
    const r = await room({ workspace: "worktree", git: true, leave: "dirty" });
    expect(r.w.host.product.board.detail(r.task.id)?.status).toBe("in_review");
    expect(r.results[0]).toContain("is now [in_review]");
    expect(r.results[0]).toContain("Check delivery");
    expect(r.results[0]).toContain("1 uncommitted change (wip.txt)");
  });

  it("says when the branch has commits that no remote has", async () => {
    const r = await room({
      workspace: "worktree",
      git: true,
      leave: "unpushed",
    });
    expect(r.results[0]).toContain("Check delivery");
    expect(r.results[0]).toContain(
      "feat/do-it has 1 commit that no remote has",
    );
  });

  it("adds nothing when the branch is committed and pushed", async () => {
    const r = await room({ workspace: "worktree", git: true, leave: "pushed" });
    expect(r.results[0]).toContain("is now [in_review]");
    expect(r.results[0]).not.toContain("Check delivery");
  });

  it("does not check a blocked report", async () => {
    const r = await room({
      workspace: "worktree",
      git: true,
      leave: "dirty",
      status: "blocked",
    });
    expect(r.results[0]).toContain("is now [blocked]");
    expect(r.results[0]).not.toContain("Check delivery");
  });

  it("briefs the executor to push the branch and open a pull request", async () => {
    const r = await room({ workspace: "worktree", git: true, leave: "pushed" });
    expect(r.briefs[0]).toContain("commit on feat/do-it");
    expect(r.briefs[0]).toContain("open or update the same pull request");
    expect(r.briefs[0]).toContain("Never merge without explicit permission");
    expect(r.briefs[0]).toContain("attach a reviewed, applicable patch");
  });
});

describe("finish_task in the project's own directory", () => {
  it("does not check a task in local mode, even in a dirty repository", async () => {
    const r = await room({ workspace: "local", git: true, leave: "dirty" });
    expect(r.results[0]).toContain("is now [in_review]");
    expect(r.results[0]).not.toContain("Check delivery");
    expect(r.briefs[0]).toContain("For in-place work, list relative paths");
    expect(r.briefs[0]).toContain(
      "Do not push or open a pull request unless asked",
    );
    expect(r.briefs[0]).not.toContain("In an authorized PR workflow");
  });

  it("does not check a project that is not a git repository", async () => {
    const r = await room({ workspace: "local", git: false });
    expect(r.results[0]).toContain("is now [in_review]");
    expect(r.results[0]).not.toContain("Check delivery");
  });
});
