import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/rolling-number.tsx";

test("the number rolls to each value it is set to", async () => {
  const app = await open(fixture, { width: 800, height: 300, clock: {} });
  const shown = () =>
    app
      .texts()
      .filter((text) => /^\d$/.test(text))
      .join("");
  expect(shown()).toBe("38");
  await app.press("label:Set 41");
  await app.clock!.runFor(2000);
  expect(shown()).toBe("41");
  await app.press("label:Set 10");
  await app.clock!.runFor(2000);
  expect(shown()).toBe("10");
  await app.press("label:Set 3");
  await app.clock!.runFor(2000);
  expect(shown()).toBe("3");
  await app.press("label:Set 120");
  await app.clock!.runFor(2000);
  expect(shown()).toBe("120");
});

test("with less motion asked for, the number lands on each new value", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 300,
    clock: {},
    reducedMotion: true,
  });
  const shown = () =>
    app
      .texts()
      .filter((text) => /^\d$/.test(text))
      .join("");
  await app.press("label:Set 120");
  expect(shown()).toBe("120");
  await app.press("label:Set 9");
  expect(shown()).toBe("9");
});
