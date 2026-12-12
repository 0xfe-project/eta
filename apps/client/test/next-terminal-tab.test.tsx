import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-terminal-tab.tsx";
const openOptions = { width: 1280, height: 800, locale: "en-US" } as const;

const calls = (app: Awaited<ReturnType<typeof open>>) => app.texts().join("\n");
const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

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

test("NextTerminalTab matches NextRightSidebar nextElevation(c()).recessed in Light and Dark modes", async () => {
  const app = await open(fixture, openOptions);
  await app.press("id:next-rtab-terminal");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));

  const lightRecessed = rgbaHex(nextElevation(palette("light")).recessed);
  expect(app.viewStyle("id:next-right-sidebar")?.backgroundColor).toBe(
    lightRecessed,
  );
  expect(app.viewStyle("id:next-tab-terminal")?.backgroundColor).toBe(
    lightRecessed,
  );
  expect(app.viewStyle("id:next-terminal-shell")?.backgroundColor).toBe(
    lightRecessed,
  );

  // Offline placeholder also matches recessed surface
  await app.press("id:test-toggle-offline");
  await app.waitFor("id:next-terminal-placeholder");
  expect(app.viewStyle("id:next-terminal-placeholder")?.backgroundColor).toBe(
    lightRecessed,
  );
  await app.press("id:test-toggle-offline");
  await app.waitUntil(() => calls(app).includes("terminalAttach"));

  // Dark mode matches dark recessed surface
  const darkRecessed = rgbaHex(nextElevation(palette("dark")).recessed);
  await app.press("id:test-toggle-dark");
  await app.waitUntil(
    () =>
      app.viewStyle("id:next-right-sidebar")?.backgroundColor === darkRecessed,
  );
  expect(app.viewStyle("id:next-tab-terminal")?.backgroundColor).toBe(
    darkRecessed,
  );
  expect(app.viewStyle("id:next-terminal-shell")?.backgroundColor).toBe(
    darkRecessed,
  );
});
