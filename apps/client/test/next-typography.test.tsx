import { expect, open, test } from "nsh/test";
import {
  buildNextMarkdownStyles,
  nextProseLineHeight,
} from "../src/next/ui/markdown";
import {
  NEXT_STRONG_WEIGHT,
  NEXT_TITLE_WEIGHT,
  nextFontWeight,
} from "../src/next/ui/text";
import {
  appFont,
  fontFamily,
  light,
  monoFontFamily,
  nextMonoFont,
  nextSansFont,
  textFaces,
} from "../src/shared/theme";
import { weight } from "../src/shared/tokens";

test("Next UI default font stacks keep Plus Jakarta Sans, MiSans VF, and Commit Mono while preserving Legacy stacks and typeScale", () => {
  expect(nextSansFont).toBe(
    '"Plus Jakarta Sans", "MiSans VF", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  );
  expect(nextMonoFont).toBe(
    '"Commit Mono", "MiSans VF", ui-monospace, SFMono-Regular, Menlo, monospace',
  );

  // Legacy stacks and typeScale remain untouched.
  expect(appFont).toBe("AKR DWG SC NFM");
  expect(fontFamily("")).toContain("AKR DWG SC NFM");
  expect(monoFontFamily({ interface: "", mono: "" })).toContain(
    "AKR DWG SC NFM",
  );
  expect(monoFontFamily({ interface: "", mono: "" }, nextMonoFont)).toBe(
    nextMonoFont,
  );
  expect(
    monoFontFamily({ interface: "Fira Sans", mono: "" }, nextMonoFont),
  ).toBe(`"Fira Sans", ${nextMonoFont}`);
  expect(
    monoFontFamily(
      { interface: "Fira Sans", mono: "JetBrains Mono" },
      nextMonoFont,
    ),
  ).toBe(`"JetBrains Mono", "Fira Sans", ${nextMonoFont}`);

  const face = textFaces();
  expect(face("body")).toEqual({ size: 14, line: 20, prose: 22 });
  expect(nextProseLineHeight(face("body"))).toBe(24);
  expect(nextProseLineHeight(face("small"))).toBe(20);
});

test("nextFontWeight caps Next UI strong text at 550 and titles at 600", () => {
  expect(NEXT_STRONG_WEIGHT).toBe(550);
  expect(NEXT_TITLE_WEIGHT).toBe(600);

  expect(nextFontWeight(undefined, "body")).toBe(400);
  expect(nextFontWeight(weight.regular, "body")).toBe(400);
  expect(nextFontWeight(weight.medium, "body")).toBe(500);
  expect(nextFontWeight(weight.strong, "body")).toBe(550);
  expect(nextFontWeight(weight.bold, "body")).toBe(550);
  expect(nextFontWeight(weight.bold, "small")).toBe(550);
  expect(nextFontWeight(weight.bold, "caption")).toBe(550);

  expect(nextFontWeight(weight.medium, "title")).toBe(500);
  expect(nextFontWeight(weight.strong, "subtitle")).toBe(600);
  expect(nextFontWeight(weight.bold, "subtitle")).toBe(600);
  expect(nextFontWeight(weight.bold, "title")).toBe(600);
  expect(nextFontWeight(weight.bold, "display")).toBe(600);
});

test("buildNextMarkdownStyles uses 24px body prose line-height, gentle weights, and Commit Mono code stack", () => {
  const face = textFaces();
  const bodyStyles = buildNextMarkdownStyles(
    light,
    nextSansFont,
    nextMonoFont,
    face,
    "body",
  );
  expect(bodyStyles.root).toMatchObject({
    fontFamily: nextSansFont,
    fontSize: 14,
    lineHeight: 24,
  });
  expect(bodyStyles.heading1).toMatchObject({ fontWeight: 600 });
  expect(bodyStyles.heading2).toMatchObject({ fontWeight: 600 });
  expect(bodyStyles.heading3).toMatchObject({
    fontSize: 14,
    lineHeight: 24,
    fontWeight: 600,
  });
  expect(bodyStyles.strong).toMatchObject({ fontWeight: 550 });
  expect(bodyStyles.tableHeaderCell).toMatchObject({ fontWeight: 550 });
  expect(bodyStyles.code).toMatchObject({ fontFamily: nextMonoFont });
  expect(bodyStyles.codeBlockCode).toMatchObject({ fontFamily: nextMonoFont });

  const smallStyles = buildNextMarkdownStyles(
    light,
    nextSansFont,
    nextMonoFont,
    face,
    "small",
  );
  expect(smallStyles.root).toMatchObject({
    fontSize: 12,
    lineHeight: 20,
  });
});

test("NextText and NextMarkdown apply weight caps, relaxed prose leading, and custom Fonts() overrides in headless render", async () => {
  const app = await open("./fixtures/next-typography.tsx", {
    width: 1000,
    height: 800,
    locale: "en-US",
  });
  await app.waitFor("label:Prose");

  expect(app.spanStyle("text:Body regular")).toMatchObject({
    fontFamily: nextSansFont,
    fontWeight: 400,
  });
  expect(app.spanStyle("text:Body medium").fontWeight).toBe(500);
  expect(app.spanStyle("text:Body strong").fontWeight).toBe(550);
  expect(app.spanStyle("text:Body bold").fontWeight).toBe(550);
  expect(app.spanStyle("text:Small style bold").fontWeight).toBe(550);
  expect(app.spanStyle("text:Caption bold").fontWeight).toBe(550);
  expect(app.spanStyle("text:Subtitle bold").fontWeight).toBe(600);
  expect(app.spanStyle("text:Title bold").fontWeight).toBe(600);
  expect(app.spanStyle("text:Display bold").fontWeight).toBe(600);
  expect(app.spanStyle("text:Mono label").fontFamily).toBe(nextMonoFont);

  expect(app.spanStyle("label:Prose >> text:Mixed")).toMatchObject({
    fontFamily: nextSansFont,
    fontSize: 14,
    lineHeight: 24,
    fontWeight: 400,
  });
  expect(app.spanStyle("label:Prose >> text:strong prose")).toMatchObject({
    fontWeight: 550,
    lineHeight: 24,
  });
  expect(app.spanStyle("label:Prose >> text:Heading Two").fontWeight).toBe(600);
  expect(app.spanStyle("label:Prose >> text:ColHead").fontWeight).toBe(550);
  expect(app.spanStyle("label:Prose >> text:inlineCode()").fontFamily).toBe(
    nextMonoFont,
  );
  expect(
    app.spanStyle("label:Prose >> text:const codeBlockLine = 1;").fontFamily,
  ).toBe(nextMonoFont);

  // User-chosen Fonts() override prepends Next UI default stacks.
  await app.press("id:toggle-custom-fonts");
  await app.waitUntil(
    () =>
      app
        .spanStyle("text:Body regular")
        .fontFamily?.startsWith('"Fira Sans"') ?? false,
  );
  expect(app.spanStyle("text:Body regular").fontFamily).toBe(
    `"Fira Sans", ${nextSansFont}`,
  );
  expect(app.spanStyle("text:Mono label").fontFamily).toBe(
    `"JetBrains Mono", ${nextMonoFont}`,
  );
  expect(app.spanStyle("label:Prose >> text:Mixed").fontFamily).toBe(
    `"Fira Sans", ${nextSansFont}`,
  );
  expect(app.spanStyle("label:Prose >> text:inlineCode()").fontFamily).toBe(
    `"JetBrains Mono", "Fira Sans", ${nextMonoFont}`,
  );

  await app.press("id:reset-default-fonts");
  await app.waitUntil(
    () => app.spanStyle("text:Body regular").fontFamily === nextSansFont,
  );
});
