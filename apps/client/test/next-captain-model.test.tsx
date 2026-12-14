import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-captain-model.tsx";

const tabs = ["members", "tasks", "artifacts", "files", "terminal"] as const;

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
