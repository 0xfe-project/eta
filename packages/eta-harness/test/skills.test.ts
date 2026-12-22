/**
 * Loading skills (ported from eta-agent's `test/harness/skills.test.ts`).
 *
 * Two things this has to get right. First, a skill is found by the same rules a
 * shell would use — including the ignore files — so a directory of procedures
 * behaves like a directory of files. Second, and less obvious: what could not be
 * read is *reported*. A skill that fails to parse, or whose frontmatter does not
 * match its directory, is a warning with a path rather than a quiet absence the
 * user cannot explain away.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadSkills } from "../src/skills";

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "eta-skills-"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Write a file, creating its parents — the fixture needs to say exactly this. */
async function put(path: string, content: string): Promise<void> {
  const absolute = join(root, path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}

describe("loadSkills", () => {
  it("loads a SKILL.md through the environment, frontmatter and all", async () => {
    await put(
      ".agents/skills/example/SKILL.md",
      `---
name: example
description: Example skill
disable-model-invocation: true
---
Use this skill.
`,
    );
    const { skills, diagnostics } = await loadSkills(
      join(root, ".agents/skills"),
    );
    expect(diagnostics).toEqual([]);
    expect(skills).toEqual([
      {
        name: "example",
        description: "Example skill",
        content: "Use this skill.",
        filePath: join(root, ".agents/skills/example/SKILL.md"),
        disableModelInvocation: true,
      },
    ]);
  });

  it("reports a mismatch between the name and its directory, and still loads it", async () => {
    await put(
      ".agents/skills/other/SKILL.md",
      `---
name: not-the-directory
description: A skill whose name disagrees with where it lives
---
Body.
`,
    );
    const loaded = await loadSkills(join(root, ".agents/skills/other"));
    // The card is usable, and the inconsistency is visible rather than silent.
    expect(loaded.skills.map((skill) => skill.name)).toEqual([
      "not-the-directory",
    ]);
    expect(loaded.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
      "invalid_metadata",
    );
    expect(loaded.diagnostics[0]?.path).toContain("SKILL.md");
  });

  it("keeps a missing directory quiet, and a broken SKILL.md loud", async () => {
    const missing = await loadSkills(join(root, "no/such/dir"));
    expect(missing).toEqual({ skills: [], diagnostics: [] });

    await put(
      ".agents/skills/broken/SKILL.md",
      `---
name: broken
description: "unterminated [yaml
---
Body.
`,
    );
    const broken = await loadSkills(join(root, ".agents/skills/broken"));
    expect(broken.skills).toEqual([]);
    expect(broken.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "parse_failed",
    ]);
  });

  it("honours ignore files, and hides dot directories and node_modules", async () => {
    await put(".agents/skills/.gitignore", "# a comment\nignored/\n");
    await put(
      ".agents/skills/ignored/SKILL.md",
      "---\nname: ignored\ndescription: should not load\n---\nBody.\n",
    );
    await put(
      ".agents/skills/.hidden/SKILL.md",
      "---\nname: hidden\ndescription: hidden\n---\nBody.\n",
    );
    await put(
      ".agents/skills/node_modules/pkg/SKILL.md",
      "---\nname: pkg\ndescription: dependency\n---\nBody.\n",
    );
    const loaded = await loadSkills(join(root, ".agents/skills"));
    expect(loaded.skills.map((skill) => skill.name).sort()).toEqual([
      "example",
      "not-the-directory",
    ]);
  });

  it("loads direct markdown children only from the root, and only when they declare a skill", async () => {
    await put(
      ".agents/skills/root-is-a-skill.md",
      "---\nname: root-is-a-skill\ndescription: at the root\n---\nBody.\n",
    );
    await put(
      ".agents/skills/notes.md",
      "# Just notes\n\nNo frontmatter at all.\n",
    );
    await put(
      ".agents/skills/example/nested/notes.md",
      "---\nname: nested-notes\ndescription: nested markdown is not a skill\n---\nBody.\n",
    );
    const names = (await loadSkills(join(root, ".agents/skills"))).skills.map(
      (skill) => skill.name,
    );
    expect(names).toContain("root-is-a-skill");
    // A root markdown file with no description is documentation, not a skill;
    // and a `.md` under a skill directory is never scanned as one.
    expect(names).not.toContain("notes");
    expect(names).not.toContain("nested-notes");
  });

  it("loads a directory once through aliases across roots and terminates cycles", async () => {
    await put(
      "bundle/demo/SKILL.md",
      "---\nname: demo\ndescription: Linked\n---\nBody.",
    );
    const primary = join(root, "primary");
    await mkdir(primary);
    await symlink(join(root, "bundle/demo"), join(primary, "demo"), "dir");
    await symlink(primary, join(primary, "loop"), "dir");
    const loaded = await loadSkills([primary, join(root, "bundle")]);
    expect(loaded.skills.map((skill) => skill.filePath)).toEqual([
      join(primary, "demo/SKILL.md"),
    ]);
  });

  it("does not let an ignored alias hide a later root's skill", async () => {
    await put("filtered/.gitignore", "demo/SKILL.md\n");
    await put(
      "fallback/demo/SKILL.md",
      "---\nname: demo\ndescription: Visible\n---\nBody.",
    );
    await symlink(
      join(root, "fallback/demo"),
      join(root, "filtered/demo"),
      "dir",
    );
    const loaded = await loadSkills([
      join(root, "filtered"),
      join(root, "fallback"),
    ]);
    expect(loaded.skills.map((s) => s.filePath)).toEqual([
      join(root, "fallback/demo/SKILL.md"),
    ]);
  });

  it("keeps sibling aliases visible when an earlier path ignores the manifest or subtree", async () => {
    const dir = join(root, "siblings");
    await put("siblings/.gitignore", "a/SKILL.md\nc/sub/\n");
    await put(
      "siblings/b/SKILL.md",
      "---\nname: b\ndescription: Visible\n---\nBody.",
    );
    await put(
      "siblings/d/sub/SKILL.md",
      "---\nname: sub\ndescription: Nested\n---\nBody.",
    );
    await symlink(join(dir, "b"), join(dir, "a"), "dir");
    await symlink(join(dir, "d"), join(dir, "c"), "dir");
    const loaded = await loadSkills(dir);
    expect(loaded.skills.map((s) => s.filePath)).toEqual([
      join(dir, "b/SKILL.md"),
      join(dir, "d/sub/SKILL.md"),
    ]);
  });

  it("loads through a symlinked directory", async () => {
    await put(
      "real/pack/SKILL.md",
      "---\nname: pack\ndescription: through a link\n---\nBody.\n",
    );
    await symlink(join(root, "real"), join(root, "linked"));
    const loaded = await loadSkills(join(root, "linked"));
    expect(loaded.skills.map((skill) => skill.name)).toEqual(["pack"]);
  });
});
