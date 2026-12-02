import { expect, open, test } from "nsh/test";

const input = "id:eta-editor";
const waiting =
  "The Host is waiting for running work to finish before it updates. Sending is paused until then; your draft stays here.";
const fixture = (local: boolean) =>
  open("./fixtures/composer-upgrade-waiting.tsx", {
    platform: "macos",
    width: 900,
    height: 700,
    locale: "en-US",
    storage: { local: local ? "true" : "false" },
  });
type App = Awaited<ReturnType<typeof fixture>>;
/** The words on screen, the editor's included. */
const screen = (app: App) => app.texts().join("\n");

test("a local Host waiting for its update holds the send back and keeps the draft", async () => {
  const app = await fixture(true);
  await app.type(input, "hello");
  await app.press("label:Waiting");

  expect(app.shows(`text:${waiting}`)).toBe(true);
  expect(app.enabled("label:Send")).toBe(false);

  // The keyboard does not send either, and the draft is still there.
  await app.keyboard.press("enter");
  expect(screen(app)).not.toContain("sent ");
  expect(screen(app)).toContain("hello");

  // Once the Host stops waiting, the same draft goes out.
  await app.press("label:Updated");
  await app.waitUntil(() => app.enabled("label:Send"));
  expect(app.shows(`text:${waiting}`)).toBe(false);
  await app.keyboard.press("enter");
  await app.waitFor('text:sent "hello"');
});

test("a local Host still downloading does not hold the send back", async () => {
  const app = await fixture(true);
  await app.press("label:Downloading");
  await app.type(input, "hello");
  expect(app.shows(`text:${waiting}`)).toBe(false);
  expect(app.enabled("label:Send")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor('text:sent "hello"');
});

test("a remote Host waiting for its own update does not hold the send back", async () => {
  const app = await fixture(false);
  await app.press("label:Waiting");
  await app.type(input, "hello");
  expect(app.shows(`text:${waiting}`)).toBe(false);
  expect(app.enabled("label:Send")).toBe(true);
  await app.keyboard.press("enter");
  await app.waitFor('text:sent "hello"');
});
