import { expect, open, test } from "nsh/test";

// A Markdown file's preview keeps the highlighted source it opens with, and a
// 源码/预览 toggle renders the text beside it: headings, lists, tables and code
// as the chat draws them, a project-relative image read and drawn in place,
// its alt text when it cannot be read, and a note when it is over the cap.

const fixture = "./fixtures/files-md-preview.tsx";

const rawLeftovers = (app: Awaited<ReturnType<typeof open>>) =>
  app.texts().filter((text) => /# Zenith|\| ----|!\[/.test(text));

test("a Markdown file opens as source and its preview renders the document (zh-CN)", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });
  await app.press("label:文件");
  await app.waitFor("text:README.md");

  // Source first, as it always was, with the toggle next to it.
  await app.press("label:README.md");
  await app.waitFor("label:源码");
  expect(app.shows("label:预览")).toBe(true);
  expect(app.texts().some((text) => text.includes("# Zenith"))).toBe(true);

  // The preview draws the document: no raw syntax, the table as cells, the
  // code as code.
  await app.press("label:预览");
  await app.waitFor("text:Details");
  expect(rawLeftovers(app)).toEqual([]);
  expect(app.shows("text:alpha")).toBe(true);
  expect(app.texts().some((text) => text.includes("export const hi"))).toBe(
    true,
  );

  // A project image over the cap says so with its size; one the project does
  // not have, and one off the internet, leave their alt text.
  expect(app.shows("text:图片过大，未显示：big.png（512 KB）")).toBe(true);
  expect(app.shows("text:Missing")).toBe(true);
  expect(app.shows("text:Remote")).toBe(true);

  // Back to source, exactly as it opened.
  await app.press("label:源码");
  await app.waitUntil(() =>
    app.texts().some((text) => text.includes("# Zenith")),
  );
});

test("the preview speaks English too (en-US)", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "en-US",
  });
  await app.press("label:Files");
  await app.waitFor("text:README.md");
  await app.press("label:README.md");
  await app.waitFor("label:Source");
  await app.press("label:Preview");
  await app.waitFor("text:Details");
  expect(app.shows("text:Picture too large to show: big.png (512 KB)")).toBe(
    true,
  );
});

test("a plain file has no toggle, and a picture file draws whole", async () => {
  const app = await open(fixture, {
    width: 1440,
    height: 900,
    locale: "zh-CN",
  });
  await app.press("label:文件");
  await app.waitFor("text:logo.bin");
  await app.press("label:docs");
  await app.waitFor("text:banner.png");
  await app.press("label:banner.png");
  await app.waitFor("label:复制路径");
  expect(app.shows("label:预览")).toBe(false);
  await app.press("label:关闭");
  await app.waitUntil(() => !app.shows("label:复制路径"));

  // One over the cap arrives without bytes and says so instead.
  await app.press("label:上一级目录");
  await app.waitFor("text:logo.bin");
  await app.press("label:logo.bin");
  await app.waitFor("text:二进制文件");
});
