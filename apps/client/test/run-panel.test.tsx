import { expect, open, test } from "nsh/test";

// The Files tab's command line: run and stop go to the wire, the output stays
// glued to the bottom unless the reader has scrolled up, and a command can be
// run again from this project's history.

const fixture = "./fixtures/run-panel.tsx";

async function filesTab(width = 1440, height = 900) {
  const app = await open(fixture, { width, height, locale: "en-US" });
  await app.press("label:Files");
  return app;
}

const calls = (app: Awaited<ReturnType<typeof open>>) => app.texts().join("\n");

test("runs a command with the button or ⌘Enter, and offers it again", async () => {
  const app = await filesTab();
  expect(app.texts()).toContain("This Mac");
  expect(app.texts()).toContain("~/Developer/eta");
  expect(app.texts()).toContain(
    "Run a command in this project. Its output stays here.",
  );

  await app.type("label:Run a command", "printf ok");
  await app.keyboard.press("mod+enter");
  await app.waitUntil(() => app.shows("text:OUTPUT-OK"));
  expect(calls(app)).toContain(
    'run {"projectId":"project","command":"printf ok"}',
  );
  expect(app.value("label:Run a command")).toBe("");

  await app.type("label:Run a command", "printf ok");
  await app.press("label:Run");
  await app.waitUntil(
    () => calls(app).split('command":"printf ok"').length >= 3,
  );
  await app.press("label:Run printf ok again");
  expect(app.value("label:Run a command")).toBe("printf ok");
});

test("stop asks the host to stop the run", async () => {
  const app = await filesTab();
  await app.type("label:Run a command", "stream");
  await app.press("label:Run");
  await app.waitUntil(() => app.shows("label:Stop command"));
  await app.press("label:Stop command");
  await app.waitUntil(() => app.shows("text:Stopped"));
  expect(calls(app)).toContain('runStop {"runId":"run-stream"}');
});

test("marks output the host truncated", async () => {
  const app = await filesTab();
  await app.type("label:Run a command", "truncate");
  await app.press("label:Run");
  await app.waitUntil(() => app.shows("text:Output truncated"));
  expect(app.texts()).toContain("xxxx");
  expect(app.texts()).toContain("Exited 0");
});

test("output stays at the bottom, and yields once the reader scrolls up", async () => {
  const app = await filesTab(1440, 700);
  await app.type("label:Run a command", "stream");
  await app.press("label:Run");
  await app.waitUntil(() => app.shows("text:line 79"));
  const frame = app.layout("id:run-output");
  const last = app.layout("text:line 79");
  expect(frame).toBeTruthy();
  expect(last).toBeTruthy();
  expect(last!.y).toBeGreaterThanOrEqual(frame!.y);
  expect(last!.y).toBeLessThan(frame!.y + frame!.height);

  await app.scroll("id:run-output", -400);
  const held = app.layout("text:line 0")!.y;
  await app.press("label:Append output");
  await app.waitUntil(() => app.shows("text:line 89"));
  expect(app.layout("text:line 0")!.y).toBe(held);
});
