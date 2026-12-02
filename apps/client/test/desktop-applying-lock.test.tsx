import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/desktop-applying-lock.tsx";

test("local Host starts are blocked during app restart and recover after failure", async () => {
  const app = await open(fixture, { locale: "en-US" });
  await app.waitFor("text:blocked:false allowed:true calls:0");
  await app.press("label:Download");
  expect(app.shows("text:blocked:false allowed:true calls:0")).toBe(true);
  await app.press("label:Restart");
  await app.waitFor("text:blocked:true allowed:false calls:0");
  await app.press("label:Request");
  expect(app.shows("text:blocked:true allowed:false calls:0")).toBe(true);
  await app.press("label:Fail");
  await app.waitFor("text:blocked:false allowed:true calls:0");
  await app.press("label:Request");
  await app.waitUntil(() =>
    app.texts().some((text) => text.endsWith("calls:1")),
  );
});

test("a remote Host can start while the app restarts", async () => {
  const app = await open(fixture, {
    locale: "en-US",
    storage: { local: "no" },
  });
  await app.press("label:Restart");
  await app.waitFor("text:blocked:false allowed:true calls:0");
  await app.press("label:Request");
  await app.waitUntil(() =>
    app.texts().some((text) => text.endsWith("calls:1")),
  );
});
