import { expect, test } from "nsh/test";
import {
  baseName,
  imageTarget,
  isPicturePath,
  linkTarget,
  parentPath,
} from "../src/services/local-target";

test("sites, mail and other apps stay external", () => {
  for (const url of [
    "https://example.com/a.png",
    "http://localhost:3000/x",
    "mailto:ada@example.com",
    "tel:+100",
    "vscode://file/x",
  ])
    expect(linkTarget(url)).toEqual({ kind: "external", url });
});

test("a heading of the same text is nothing to open", () => {
  expect(linkTarget("#install")).toEqual({ kind: "anchor" });
  expect(linkTarget("")).toEqual({ kind: "anchor" });
});

test("file URLs are the machine's paths, decoded", () => {
  expect(linkTarget("file:///home/ada/notes.md")).toEqual({
    kind: "local",
    path: "/home/ada/notes.md",
  });
  expect(linkTarget("file://localhost/srv/a%20b.txt")).toEqual({
    kind: "local",
    path: "/srv/a b.txt",
  });
  expect(linkTarget("file:///home/ada/%E8%AF%B4%E6%98%8E.md")).toEqual({
    kind: "local",
    path: "/home/ada/说明.md",
  });
  expect(linkTarget("file://server/share/x.txt")).toEqual({
    kind: "local",
    path: "//server/share/x.txt",
  });
});

test("POSIX, home and relative paths are files", () => {
  expect(linkTarget("/etc/hosts")).toEqual({
    kind: "local",
    path: "/etc/hosts",
  });
  expect(linkTarget("~/notes.md")).toEqual({
    kind: "local",
    path: "~/notes.md",
  });
  expect(linkTarget("~")).toEqual({ kind: "local", path: "~" });
  expect(linkTarget("./src/app.ts")).toEqual({
    kind: "local",
    path: "./src/app.ts",
  });
  expect(linkTarget("../up.md")).toEqual({ kind: "local", path: "../up.md" });
  expect(linkTarget("src/app.ts")).toEqual({
    kind: "local",
    path: "src/app.ts",
  });
  expect(linkTarget("docs/")).toEqual({ kind: "local", path: "docs/" });
  expect(linkTarget("my%20file.md")).toEqual({
    kind: "local",
    path: "my file.md",
  });
});

test("a line is read from :12, :12:5, #L12 and #L12-L20", () => {
  expect(linkTarget("src/app.ts:12")).toEqual({
    kind: "local",
    path: "src/app.ts",
    line: 12,
  });
  expect(linkTarget("/srv/app.ts:7:3")).toEqual({
    kind: "local",
    path: "/srv/app.ts",
    line: 7,
  });
  expect(linkTarget("README.md:40")).toEqual({
    kind: "local",
    path: "README.md",
    line: 40,
  });
  expect(linkTarget("~/a.ts#L9")).toEqual({
    kind: "local",
    path: "~/a.ts",
    line: 9,
  });
  expect(linkTarget("file:///srv/app.ts#L12-L20")).toEqual({
    kind: "local",
    path: "/srv/app.ts",
    line: 12,
  });
  expect(linkTarget("file:///srv/app.ts:30")).toEqual({
    kind: "local",
    path: "/srv/app.ts",
    line: 30,
  });
});

test("Windows drives, backslashes and UNC paths are files, not schemes", () => {
  expect(linkTarget("C:\\Users\\ada\\a.txt")).toEqual({
    kind: "local",
    path: "C:\\Users\\ada\\a.txt",
  });
  expect(linkTarget("C:/Users/ada/a.txt:3")).toEqual({
    kind: "local",
    path: "C:/Users/ada/a.txt",
    line: 3,
  });
  expect(linkTarget("file:///C:/Users/ada/a.txt")).toEqual({
    kind: "local",
    path: "C:/Users/ada/a.txt",
  });
  expect(linkTarget("\\\\server\\share\\a.txt")).toEqual({
    kind: "local",
    path: "\\\\server\\share\\a.txt",
  });
  expect(linkTarget("D:")).toEqual({ kind: "local", path: "D:" });
});

test("images: local paths are read on the machine, anything else as it is", () => {
  expect(imageTarget("file:///home/ada/shot.png")).toEqual({
    kind: "local",
    path: "/home/ada/shot.png",
  });
  expect(imageTarget("./shots/a.png")).toEqual({
    kind: "local",
    path: "./shots/a.png",
  });
  expect(imageTarget("~/a.png")).toEqual({ kind: "local", path: "~/a.png" });
  expect(imageTarget("C:\\shots\\a.png")).toEqual({
    kind: "local",
    path: "C:\\shots\\a.png",
  });
  for (const src of [
    "https://example.com/a.png",
    "data:image/png;base64,AAAA",
    "blob:https://eta/1",
  ])
    expect(imageTarget(src)).toEqual({ kind: "remote", src });
});

test("picture names, base names and parents", () => {
  expect(isPicturePath("/a/b.PNG")).toBe(true);
  expect(isPicturePath("a.jpeg")).toBe(true);
  expect(isPicturePath("a.svg")).toBe(false);
  expect(baseName("/a/b/c.ts")).toBe("c.ts");
  expect(baseName("C:\\a\\b\\")).toBe("b");
  expect(parentPath("/a/b")).toBe("/a");
  expect(parentPath("/a")).toBe("/");
  expect(parentPath("/")).toBe("/");
  expect(parentPath("C:/a")).toBe("C:/");
});
