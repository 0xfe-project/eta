import { describe, expect, test } from "nsh/test";
import {
  buildSkillMarkdown,
  formatSkillSize,
  isValidSkillSlug,
  parseSkillFrontmatter,
  skillSlug,
  sortSkillEntries,
  splitMarkdownFrontmatter,
} from "../src/next/pages/plugins/skill-helpers";

describe("skill-helpers", () => {
  test("formats tabular byte sizes cleanly", () => {
    expect(formatSkillSize(0)).toBe("0 B");
    expect(formatSkillSize(258)).toBe("258 B");
    expect(formatSkillSize(1843)).toBe("1.8 KB");
    expect(formatSkillSize(14_200)).toBe("14 KB");
    expect(formatSkillSize(1_572_864)).toBe("1.5 MB");
  });

  test("pins SKILL.md first, then directories, then files alphabetically", () => {
    const sorted = sortSkillEntries(
      [
        { path: "notes.md", kind: "file", size: 120 },
        { path: "scripts", kind: "directory", size: 0 },
        { path: "assets", kind: "directory", size: 0 },
        { path: "SKILL.md", kind: "file", size: 4200 },
        { path: "README.md", kind: "file", size: 300 },
      ],
      true,
    );
    expect(sorted.map((e) => e.path)).toEqual([
      "SKILL.md",
      "assets",
      "scripts",
      "notes.md",
      "README.md",
    ]);
  });

  test("parses frontmatter fields including disable-model-invocation and allowed-tools", () => {
    const fm = parseSkillFrontmatter(
      [
        "name: eta-verify",
        'description: "Use when verifying Eta UI, wire/tRPC, or host behavior."',
        "disable-model-invocation: true",
        "allowed-tools:",
        "  - read_file",
        "  - run_command",
        "license: MIT",
      ].join("\n"),
    );
    expect(fm.name).toBe("eta-verify");
    expect(fm.description).toBe(
      "Use when verifying Eta UI, wire/tRPC, or host behavior.",
    );
    expect(fm.disableModelInvocation).toBe(true);
    expect(fm.allowedTools).toEqual(["read_file", "run_command"]);
    expect(fm.license).toBe("MIT");
  });

  test("parses inline array allowed-tools and folded descriptions", () => {
    const fm = parseSkillFrontmatter(
      [
        "name: release-check",
        "description: >",
        "  Check release artifacts",
        "  and checksums.",
        "allowed-tools: [bash, grep]",
      ].join("\n"),
    );
    expect(fm.description).toBe("Check release artifacts and checksums.");
    expect(fm.allowedTools).toEqual(["bash", "grep"]);
  });

  test("builds valid SKILL.md while preserving unknown frontmatter keys", () => {
    const md = buildSkillMarkdown({
      name: "weekly-report",
      description: "Summarize weekly progress: PRs, incidents, next steps.",
      disableModelInvocation: true,
      body: "# Weekly Report\n\nCollect milestones.\n",
      extraRawMetadata:
        "name: old\nallowed-tools:\n  - read_file\nlicense: Apache-2.0\n",
    });
    expect(md).toContain("name: weekly-report");
    expect(md).toContain("disable-model-invocation: true");
    expect(md).toContain("allowed-tools:");
    expect(md).toContain("  - read_file");
    expect(md).toContain("license: Apache-2.0");
    expect(md).not.toContain("name: old");
    const split = splitMarkdownFrontmatter(md);
    expect(split.body.startsWith("# Weekly Report")).toBe(true);
  });

  test("normalizes and validates skill slugs", () => {
    expect(skillSlug("  Weekly Report!! ")).toBe("weekly-report");
    expect(isValidSkillSlug("weekly-report")).toBe(true);
    expect(isValidSkillSlug("Weekly_Report")).toBe(false);
    expect(isValidSkillSlug("-bad")).toBe(false);
    expect(isValidSkillSlug("")).toBe(false);
  });
});
