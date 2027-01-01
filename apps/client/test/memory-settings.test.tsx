import { expect, open, test } from "nsh/test";

const OPEN = { width: 900, height: 800 };

test("the agent budget rejects invalid input and saves on submit", async () => {
  const app = await open("./fixtures/memory-settings.tsx", OPEN);
  const field = "label:Agent memory budget (characters)";
  const error = "Enter a whole number between 3000 and 12000.";
  await app.waitFor(field);
  for (const value of ["2999", "6000.5", "12001"]) {
    await app.clear(field);
    await app.type(field, value);
    await app.submit(field);
    await app.waitUntil(() => app.shows(error));
  }
  await app.clear(field);
  await app.type(field, "6000");
  await app.submit(field);
  await app.waitUntil(() => !app.shows(error));
  expect(app.value(field)).toBe("6000");
});

test("auto-consolidate is enabled by default and can be toggled", async () => {
  const app = await open("./fixtures/memory-settings.tsx", OPEN);
  const toggle = "label:Auto-consolidate overflowing memory";
  expect(app.accessibility(toggle)?.checked).toBe("true");
  await app.press(toggle);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "false");
  await app.press(toggle);
  await app.waitUntil(() => app.accessibility(toggle)?.checked === "true");
});

test("lists core notes, pinned rules, topics, and supports consolidate + archive + restore", async () => {
  const app = await open("./fixtures/memory-settings.tsx", OPEN);
  await app.waitUntil(() => app.shows("Always run checks before release"));
  const needs =
    "Hot: 12400 / 8000 chars · 1 topics · 1 in trash · Needs consolidation";
  expect(app.shows(needs)).toBe(true);

  await app.press("label:Consolidate now");
  await app.waitUntil(() => !app.shows(needs));

  await app.press("label:Pinned");
  await app.waitUntil(() => app.shows("- Never force-push main"));

  await app.press("label:Topics");
  await app.waitUntil(() => app.shows("IM Channels (im-channels) · 5"));
  // Inline accordion expansion keeps parent topic list mounted (no scroll jump).
  await app.press("text:IM Channels (im-channels) · 5");
  await app.waitUntil(() =>
    app.shows("Hide raw sender ids in channel headers"),
  );
  expect(app.shows("IM Channels (im-channels) · 5")).toBe(true);

  await app.press("label:Trash");
  await app.waitUntil(() => app.shows("Obsolete fork pin"));
  await app.press("label:Restore");
  await app.waitUntil(() => app.shows("Trash is empty."));
});

test("notes that could not be read are not shown as none", async () => {
  const app = await open("./fixtures/memory-settings.tsx", {
    ...OPEN,
    storage: { inspect: "refused" },
  });
  await app.waitFor("text:Could not read these notes.");
  expect(app.shows("text:No core notes yet.")).toBe(false);
});

for (const width of [360, 390]) {
  test(`the target, its usage and Consolidate now stay on a phone at ${width}`, async () => {
    const app = await open("./fixtures/memory-settings.tsx", {
      width,
      height: 800,
    });
    await app.waitUntil(() => app.shows("Always run checks before release"));
    const target = app.layout("text:Target")!;
    expect(target.width).toBeGreaterThan(40);
    const button = app.layout("label:Consolidate now")!;
    expect(button.x).toBeGreaterThanOrEqual(0);
    expect(button.x + button.width).toBeLessThanOrEqual(width);
  });
}
