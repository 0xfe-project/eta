import { expect, open, test } from "nsh/test";

// The Terminal tab is a shell in the project's directory, on the project's machine: this
// computer's or a daemon's. It starts when the tab is opened. There is no command to submit.

const openOptions = { width: 1440, height: 900, locale: "en-US" } as const;

const calls = (app: Awaited<ReturnType<typeof open>>) => app.texts().join("\n");

test("a local project opens a shell from its tab, with no Run button", async () => {
  const app = await open("./fixtures/terminal-panel.tsx", openOptions);
  await app.press("label:Files");
  await app.waitUntil(() => calls(app).includes("directory "));
  // Browsing the files starts nothing.
  expect(calls(app)).not.toMatch(/terminal(List|Open)/);

  await app.press("label:Terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  expect(calls(app)).toContain('terminalList {"projectId":"project"}');
  expect(calls(app)).toContain('terminalOpen {"projectId":"project"');
  expect(calls(app)).toContain('terminalAttach {"terminalId":"term-1"}');
  expect(app.shows("label:Run")).toBe(false);
  expect(app.shows("label:Run a command")).toBe(false);
});

test("a project on a daemon opens its shell there", async () => {
  const app = await open("./fixtures/terminal-remote.tsx", openOptions);
  await app.press("label:Terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  expect(calls(app)).toContain('terminalOpen {"projectId":"project"');
});

test("a terminal the project already has is attached to, not opened again", async () => {
  const app = await open("./fixtures/terminal-running.tsx", openOptions);
  await app.press("label:Terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  expect(calls(app)).toContain('terminalAttach {"terminalId":"term-0"}');
  expect(calls(app)).not.toContain("terminalOpen");

  // Away and back: the same terminal, drawn again, still not another.
  await app.press("label:Files");
  await app.press("label:Terminal");
  await app.waitUntil(
    () => calls(app).split("terminalAttach").length - 1 === 2,
  );
  expect(calls(app)).not.toContain("terminalOpen");
  expect(calls(app)).not.toContain("terminalClose");
});

test("a daemon that is offline says so and opens nothing", async () => {
  const app = await open("./fixtures/terminal-offline.tsx", openOptions);
  await app.press("label:Terminal");
  await app.waitFor("text:gpu-box is offline");
  expect(calls(app)).not.toMatch(/terminal(List|Open)/);
});

test("a project on an SSH machine has no terminal", async () => {
  const app = await open("./fixtures/terminal-ssh.tsx", openOptions);
  await app.press("label:Terminal");
  await app.waitFor("text:No terminal on this machine");
  expect(calls(app)).not.toMatch(/terminal(List|Open)/);
});

test("drawing kept output again does not answer its old questions to the shell", async () => {
  const app = await open("./fixtures/terminal-replay-query.tsx", openOptions);
  await app.press("label:Terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  // Whatever the emulator would answer has had time to go out.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(calls(app)).not.toContain("terminalInput");
});
