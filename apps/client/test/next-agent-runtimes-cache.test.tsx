import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-agent-runtimes-cache.tsx";

test("selecting an external runtime from default machineId='' does not trigger a duplicate probe or clear installed", async () => {
  const app = await open(fixture, {
    width: 960,
    height: 760,
    urlScheme: "eta://fixture/fast?mode=fast",
  });
  await app.waitFor("text:Default Machine Agent");

  // Open edit modal for agent whose machineId is null ("")
  await app.press("id:next-agent-edit-ag-default-machine");
  await app.waitFor("id:next-agent-modal");
  await app.waitFor("text:calls:1");

  // Switch runtime from eta to Codex: auto-fills machineId to preferredMachineId ("m-primary")
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Codex");
  await app.press("label:Codex");

  // Model select renders immediately from existing cached probe; no second probe fires
  await app.waitFor("id:next-agent-model-select");
  expect(app.shows("text:calls:1")).toBe(true);
});

test("cached runtimes are reused across modal reopen and Refresh triggers fresh:true", async () => {
  const app = await open(fixture, {
    width: 960,
    height: 760,
    urlScheme: "eta://fixture/fast?mode=fast",
  });
  await app.waitFor("id:next-agents-new-btn");

  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  await app.waitFor("text:calls:1");

  // Close and reopen modal within staleTime: 0 additional probes
  await app.press("label:Cancel");
  await app.waitUntil(() => app.count("id:next-agent-modal") === 0);
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  expect(app.shows("text:calls:1")).toBe(true);

  // Opening runtime select immediately shows probed availability ("Not installed" for claude)
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Claude Code");
  expect(app.texts()).toContain("Not installed");
  await app.press("label:Codex");

  // Manual Refresh fires fresh:true
  await app.press("id:next-agent-runtimes-refresh");
  await app.waitFor("text:calls:2");
  expect(app.texts().join("\n")).toContain('{"fresh":true}');
});

test("async probe completion while runtime dropdown is open does not reorder options under cursor", async () => {
  const app = await open(fixture, {
    width: 960,
    height: 760,
    urlScheme: "eta://fixture/deferred?mode=deferred",
  });
  await app.waitFor("id:next-agents-new-btn");

  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  await app.waitFor("text:calls:1");

  // During initial cold probe, Refresh reflects probing (busy/disabled)
  await app.waitUntil(
    () => app.accessibility("id:next-agent-runtimes-refresh")?.busy === true,
  );
  expect(app.accessibility("id:next-agent-runtimes-refresh")).toMatchObject({
    disabled: true,
    busy: true,
  });

  // Open runtime dropdown while probe is still pending
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Claude Code");
  const claudeBefore = app.layout("label:Claude Code")!;
  const codexBefore = app.layout("label:Codex")!;
  expect(claudeBefore.y).toBeLessThan(codexBefore.y);
  expect(app.texts()).toContain("Checking…");

  // Wait for async probe to resolve while dropdown stays open
  await app.waitUntil(() => app.texts().includes("Not installed"));

  // Order must stay frozen while open: Claude Code remains above Codex
  const claudeWhileOpen = app.layout("label:Claude Code")!;
  const codexWhileOpen = app.layout("label:Codex")!;
  expect(claudeWhileOpen.y).toBe(claudeBefore.y);
  expect(codexWhileOpen.y).toBe(codexBefore.y);

  // Close and reopen dropdown: newly probed order applies cleanly (Codex above Claude Code)
  await app.press("label:Codex");
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Claude Code");
  const claudeReopened = app.layout("label:Claude Code")!;
  const codexReopened = app.layout("label:Codex")!;
  expect(codexReopened.y).toBeLessThan(claudeReopened.y);
});
