import { expect, open, test } from "nsh/test";
import { resolveKubaiSvg } from "../src/next/ui/kubai-icon";
import { light, nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-editor-skin.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

test("NextComposer, NextTaskCommentBox, and NextInsertTrigger render Next UI skin while Legacy Composer preserves Minimalist skin", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. NextComposer: image upload chip, progress bar, failure hint, hover preview, NextPictureLightbox.
  await app.waitFor("id:next-composer-input");
  await app.press("id:test-defer-upload");
  await app.paste("id:next-composer-input", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("id:next-editor-chip");
  await app.waitFor("id:next-chip-progress");
  expect(app.viewStyle("id:next-editor-chip")?.backgroundColor).toBe(
    rgbaHex(light.selected),
  );

  // Fail upload -> red tonal chip + rounded Next hover hint.
  await app.press("id:test-fail-upload");
  await app.press("id:test-finish-upload");
  await app.waitFor("label:Retry uploading pixel.png");
  expect(app.viewStyle("id:next-editor-chip")?.backgroundColor).toBe(
    rgbaHex(light.redFill),
  );
  await app.hover("label:Retry uploading pixel.png");
  await app.waitFor("id:next-editor-hint");
  expect(app.shows("text:Upload interrupted")).toBe(true);
  await app.hover("id:next-composer-send-btn");

  // Retry succeeds -> hover preview + NextPictureLightbox.
  await app.press("label:Retry uploading pixel.png");
  const picChip = "label:View picture pixel.png · 0.1 KB";
  await app.waitFor(picChip);
  expect(app.shows("id:next-chip-progress")).toBe(false);
  await app.hover(picChip);
  await app.waitFor("id:next-picture-preview");
  await app.hover("id:next-composer-send-btn");

  await app.press(picChip);
  await app.waitFor("id:next-picture-lightbox");
  await app.waitFor("id:picture-stage");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  // Non-image file chip renders across iconVariant changes.
  await app.paste("id:next-composer-input", {
    files: ["test/composer-fixture.tsx"],
  });
  await app.waitFor("label:File composer-fixture.tsx");
  for (const variant of ["colorful", "duotone", "mono"] as const) {
    await app.press(`id:test-icon-${variant}`);
    const resolved = resolveKubaiSvg({
      name: "file",
      size: 14,
      pal: light,
      variant,
    });
    if (variant === "colorful") expect(resolved.primary).toBe(light.blue);
    else expect(resolved.primary).toBe(light.mutedInk);
  }
  await app.press("id:test-icon-colorful");
  expect(app.shows("label:File composer-fixture.tsx")).toBe(true);

  // Long paste folds into Next editor chip and previews via NextPastePreview.
  await app.paste("id:next-composer-input", {
    text: "line1\nline2\nline3\nline4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");
  await app.hover("label:Unfold pasted text (4 lines)");
  await app.waitFor("id:next-paste-preview");

  // @mention popover renders Next rounded tonal popover (soft selected, NOT black invert) in Light & Dark.
  await app.type("id:next-composer-input", " @");
  await app.waitFor("id:next-suggestion-popover");
  expect(
    app.viewStyle("id:next-suggestion-option >> nth=0")?.backgroundColor,
  ).toBe(rgbaHex(light.selected));
  expect(
    app.viewStyle("id:next-suggestion-option >> nth=0")?.backgroundColor,
  ).not.toBe(rgbaHex(light.ink));

  await app.press("id:test-theme-dark");
  await app.waitFor("text:MODE:next-chat SCHEME:dark");
  expect(
    app.viewStyle("id:next-suggestion-option >> nth=0")?.backgroundColor,
  ).toBe(rgbaHex(nextElevation(palette("dark")).cardActive));
  await app.press("id:test-theme-light");
  await app.waitFor("text:MODE:next-chat SCHEME:light");

  // Picking mention inserts NextMentionChip with Plus Jakarta Sans font stack.
  await app.press("label:Mention Ada");
  await app.waitFor("id:next-mention-chip");
  expect(app.viewStyle("id:next-mention-chip")?.backgroundColor).toBe(
    rgbaHex(light.blueFill),
  );
  expect(
    app.spanStyle("id:next-mention-chip >> text:/@Ada/").fontFamily,
  ).toContain("Plus Jakarta Sans");

  // #task popover also renders via NextSuggestionList.
  await app.type("id:next-composer-input", " #");
  await app.waitFor("id:next-suggestion-popover");
  expect(app.shows("text:#101")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:next-suggestion-popover"));

  // Code block inside NextComposer uses Next recessed chrome + Plus Jakarta Sans header font.
  await app.keyboard.press("shift+enter");
  await app.type("id:next-composer-input", "```ts");
  await app.keyboard.press("enter");
  await app.type("id:next-composer-input", "const x = 1;");
  await app.waitFor("id:eta-code-block-header");
  expect(app.viewStyle("id:eta-code-block-header")?.backgroundColor).toBe(
    rgbaHex(light.surface),
  );
  expect(
    app.spanStyle("id:eta-code-block-header >> text:ts").fontFamily,
  ).toContain("Plus Jakarta Sans");

  await app.press("id:test-theme-dark");
  await app.waitFor("text:MODE:next-chat SCHEME:dark");
  expect(app.viewStyle("id:eta-code-block-header")?.backgroundColor).toBe(
    rgbaHex(nextElevation(palette("dark")).recessed),
  );
  await app.press("id:test-theme-light");
  await app.waitFor("text:MODE:next-chat SCHEME:light");
});

test("NextTaskCommentBox and NextInsertTrigger use Next editor skin and Escape closes NextPictureLightbox", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:test-mode-next-task");
  await app.waitFor("id:next-task-detail-comment-input");
  await app.paste("id:next-task-detail-comment-input", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("id:next-editor-chip");
  await app.press("label:View picture pixel.png · 0.1 KB");
  await app.waitFor("id:next-picture-lightbox");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:next-picture-lightbox"));

  await app.type("id:next-task-detail-comment-input", "Ask @B");
  await app.waitFor("id:next-suggestion-popover");
  await app.press("label:Mention Bo");
  await app.waitFor("id:next-mention-chip");

  await app.press("id:test-mode-next-insert");
  await app.waitFor("id:next-insert-btn-m-anchor");
  await app.press("id:next-insert-btn-m-anchor");
  await app.waitFor("id:next-insert-input");
  await app.paste("id:next-insert-input", {
    text: "i1\ni2\ni3\ni4",
  });
  await app.waitFor("id:next-editor-chip");
});

test("Legacy Composer preserves Minimalist skin", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.press("id:test-mode-legacy-chat");
  await app.waitFor("id:eta-editor");
  await app.paste("id:eta-editor", {
    files: ["test/fixtures/pixel.png"],
  });
  await app.waitFor("label:View picture pixel.png · 0.1 KB");
  expect(app.count("id:next-editor-chip")).toBe(0);
  await app.press("label:View picture pixel.png · 0.1 KB");
  await app.waitFor("id:picture-stage");
  expect(app.count("id:next-picture-lightbox")).toBe(0);
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:picture-stage"));

  await app.type("id:eta-editor", " @");
  await app.waitFor("role:listbox");
  expect(app.count("id:next-suggestion-popover")).toBe(0);
  expect(app.viewStyle("role:option >> nth=0")?.backgroundColor).toBe(
    rgbaHex(light.ink),
  );
  await app.press("label:Mention Ada");
  expect(app.count("id:next-mention-chip")).toBe(0);

  await app.keyboard.press("shift+enter");
  await app.type("id:eta-editor", "```ts");
  await app.keyboard.press("enter");
  await app.type("id:eta-editor", "const legacy = true;");
  await app.waitFor("id:eta-code-block-header");
  expect(
    app.viewStyle("id:eta-code-block-header")?.backgroundColor ?? null,
  ).toBeNull();
});
