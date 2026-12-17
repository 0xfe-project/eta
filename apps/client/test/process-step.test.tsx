import { expect, open, test } from "nsh/test";
import {
  fontFamily,
  monoFontFamily,
  nextMonoFont,
  nextSansFont,
} from "../src/shared/theme";

const legacyMono = monoFontFamily({ interface: "", mono: "" });
const legacySans = fontFamily("");

test("an esmrun step shows the start of its script", async () => {
  const app = await open("./fixtures/process-step.tsx", {
    width: 800,
    height: 900,
  });
  expect(app.shows("esmrun · const files = await eta.fs.list('src');")).toBe(
    true,
  );
});

test("an esmrun step with one view effect shows the viewed path", async () => {
  const app = await open("./fixtures/process-step.tsx", {
    width: 800,
    height: 900,
  });
  expect(app.shows("view · src/foo.ts")).toBe(true);
});

test("a Bash step shows its command", async () => {
  const app = await open("./fixtures/process-step.tsx", {
    width: 800,
    height: 900,
  });
  expect(app.shows("Bash · ls -la")).toBe(true);
});

test("Legacy and Next process boxes use monospace typography while outside prose stays sans", async () => {
  const app = await open("./fixtures/process-step.tsx", {
    width: 800,
    height: 1200,
    locale: "en-US",
  });

  // Legacy process box uses monospace font
  expect(
    app.spanStyle("id:legacy-process-box >> text:Bash · ls -la").fontFamily,
  ).toBe(legacyMono);
  expect(
    app.spanStyle("id:legacy-process-box >> text:Thinking process line")
      .fontFamily,
  ).toBe(legacyMono);
  expect(
    app.spanStyle("id:legacy-process-box >> text:Intermediate note prose")
      .fontFamily,
  ).toBe(legacyMono);

  // Next process box uses nextMonoFont
  expect(
    app.spanStyle("id:next-process-box >> text:Bash · ls -la").fontFamily,
  ).toBe(nextMonoFont);
  expect(
    app.spanStyle("id:next-process-box >> text:Thinking process line")
      .fontFamily,
  ).toBe(nextMonoFont);
  expect(
    app.spanStyle("id:next-process-box >> text:Intermediate note prose")
      .fontFamily,
  ).toBe(nextMonoFont);

  // Next transcript modal blocks use nextMonoFont
  expect(
    app.spanStyle("id:next-transcript-box >> text:Modal thinking text")
      .fontFamily,
  ).toBe(nextMonoFont);
  expect(
    app.spanStyle("id:next-transcript-box >> text:Modal summary prose")
      .fontFamily,
  ).toBe(nextMonoFont);
  expect(
    app.spanStyle("id:next-transcript-box >> text:/workspace").fontFamily,
  ).toBe(nextMonoFont);

  // Non-process prose outside remains sans
  expect(
    app.spanStyle("id:outside-legacy-prose >> text:Outside legacy prose")
      .fontFamily,
  ).toBe(legacySans);
  expect(
    app.spanStyle("id:outside-next-prose >> text:Outside next prose")
      .fontFamily,
  ).toBe(nextSansFont);
});
