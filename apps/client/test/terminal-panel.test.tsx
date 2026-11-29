import { expect, open, test } from "nsh/test";

// The Files tab's bottom half is a shell when the project is on this computer,
// and an empty state otherwise. There is no command to submit.

const openOptions = { width: 1440, height: 900, locale: "en-US" } as const;

const calls = (app: Awaited<ReturnType<typeof open>>) => app.texts().join("\n");

test("a local project shows a terminal and opens it, with no Run button", async () => {
  const app = await open("./fixtures/terminal-panel.tsx", openOptions);
  await app.press("label:Files");
  await app.waitFor("label:Terminal");
  await app.waitUntil(() => calls(app).includes("terminalOpen"));
  expect(calls(app)).toContain('terminalOpen {"projectId":"project"}');
  expect(app.shows("label:Run")).toBe(false);
  expect(app.shows("label:Run a command")).toBe(false);
  expect(calls(app)).not.toContain("run ");
});

test("a project on another machine has no terminal and no Run button", async () => {
  const app = await open("./fixtures/terminal-remote.tsx", openOptions);
  await app.press("label:Files");
  await app.waitFor("text:No terminal on this machine");
  expect(app.texts()).toContain(
    "A shell here only runs for a project on this computer.",
  );
  expect(app.shows("label:Terminal")).toBe(false);
  expect(app.shows("label:Run")).toBe(false);
  expect(calls(app)).not.toContain("terminalOpen");
});
