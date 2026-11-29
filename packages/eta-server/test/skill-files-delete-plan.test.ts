/**
 * What planning a skill delete costs.
 *
 * Planning walks every entry and checks each one; the check used to walk the
 * whole ancestor chain per entry — a `realpath` per component — so a skill
 * with thousands of files took seconds on Windows. Each check still examines
 * every ancestor for links, but resolves only the final path. This test counts
 * `realpath` calls so the walk cannot quietly return to resolving every ancestor.
 */
import type {
  SkillFileArgs,
  SkillFileLocation,
  SkillFileResults,
} from "@eta/client-contracts";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkillFiles } from "../src/skill-files";

const calls = vi.hoisted(() => ({ realpath: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const mod = await original<typeof import("node:fs/promises")>();
  const realpath = mod.realpath as unknown as (
    ...args: unknown[]
  ) => Promise<string>;
  return {
    ...mod,
    realpath: (...args: unknown[]) => {
      calls.realpath++;
      return realpath(...args);
    },
  };
});

let home: string, files: SkillFiles, location: SkillFileLocation;
async function call<A extends keyof SkillFileArgs>(
  action: A,
  args: SkillFileArgs[A],
): Promise<SkillFileResults[A]> {
  return (await files.execute({ action, args, location } as Parameters<
    SkillFiles["execute"]
  >[0])) as SkillFileResults[A];
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "eta-skill-plan-")));
  files = new SkillFiles(home);
  location = { home, scope: "personal" };
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("planning a skill delete", () => {
  it("resolves each entry once, not once per ancestor", async () => {
    await call("create", {
      skill: "demo",
      text: "---\ndescription: fixture\n---\n",
    });
    const skill = join(home, ".agents/skills/demo");
    for (let index = 0; index < 20; index++)
      await writeFile(join(skill, `f${index}.txt`), "x");
    await mkdir(join(skill, "nested"));
    await writeFile(join(skill, "nested/deep.txt"), "x");

    // 23 entries: SKILL.md, 20 files, the nested directory and its file.
    calls.realpath = 0;
    const plan = await call("planDelete", { skill: "demo" });
    const planCalls = calls.realpath;
    expect(plan.count).toBe(23);

    calls.realpath = 0;
    await call("delete", { skill: "demo", version: plan.version });
    const deleteCalls = calls.realpath;

    // Checking every ancestor per entry would be several `realpath` calls per
    // entry (the base's, and one per path component): with 23 entries that is
    // well over a hundred. Checking each entry once is a handful per entry at
    // most, plus the fixed checks before and after the walk.
    expect(planCalls).toBeLessThan(70);
    expect(deleteCalls).toBeLessThan(100);
  });
});
