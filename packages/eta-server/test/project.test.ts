import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { agentsFileOf, projectRootOf } from "../src/project";

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "eta-project-"));
  roots.push(root);
  return resolve(root);
}

describe("the project root", () => {
  it("uses the nearest git checkout above cwd", async () => {
    const root = await scratch();
    const repo = join(root, "repo");
    const cwd = join(repo, "packages", "eta", "src");
    await mkdir(join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    expect(projectRootOf(cwd)).toBe(repo);
  });

  it("uses cwd outside a checkout", async () => {
    const root = await scratch();
    expect(projectRootOf(root)).toBe(root);
  });
});

describe("agents.md", () => {
  it("returns the absolute path only when the project root keeps a file", async () => {
    const root = await scratch();
    const repo = join(root, "repo");
    const cwd = join(repo, "src");
    const agents = join(repo, "AGENTS.md");
    await mkdir(join(repo, ".git"), { recursive: true });
    await mkdir(cwd, { recursive: true });
    expect(agentsFileOf(cwd)).toBeUndefined();

    await writeFile(agents, "PROJECT-SECRET\n", "utf8");
    expect(agentsFileOf(cwd)).toBe(agents);

    await rm(agents);
    await mkdir(agents);
    expect(agentsFileOf(cwd)).toBeUndefined();
  });
});
