import { describe, expect, it } from "vitest";
import { selectedTreePath, TreeError } from "../src/tree";

describe("selection on the executing place", () => {
  it("resolves native Windows relative, drive and UNC selections below the workspace", () => {
    const workspace = "C:\\Project Files";
    const file = "reviews\\Design 1.html";
    for (const selection of [
      file,
      `.\\${file}`,
      `c:/project files/reviews/Design 1.html`,
    ])
      expect(selectedTreePath(workspace, selection, "win32")).toBe(file);
    expect(
      selectedTreePath(
        "\\\\Nas\\Work\\Project Files",
        "//nas/work/Project Files/reviews/Design 1.html",
        "win32",
      ),
    ).toBe(file);
  });

  it("never interprets another drive, share, device or drive-relative name as a safe selection", () => {
    for (const selection of [
      "D:\\reports\\report.md",
      "\\\\nas\\work\\report.md",
      "C:report.md",
      "C:",
      "\\report.md",
      "/srv/report.md",
      "\\\\?\\C:\\project\\report.md",
      "..\\project2\\report.md",
      "report.md:token",
      ".\\.env",
      "CON.txt",
      ".",
      "private.key ",
    ])
      expect(
        () => selectedTreePath("C:\\project", selection, "win32"),
        selection,
      ).toThrow(TreeError);
    expect(() =>
      selectedTreePath(
        "\\\\nas\\work\\project",
        "\\\\nas\\other\\project\\r.md",
        "win32",
      ),
    ).toThrow(TreeError);
  });

  it("resolves POSIX absolute or ./ paths and refuses foreign or private names before any read", () => {
    const workspace = "/Users/ada/Project Files";
    for (const selection of ["./reports/a b.md", `${workspace}/reports/a b.md`])
      expect(selectedTreePath(workspace, selection, "posix")).toBe(
        "reports/a b.md",
      );
    for (const selection of [
      ".",
      "../report.md",
      "/Users/ada/other/r.md",
      "./.env.local",
      "./keys/private.pem",
      "C:/../report.md",
      "C:\\work\\report.md",
      "//server/share/report.md",
      "notes\\report.md",
    ])
      expect(
        () => selectedTreePath(workspace, selection, "posix"),
        selection,
      ).toThrow(TreeError);
  });
});
