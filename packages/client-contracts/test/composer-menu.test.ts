import { describe, expect, it } from "vitest";
import { buildMenu } from "../src/composer-menu";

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
