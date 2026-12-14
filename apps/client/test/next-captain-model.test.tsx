import { expect, open, test } from "nsh/test";
import { selectTriggerStyles } from "../src/components/model-select";
import { palette } from "../src/shared/theme";
import { control } from "../src/shared/tokens";

const fixture = "./fixtures/next-captain-model.tsx";

const tabs = ["members", "tasks", "artifacts", "files", "terminal"] as const;
const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

test("Captain's colorful sidebar shows the model controls and saves model with thinkingLevel", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/captain",
  });

  await app.waitFor("id:next-right-sidebar");
  await app.waitFor("text:CAPTAIN MODEL");
  expect(app.shows("text:Claude Sonnet")).toBe(true);
  expect(app.shows("text:THINKING LEVEL")).toBe(true);
  for (const tab of tabs) expect(app.shows(`id:next-rtab-${tab}`)).toBe(true);

  await app.press("id:captain-model-controls >> label:Model");
  await app.waitFor("label:Tiny");
  await app.press("label:Tiny");
  await app.waitFor(
    "text:The new model does not take high; set back to the model's default.",
  );

  await app.press("label:Save model");
  await app.waitFor("text:captain setModel model=llm:tiny thinkingLevel=null");
});

test("a group chat's colorful sidebar keeps the five tabs and has no Captain model entry", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: "eta://fixture/group",
  });

  await app.waitFor("id:next-right-sidebar");
  expect(app.shows("text:CAPTAIN MODEL")).toBe(false);
  expect(app.shows("id:captain-model-controls")).toBe(false);
  for (const tab of tabs) expect(app.shows(`id:next-rtab-${tab}`)).toBe(true);
});

for (const panel of ["legacy", "captain"] as const)
  for (const scheme of ["light", "dark"] as const)
    test(`Captain model and thinking-level selects match background, border, height, and hover in ${panel} (${scheme})`, async () => {
      const pal = palette(scheme);
      const app = await open(fixture, {
        platform: "macos",
        width: 1280,
        height: 800,
        locale: "en-US",
        colorScheme: scheme,
        urlScheme: `eta://fixture/${panel}`,
      });

      await app.waitFor("id:captain-model-controls");
      const modelTrigger = "id:captain-model-controls >> label:Model";
      const thinkingTrigger =
        "id:captain-model-controls >> label:Thinking level";

      expect(app.shows(modelTrigger)).toBe(true);
      expect(app.shows(thinkingTrigger)).toBe(true);

      const modelStyle = app.viewStyle(modelTrigger);
      const thinkingStyle = app.viewStyle(thinkingTrigger);

      expect(modelStyle?.backgroundColor).toBe(rgbaHex(pal.canvas));
      expect(thinkingStyle?.backgroundColor).toBe(rgbaHex(pal.canvas));
      expect(thinkingStyle?.backgroundColor).toBe(modelStyle?.backgroundColor);
      expect(thinkingStyle?.backgroundColor).not.toBe(rgbaHex(pal.surface));

      const triggerChrome = selectTriggerStyles(pal);
      expect(triggerChrome.style.height).toBe(control.md);
      expect(triggerChrome.style.backgroundColor).toBe(pal.canvas);
      expect(triggerChrome.style.backgroundColor).not.toBe(pal.surface);
      expect(triggerChrome.style.borderColor).toBe(pal.border);
      expect(triggerChrome.style.borderColor).not.toBe(pal.strong);
      expect(triggerChrome.hoverStyle.backgroundColor).toBe(pal.selected);
      expect(triggerChrome.hoverStyle.borderColor).toBe(pal.strong);

      expect(app.layout(modelTrigger)?.height).toBe(control.md);
      expect(app.layout(thinkingTrigger)?.height).toBe(control.md);

      await app.hover(modelTrigger);
      expect(app.viewStyle(modelTrigger)?.backgroundColor).toBe(
        rgbaHex(pal.selected),
      );

      await app.hover(thinkingTrigger);
      expect(app.viewStyle(thinkingTrigger)?.backgroundColor).toBe(
        rgbaHex(pal.selected),
      );
    });
