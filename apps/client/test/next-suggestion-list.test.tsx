import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-suggestion-list.tsx";
const longTitle =
  "Fix NextSuggestionList crushing task #number to 0px and clipping long titles across narrow composer popovers · in_progress";

test("NextSuggestionList keeps #number visible and truncates long task titles inside the popover", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 600,
    locale: "en-US",
  });

  await app.waitFor("id:next-suggestion-popover");
  const popover = app.layout("id:next-suggestion-popover")!;
  const numberLabel = app.layout("text:#1170")!;
  const titleLabel = app.layout(`text:${longTitle}`)!;

  expect(popover).not.toBeNull();
  expect(numberLabel).not.toBeNull();
  expect(titleLabel).not.toBeNull();

  // #1170 must keep its natural width instead of collapsing to 0px.
  expect(numberLabel.width).toBeGreaterThan(20);
  // Long task title must truncate inside the popover bounds.
  expect(titleLabel.x).toBeGreaterThanOrEqual(
    numberLabel.x + numberLabel.width,
  );
  expect(titleLabel.x + titleLabel.width).toBeLessThanOrEqual(
    popover.x + popover.width + 0.5,
  );
  // Skill and member descriptions must also stay inside the popover bounds.
  const skillLabel = app.layout("text:/deploy-check")!;
  const skillDesc = app.layout(
    "text:Verify production release readiness with a very long summary that must truncate cleanly",
  )!;
  expect(skillLabel.width).toBeGreaterThan(40);
  expect(skillDesc.x + skillDesc.width).toBeLessThanOrEqual(
    popover.x + popover.width + 0.5,
  );

  const memberDesc = app.layout(
    "text:busy working on a very long background migration task right now",
  )!;
  expect(memberDesc.x + memberDesc.width).toBeLessThanOrEqual(
    popover.x + popover.width + 0.5,
  );
});

test("LegacySuggestionList keeps #number visible with long task titles", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 600,
    locale: "en-US",
  });

  await app.waitFor("id:next-suggestion-popover");
  await app.press("id:switch-legacy");
  await app.waitUntil(() => !app.shows("id:next-suggestion-popover"));
  await app.waitFor("role:listbox");

  const popover = app.layout("role:listbox")!;
  const numberLabel = app.layout("text:#1170")!;
  const titleLabel = app.layout(`text:${longTitle}`)!;

  expect(numberLabel.width).toBeGreaterThan(20);
  expect(titleLabel.x).toBeGreaterThanOrEqual(
    numberLabel.x + numberLabel.width,
  );
  expect(titleLabel.x + titleLabel.width).toBeLessThanOrEqual(
    popover.x + popover.width + 0.5,
  );
});
