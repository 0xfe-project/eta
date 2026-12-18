import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-modal-exit.tsx";
const body = "text:plain body";

test("a second escape does not cut a next modal's exit short, and onClose runs once", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "macos",
    clock: {},
  });
  await app.press("label:Open modal");
  await app.waitFor(body);
  await app.clock!.runFor(400);
  app.clock!.pause();

  await app.keyboard.press("escape");
  await app.clock!.runFor(50);
  await app.keyboard.press("escape");
  await app.clock!.runFor(50);
  expect(app.shows(body)).toBe(true);

  await app.clock!.runFor(400);
  expect(app.shows(body)).toBe(false);
  expect(app.texts()).toContain("Closed:1");
});
