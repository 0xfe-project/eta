import { expect, open, test } from "nsh/test";

test("TimeField renders clickable hour and minute selects and updates value", async () => {
  const app = await open("./fixtures/ui-time-field.tsx", {
    width: 600,
    height: 400,
  });
  expect(app.shows("text:09")).toBe(true);
  expect(app.shows("text:30")).toBe(true);
  expect(app.shows("text:at:09:30")).toBe(true);

  await app.press("label:Run time (Hour)");
  await app.press("text:10");
  expect(app.shows("text:at:10:30")).toBe(true);

  await app.press("label:Run time (Minute)");
  await app.press("text:45");
  expect(app.shows("text:at:10:45")).toBe(true);
});
