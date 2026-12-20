import { describe, expect, it } from "vitest";
import { applyItem, buildMenu, slashAt } from "../src/composer-menu";

describe("composer-menu skills under @", () => {
  const skills = [
    {
      name: "deploy-check",
      description: "Verify production release readiness",
      source: "project" as const,
    },
    {
      name: "review-pr",
      description: "Inspect pull request diffs for regressions",
      source: "plugin" as const,
    },
  ];

  it("includes skills under @ alongside members and files", () => {
    const menu = buildMenu({
      text: "@",
      members: [{ id: "ada", name: "Ada", busy: false }],
      skills,
      files: ["src/index.ts"],
      tasks: [],
      dismissed: false,
    });
    expect(menu?.kind).toBe("at");
    expect(menu?.items.map((item) => item.kind)).toEqual([
      "member",
      "skill",
      "skill",
      "file",
    ]);
    expect(menu?.items[1]).toEqual({
      kind: "skill",
      value: "/deploy-check ",
      label: "deploy-check",
      description: "Verify production release readiness",
      source: "project",
    });
  });

  it("matches skills by both name and description case-insensitively", () => {
    const byName = buildMenu({
      text: "@DEP",
      members: [],
      skills,
      files: [],
      tasks: [],
      dismissed: false,
    });
    expect(byName?.items.map((i) => i.label)).toEqual(["deploy-check"]);

    const byDesc = buildMenu({
      text: "@regressions",
      members: [],
      skills,
      files: [],
      tasks: [],
      dismissed: false,
    });
    expect(byDesc?.items.map((i) => i.label)).toEqual(["review-pr"]);
  });

  it("does not surface skills under #", () => {
    const menu = buildMenu({
      text: "#deploy",
      members: [],
      skills,
      files: [],
      tasks: [],
      dismissed: false,
    });
    expect(menu).toBeNull();
  });
});

describe("composer-menu skills under /", () => {
  const skills = [
    {
      name: "deploy-check",
      description: "Verify production release readiness",
      source: "project" as const,
    },
    {
      name: "review-pr",
      description: "Inspect pull request diffs for regressions",
      source: "plugin" as const,
    },
    {
      name: "dep-audit",
      description: "Check dependencies for known vulnerabilities",
      source: "user" as const,
    },
  ];

  const baseInput = {
    members: [{ id: "ada", name: "Ada", busy: false }],
    skills,
    files: ["src/index.ts"],
    tasks: [
      {
        number: 42,
        title: "Deploy task",
        status: "in_progress",
        conversationId: "conv-1",
        updatedAt: 1,
      },
    ],
    dismissed: false,
  };

  it("matches start-of-line / and returns skill items only", () => {
    const empty = buildMenu({ ...baseInput, text: "/" });
    expect(empty?.kind).toBe("slash");
    expect(empty?.start).toBe(0);
    expect(empty?.query).toBe("");
    expect(empty?.items.map((i) => i.kind)).toEqual([
      "skill",
      "skill",
      "skill",
    ]);
    expect(empty?.items[0]).toEqual({
      kind: "skill",
      value: "/deploy-check ",
      label: "deploy-check",
      description: "Verify production release readiness",
      source: "project",
    });

    const filtered = buildMenu({ ...baseInput, text: "/REV" });
    expect(filtered?.kind).toBe("slash");
    expect(filtered?.items.map((i) => i.label)).toEqual(["review-pr"]);
  });

  it("matches inline / after whitespace, ASCII ,!?;, and CJK punctuation", () => {
    const afterSpace = buildMenu({ ...baseInput, text: "Please run /dep" });
    expect(afterSpace?.kind).toBe("slash");
    expect(afterSpace?.start).toBe(11);
    expect(afterSpace?.query).toBe("dep");

    const afterNewline = buildMenu({ ...baseInput, text: "first line\n/rev" });
    expect(afterNewline?.kind).toBe("slash");
    expect(afterNewline?.start).toBe(11);
    expect(afterNewline?.items.map((i) => i.label)).toEqual(["review-pr"]);

    const afterComma = buildMenu({ ...baseInput, text: "Wait, /dep" });
    expect(afterComma?.kind).toBe("slash");
    expect(afterComma?.start).toBe(6);

    const afterBang = buildMenu({ ...baseInput, text: "Run!/dep" });
    expect(afterBang?.kind).toBe("slash");
    expect(afterBang?.start).toBe(4);

    const afterCjkComma = buildMenu({ ...baseInput, text: "请运行，/dep" });
    expect(afterCjkComma?.kind).toBe("slash");
    expect(afterCjkComma?.start).toBe(4);
    expect(afterCjkComma?.items[0]?.value).toBe("/deploy-check ");
    expect(
      applyItem("请运行，/dep", afterCjkComma!, afterCjkComma!.items[0]!).text,
    ).toBe("请运行，/deploy-check ");

    const afterCjkColon = buildMenu({ ...baseInput, text: "试一下：/rev" });
    expect(afterCjkColon?.kind).toBe("slash");
    expect(afterCjkColon?.items.map((i) => i.label)).toEqual(["review-pr"]);

    const afterMentionCjk = buildMenu({ ...baseInput, text: "@Ada，/dep" });
    expect(afterMentionCjk?.kind).toBe("slash");
    expect(afterMentionCjk?.start).toBe(5);
    expect(afterMentionCjk?.query).toBe("dep");
    expect(
      applyItem("@Ada，/dep", afterMentionCjk!, afterMentionCjk!.items[0]!)
        .text,
    ).toBe("@Ada，/deploy-check ");

    const afterSlashCjkMention = buildMenu({
      ...baseInput,
      text: "/deploy，@A",
    });
    expect(afterSlashCjkMention?.kind).toBe("at");
    expect(afterSlashCjkMention?.start).toBe(8);
    expect(afterSlashCjkMention?.query).toBe("A");
  });

  it("ranks name matches ahead of description matches and caps at MAX_SKILLS (8)", () => {
    const ranked = buildMenu({
      ...baseInput,
      skills: [
        { name: "alpha", description: "Contains deploy keyword" },
        { name: "deploy-check", description: "Verify readiness" },
      ],
      text: "/deploy",
    });
    expect(ranked?.items.map((i) => i.label)).toEqual([
      "deploy-check",
      "alpha",
    ]);

    const descOnly = buildMenu({ ...baseInput, text: "/regressions" });
    expect(descOnly?.items.map((i) => i.label)).toEqual(["review-pr"]);

    const many = Array.from({ length: 12 }, (_, idx) => ({
      name: `skill-${idx}`,
      description: `Skill number ${idx}`,
    }));
    const capped = buildMenu({ ...baseInput, skills: many, text: "/" });
    expect(capped?.items).toHaveLength(8);
  });

  it("does not false-trigger on URLs, relative paths, or multi-segment paths", () => {
    const negatives = [
      "https://eta.dev",
      "http://localhost:8787/api",
      "https:/",
      "./foo",
      "../bar",
      "check ./scripts/run",
      "a/b",
      "/home/user",
      "cd /home/user",
      "//comment",
    ];
    for (const text of negatives) {
      expect(slashAt(text), `slashAt(${JSON.stringify(text)})`).toBeNull();
      expect(
        buildMenu({ ...baseInput, text }),
        `buildMenu(${JSON.stringify(text)})`,
      ).toBeNull();
    }
  });

  it("keeps @file/path completion under kind 'at'", () => {
    expect(slashAt("@src/index.ts")).toBeNull();
    const menu = buildMenu({ ...baseInput, text: "@src/index.ts" });
    expect(menu?.kind).toBe("at");
    expect(menu?.items.map((i) => i.value)).toEqual(["@src/index.ts "]);
  });

  it("returns null when no skill matches", () => {
    expect(buildMenu({ ...baseInput, text: "/nonexistent" })).toBeNull();
    expect(buildMenu({ ...baseInput, skills: [], text: "/" })).toBeNull();
  });
});
