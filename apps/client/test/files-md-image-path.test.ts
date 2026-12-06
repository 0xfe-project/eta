import { projectImageMime } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { isMarkdownPath } from "../src/pages/chat/files/format";
import {
  resolveMarkdownImage,
  resolveMarkdownLink,
} from "../src/pages/chat/files/markdown";

// The paths behind a Markdown preview's 源码/预览 toggle: which files it offers
// the toggle for, where an image ref of a Markdown file lives inside its
// project, and which extensions the preview asks as bytes.

test("only a Markdown file's preview offers the toggle", () => {
  expect(isMarkdownPath("README.md")).toBe(true);
  expect(isMarkdownPath("notes.markdown")).toBe(true);
  expect(isMarkdownPath("a/b/c.MD")).toBe(true);
  expect(isMarkdownPath("notes.txt")).toBe(false);
  expect(isMarkdownPath("changelog.mdx")).toBe(false);
  expect(isMarkdownPath("makefile")).toBe(false);
  expect(isMarkdownPath("dir/.hidden")).toBe(false);
});

test("an image ref resolves against the Markdown file's own directory", () => {
  expect(resolveMarkdownImage("README.md", "img.png")).toBe("img.png");
  expect(resolveMarkdownImage("README.md", "./docs/img.png")).toBe(
    "docs/img.png",
  );
  expect(resolveMarkdownImage("docs/guide.md", "./img.png")).toBe(
    "docs/img.png",
  );
  expect(resolveMarkdownImage("docs/guide.md", "../assets/a.png")).toBe(
    "assets/a.png",
  );
  expect(resolveMarkdownImage("docs/deep/guide.md", "../a.png")).toBe(
    "docs/a.png",
  );
  // Escapes (`My%20Image.png`) decode to the file they name.
  expect(resolveMarkdownImage("README.md", "My%20Image.png")).toBe(
    "My Image.png",
  );
});

test("a ref that is not a project file resolves to nothing", () => {
  expect(resolveMarkdownImage("README.md", "")).toBeUndefined();
  // Off the internet, or into it.
  expect(
    resolveMarkdownImage("README.md", "https://example.com/a.png"),
  ).toBeUndefined();
  expect(
    resolveMarkdownImage("README.md", "data:image/png;base64,xx"),
  ).toBeUndefined();
  expect(resolveMarkdownImage("README.md", "mailto:a@b.c")).toBeUndefined();
  // Absolute, Windows, or a query a local file never has.
  expect(resolveMarkdownImage("README.md", "/etc/passwd")).toBeUndefined();
  expect(resolveMarkdownImage("README.md", "C:\\pics\\a.png")).toBeUndefined();
  expect(resolveMarkdownImage("README.md", "a.png?v=2")).toBeUndefined();
  // Climbing out of the project.
  expect(resolveMarkdownImage("README.md", "../out.png")).toBeUndefined();
  expect(
    resolveMarkdownImage("docs/guide.md", "../../out.png"),
  ).toBeUndefined();
  expect(resolveMarkdownImage("README.md", "a/../../out.png")).toBeUndefined();
});

test("a link resolves against the Markdown file's own directory", () => {
  expect(resolveMarkdownLink("README.md", "docs/guide.md")).toBe(
    "docs/guide.md",
  );
  expect(resolveMarkdownLink("README.md", "./notes.txt")).toBe("notes.txt");
  expect(resolveMarkdownLink("docs/guide.md", "../notes.txt")).toBe(
    "notes.txt",
  );
  expect(resolveMarkdownLink("docs/deep/guide.md", "../a.md")).toBe(
    "docs/a.md",
  );
});

test("a link that is not a project file resolves to nothing", () => {
  // A heading of this document is not a file.
  expect(resolveMarkdownLink("README.md", "#zenith")).toBeUndefined();
  // A fragment of a real file is dropped: the file opens, at its top.
  expect(resolveMarkdownLink("README.md", "docs/guide.md#steps")).toBe(
    "docs/guide.md",
  );
  // Off the internet, absolute, a Windows path, out of the project.
  expect(
    resolveMarkdownLink("README.md", "https://example.com/"),
  ).toBeUndefined();
  expect(resolveMarkdownLink("README.md", "/etc/passwd")).toBeUndefined();
  expect(resolveMarkdownLink("README.md", "C:\\docs\\a.md")).toBeUndefined();
  expect(resolveMarkdownLink("README.md", "../outside.md")).toBeUndefined();
});

test("image bytes are asked for the extensions the wire draws", () => {
  expect(projectImageMime("a.png")).toBe("image/png");
  expect(projectImageMime("b.PNG")).toBe("image/png");
  expect(projectImageMime("c.jpeg")).toBe("image/jpeg");
  expect(projectImageMime("d.webp")).toBe("image/webp");
  expect(projectImageMime("e.avif")).toBe("image/avif");
  // Everything else stays what it was: no bytes, no pretence.
  expect(projectImageMime("f.txt")).toBeUndefined();
  expect(projectImageMime("g.svg")).toBeUndefined();
  expect(projectImageMime("noext")).toBeUndefined();
  expect(projectImageMime("dir/.hidden")).toBeUndefined();
  expect(projectImageMime("trailing.")).toBeUndefined();
});
