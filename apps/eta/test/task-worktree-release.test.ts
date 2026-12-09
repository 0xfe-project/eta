import { existsSync, realpathSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { LocalTransport, shellQuote } from "@eta/ssh";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareWorktree, removeWorktree } from "../src/tasks/workspace";

let dir: string;
const transport = new LocalTransport();
const sh = async (cmd: string) => {
  const r = await transport.run(cmd, { timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(r.stderr);
  return r.stdout;
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "eta-worktree-"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, "empty.gitconfig"));
  if (process.platform === "win32") vi.stubEnv("MSYS_NO_PATHCONV", "1");
  await sh(
    `cd '${dir}' && mkdir repo && cd repo && git init -q && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init`,
  );
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const make = () =>
  prepareWorktree(transport, {
    projectPath: join(dir, "repo"),
    projectId: "p",
    number: 7,
    branch: "eta/task-7",
    previousPath: null,
    dataDir: join(dir, "Jo's profile"),
    windows: process.platform === "win32",
  });

describe("removeWorktree", () => {
  it("reopens an adopted daemon worktree at its recorded location", async () => {
    vi.stubEnv("HOME", dir);
    const projectPath = join(dir, "repo");
    const windows = process.platform === "win32";
    const task = {
      projectPath,
      windows,
      branch: "eta/task-7",
      projectId: "p",
      number: 7,
    };
    const old = await prepareWorktree(transport, {
      ...task,
      previousPath: null,
    });
    const expected = join(dir, ".eta", "worktrees", "p", "task-7");
    expect(realpathSync.native(old.path)).toBe(realpathSync.native(expected));
    // Git Bash can record /d/... rather than D:/... . Keep its spelling in a labeled
    // line, since LocalTransport converts a bare drive path at the start of a line.
    const previousPath = windows
      ? (
          await sh(
            `cd ${shellQuote(old.path.replaceAll("\\", "/"))} && printf 'path=%s' "$(pwd -P)"`,
          )
        ).slice("path=".length)
      : old.path;
    const adopted = {
      ...task,
      profileId: "0f51a575-daa3-47bf-95b7-a159027cafd1",
      previousPath,
    };
    expect((await prepareWorktree(transport, adopted)).path).toBe(old.path);
    expect(
      await removeWorktree(transport, {
        projectPath,
        windows,
        path: previousPath,
      }),
    ).toBe("removed");
    expect(existsSync(expected)).toBe(false);
    await prepareWorktree(transport, adopted);
    expect(existsSync(old.path)).toBe(true);
  });

  it(
    "releases only its own checkout on a shared daemon",
    async () => {
      vi.stubEnv("HOME", dir);
      const projectPath = join(dir, "repo");
      const windows = process.platform === "win32";
      const checkout = (profileId: string) =>
        prepareWorktree(transport, {
          projectPath,
          windows,
          profileId,
          projectId: "shared",
          number: 7,
          branch: `eta/${profileId}/task-7`,
          previousPath: null,
        });
      const a = await checkout("0f51a575-daa3-47bf-95b7-a159027cafd1");
      const b = await checkout("44d98d3f-702d-4725-a98c-fb95fff1a80b");
      expect(
        await removeWorktree(transport, { projectPath, path: a.path, windows }),
      ).toBe("removed");
      expect(existsSync(a.path)).toBe(false);
      expect(existsSync(b.path)).toBe(true);
    },
    process.platform === "win32" ? 60_000 : undefined,
  );

  it(
    "removes a clean worktree and keeps its branch",
    async () => {
      const made = await make();
      expect(existsSync(made.path)).toBe(true);
      const said = await removeWorktree(transport, {
        windows: process.platform === "win32",
        projectPath: join(dir, "repo"),
        path: made.path,
      });
      expect(said).toBe("removed");
      expect(existsSync(made.path)).toBe(false);
      expect(
        await sh(`cd '${join(dir, "repo")}' && git branch --list eta/task-7`),
      ).toContain("eta/task-7");
      // A task brought back finds its branch again.
      expect(existsSync((await make()).path)).toBe(true);
    },
    process.platform === "win32" ? 60_000 : undefined,
  );

  it(
    "leaves a worktree with uncommitted work",
    async () => {
      const made = await make();
      await writeFile(join(made.path, "wip.txt"), "unsaved");
      const said = await removeWorktree(transport, {
        windows: process.platform === "win32",
        projectPath: join(dir, "repo"),
        path: made.path,
      });
      expect(said).toBe("kept");
      expect(existsSync(join(made.path, "wip.txt"))).toBe(true);
    },
    process.platform === "win32" ? 60_000 : undefined,
  );

  it("says absent when there is nothing to remove", async () => {
    expect(
      await removeWorktree(transport, {
        windows: process.platform === "win32",
        projectPath: join(dir, "repo"),
        path: join(dir, "nowhere"),
      }),
    ).toBe("absent");
  });
});
