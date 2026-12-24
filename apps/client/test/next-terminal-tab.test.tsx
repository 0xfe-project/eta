import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-terminal-tab.tsx";
const openOptions = { width: 1280, height: 800, locale: "en-US" } as const;

const calls = (app: Awaited<ReturnType<typeof open>>) => app.texts().join("\n");

test("NextTerminalTab skips exited terminals, auto-focuses, sends terminalInput with data param, and handles exit + Restart", async () => {
  const app = await open(fixture, openOptions);

  // Switch to Terminal tab: term-exited has open: false, so a fresh shell is opened
  await app.press("id:next-rtab-terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  expect(calls(app)).toContain('terminalOpen {"projectId":"proj-next-term"');
  expect(calls(app)).toContain('terminalAttach {"terminalId":"term-fresh-1"}');
  expect(calls(app)).not.toContain('"terminalId":"term-exited"');

  // Auto-focus: typing immediately without clicking Terminal sends { terminalId, data } (NOT text)
  await app.keyboard.press("a");
  await app.waitUntil(() => calls(app).includes("terminalInput"));
  expect(calls(app)).toContain(
    'terminalInput {"terminalId":"term-fresh-1","data":"a"}',
  );
  expect(calls(app)).not.toContain('"text":');

  // Reattach event triggers terminalAttach again
  const attachCountBefore = calls(app).split("terminalAttach").length - 1;
  await app.press("id:test-emit-reattach");
  await app.waitUntil(
    () =>
      calls(app).split("terminalAttach").length - 1 === attachCountBefore + 1,
  );

  // Exit event shows Restart bar and Restart opens a fresh terminal
  await app.press("id:test-emit-exit");
  await app.waitFor("id:next-terminal-ended");
  expect(calls(app)).toContain("The shell exited (0)");

  await app.press("id:next-terminal-restart");
  await app.waitUntil(() =>
    calls(app).includes('terminalAttach {"terminalId":"term-fresh-2"}'),
  );
  expect(app.count("id:next-terminal-ended")).toBe(0);
});

test("NextTerminalTab picks an open terminal from terminalList instead of opening a new one", async () => {
  const app = await open(fixture, openOptions);
  await app.press("id:test-mode-open");
  await app.press("id:next-rtab-terminal");
  await app.waitUntil(() =>
    calls(app).includes('terminalAttach {"terminalId":"term-open"}'),
  );
  expect(calls(app)).not.toContain("terminalOpen");
});

test("NextTerminalTab re-subscribes terminal events when host.subscriptionWire changes", async () => {
  const app = await open(fixture, openOptions);
  await app.press("id:next-rtab-terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));
  expect(app.shows("text:wire=1 unsub=0")).toBe(true);

  await app.press("id:test-rotate-wire");
  await app.waitFor("text:wire=2 unsub=1");

  // Old wire listener was cleaned up and no longer triggers exit.
  await app.press("id:test-emit-old-wire-exit");
  expect(app.count("id:next-terminal-ended")).toBe(0);

  // New wire receives reattach and exit events.
  const attachCountBefore = calls(app).split("terminalAttach").length - 1;
  await app.press("id:test-emit-reattach");
  await app.waitUntil(
    () =>
      calls(app).split("terminalAttach").length - 1 === attachCountBefore + 1,
  );

  await app.press("id:test-emit-exit");
  await app.waitFor("id:next-terminal-ended");
  expect(calls(app)).toContain("The shell exited (0)");
});
