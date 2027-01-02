import { expect, open, test } from "nsh/test";

// A task's properties in a narrow column: a value and the button beside it stay inside the
// window, and the value keeps a readable width instead of breaking at every letter.

const fixture = "./fixtures/task-properties-narrow.tsx";
const run = "text:Ada the reviewer's run failed";
const dependent =
  "text:#2 Smoke-test the capture script presets on every platform";

for (const [name, width] of [
  ["desktop rail", 300],
  ["tablet page", 404],
] as const) {
  test(`${name}: the run's text and Start over fit a narrow column`, async () => {
    const app = await open(fixture, { width, height: 900, locale: "en-US" });
    await app.waitFor("label:Start over");
    await app.wait(50);
    const text = app.layout(run)!;
    const button = app.layout("label:Start over")!;
    expect(text.width).toBeGreaterThan(60);
    expect(text.x + text.width <= width).toBe(true);
    expect(button.x + button.width <= width).toBe(true);
  });

  test(`${name}: a long dependent title wraps inside the column`, async () => {
    const app = await open(fixture, { width, height: 900, locale: "en-US" });
    await app.waitFor(dependent);
    await app.wait(50);
    const title = app.layout(dependent)!;
    expect(title.x + title.width <= width).toBe(true);
  });
}
