import { expect, open, test } from "nsh/test";
import { motion } from "../src/shared/motion";

const fixture = "./fixtures/legacy-search-palette.tsx";
const input = "id:search-palette-input";

test("the legacy desktop search palette closes at once on Escape", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:open-search");
  await app.press("id:open-search");
  await app.waitFor(input);
  app.clock!.pause();

  await app.keyboard.press("escape");
  expect(app.shows(input)).toBe(false);
});

test("the legacy phone search palette still slides out before it is removed", async () => {
  const app = await open(fixture, {
    width: 390,
    height: 844,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:open-search");
  await app.press("id:open-search");
  await app.waitFor(input);
  app.clock!.pause();

  await app.keyboard.press("escape");
  expect(app.shows(input)).toBe(true);
  await app.clock!.runFor(motion.dialogOut.phone / 2);
  expect(app.shows(input)).toBe(true);
  await app.clock!.runFor(motion.dialogOut.phone);
  expect(app.shows(input)).toBe(false);
});

test("a legacy dialog closed half open leaves sooner than a full exit", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:open-plain");
  app.clock!.pause();
  await app.press("id:open-plain");
  await app.waitFor("text:plain body");

  await app.clock!.runFor(34);
  await app.keyboard.press("escape");
  await app.clock!.runFor(130);
  expect(app.shows("text:plain body")).toBe(false);
});

test("a second escape does not cut a legacy dialog's exit short", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
    clock: {},
  });
  await app.waitFor("id:open-plain");
  app.clock!.pause();
  await app.press("id:open-plain");
  await app.waitFor("text:plain body");
  await app.clock!.runFor(400);

  await app.keyboard.press("escape");
  await app.clock!.runFor(50);
  await app.press("label:关闭").catch(() => undefined);
  await app.keyboard.press("escape");
  await app.clock!.runFor(50);
  expect(app.shows("text:plain body")).toBe(true);
});
