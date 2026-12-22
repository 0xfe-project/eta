import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/agent-external-models.tsx";

// ── Legacy UI (AgentEditor) ──────────────────────────────────────────────────

test("Legacy Create: pending agents.runtimes shows loading state instead of text input", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/create/pending",
  });
  await app.press("label:Runtime");
  await app.press("label:Claude Code");
  await app.waitFor("text:Loading models…");
  expect(app.texts()).toContain("Loading models…");
  // Loading state renders disabled ActionMenu, not a plain text input.
  expect(app.texts()).not.toContain("Runtime default");
});

test("Legacy Create: resolved external runtime shows model dropdown and saves runtime:modelId", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/create/models",
  });
  await app.type("label:Name", "Claude Creator");
  await app.press("label:Runtime");
  await app.press("label:Claude Code");
  await app.waitFor("label:Model");
  await app.press("label:Model");
  await app.waitFor("label:Opus");
  await app.press("label:Opus");
  await app.press("label:Next");
  await app.press("label:Next");
  await app.waitFor("label:Create");
  await app.press("label:Create");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('create:{"name":"Claude Creator"');
  expect(calls).toContain('"runtime":"claude"');
  expect(calls).toContain('"model":"claude:opus"');
});

test("Legacy Edit: resolved external runtime shows model dropdown and saves updated model", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/edit/models",
  });
  await app.waitFor("label:Model");
  await app.press("label:Model");
  await app.waitFor("label:Opus");
  await app.press("label:Opus");
  await app.press("label:Save");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('update:{"agentId":"ag-ext"');
  expect(calls).toContain('"model":"claude:opus"');
});

test("Legacy Edit: probe failure shows error + Retry that re-fetches models cleanly", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/edit/error",
  });
  await app.waitFor("text:probe failed");
  await app.press("label:Retry >> nth=1");
  await app.waitFor("label:Model");
  await app.press("label:Model");
  await app.waitFor("label:Opus");
  expect(app.texts()).toContain("Opus");
});

test("Legacy Edit: empty models list falls back to manual text input", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/edit/empty",
  });
  await app.waitFor("label:Model");
  await app.type("label:Model", "custom-oc");
  await app.press("label:Save");
  await app.waitFor("text:SAVED");
  expect(app.texts().join("\n")).toContain('"model":"opencode:custom-oc"');
});

// ── Next UI (AgentsSection) ──────────────────────────────────────────────────

test("Next Create: pending agents.runtimes shows loading state instead of text input", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/create/pending",
  });
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-runtime-select");
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Claude Code");
  await app.press("label:Claude Code");
  await app.waitFor("id:next-agent-model-loading");
  expect(app.texts()).toContain("Loading models…");
});

test("Next Create: resolved external runtime shows model dropdown and saves runtime:modelId", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/create/models",
  });
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-name-input");
  await app.type("id:next-agent-name-input", "Next Claude");
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:Claude Code");
  await app.press("label:Claude Code");
  await app.waitFor("id:next-agent-model-select");
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:Opus");
  await app.press("label:Opus");
  await app.press("id:next-agent-modal-save");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('create:{"name":"Next Claude"');
  expect(calls).toContain('"runtime":"claude"');
  expect(calls).toContain('"model":"claude:opus"');
});

test("Next Edit: resolved external runtime shows model dropdown and saves updated model", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/edit/models",
  });
  await app.press("id:next-agent-edit-ag-ext");
  await app.waitFor("id:next-agent-model-select");
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:Opus");
  await app.press("label:Opus");
  await app.press("id:next-agent-modal-save");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('update:{"agentId":"ag-ext"');
  expect(calls).toContain('"model":"claude:opus"');
});

test("Next Edit: probe failure shows error + Retry that re-fetches models cleanly", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/edit/error",
  });
  await app.press("id:next-agent-edit-ag-ext");
  await app.waitFor("id:next-agent-model-retry");
  await app.press("id:next-agent-model-retry");
  await app.waitFor("id:next-agent-model-select");
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:Opus");
  expect(app.texts()).toContain("Opus");
});

test("Next Edit: empty models list falls back to manual text input", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/edit/empty",
  });
  await app.press("id:next-agent-edit-ag-oc");
  await app.waitFor("id:next-agent-model-input");
  await app.type("id:next-agent-model-input", "custom-oc");
  await app.press("id:next-agent-modal-save");
  await app.waitFor("text:SAVED");
  expect(app.texts().join("\n")).toContain('"model":"opencode:custom-oc"');
});

test("Next Create: ACP per-model thinking selector hides when unsupported and updates on model switch", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
    urlScheme: "eta://fixture/next/create/models",
  });
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-name-input");
  await app.type("id:next-agent-name-input", "TRAE Worker");
  await app.press("id:next-agent-runtime-select");
  await app.waitFor("label:TRAE CLI");
  await app.press("label:TRAE CLI");
  await app.waitFor("id:next-agent-model-select");

  // Default model (Plain Default) has no thought_level: thinking selector stays hidden.
  expect(app.count("id:next-agent-thinking-select")).toBe(0);

  // Switching to DeepSeek Flash exposes its declared levels (low/medium/high/max).
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:DeepSeek Flash");
  await app.press("label:DeepSeek Flash");
  await app.waitFor("id:next-agent-thinking-select");
  await app.press("id:next-agent-thinking-select");
  await app.waitFor("label:max");
  expect(app.count("label:low")).toBeGreaterThan(0);
  expect(app.count("label:medium")).toBeGreaterThan(0);
  expect(app.count("label:high")).toBeGreaterThan(0);
  expect(app.count("label:max")).toBeGreaterThan(0);
  await app.press("label:max");

  // Switching to Kimi Pro clears unsupported `max` and updates options to low/high.
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:Kimi Pro");
  await app.press("label:Kimi Pro");
  await app.press("id:next-agent-thinking-select");
  await app.waitFor("label:high");
  expect(app.count("label:max")).toBe(0);
  await app.press("label:high");

  // Switching back to Plain Default clears `high` and hides the thinking selector again.
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:Plain Default");
  await app.press("label:Plain Default");
  expect(app.count("id:next-agent-thinking-select")).toBe(0);

  // Pick DeepSeek Flash + medium and save.
  await app.press("id:next-agent-model-select");
  await app.waitFor("label:DeepSeek Flash");
  await app.press("label:DeepSeek Flash");
  await app.waitFor("id:next-agent-thinking-select");
  await app.press("id:next-agent-thinking-select");
  await app.waitFor("label:medium");
  await app.press("label:medium");
  await app.press("id:next-agent-modal-save");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('"runtime":"acp.traecli"');
  expect(calls).toContain('"model":"acp.traecli:deepseek-flash"');
  expect(calls).toContain('"thinkingLevel":"medium"');
});

test("Legacy Create: ACP per-model thinking selector hides when unsupported and updates on model switch", async () => {
  const app = await open(fixture, {
    width: 1024,
    height: 768,
    locale: "en-US",
    urlScheme: "eta://fixture/legacy/create/models",
  });
  await app.type("label:Name", "Legacy TRAE");
  await app.press("label:Runtime");
  await app.waitFor("label:TRAE CLI");
  await app.press("label:TRAE CLI");
  await app.waitFor("label:Model");

  // Default model (Plain Default) has no thought_level: Thinking level row is hidden.
  expect(app.count("label:Thinking level")).toBe(0);

  // Switching to DeepSeek Flash reveals Thinking level with its exact efforts.
  await app.press("label:Model");
  await app.waitFor("label:DeepSeek Flash");
  await app.press("label:DeepSeek Flash");
  await app.waitFor("label:Thinking level");
  await app.press("label:Thinking level");
  await app.waitFor("label:max");
  await app.press("label:medium");
  await app.press("label:Next");
  await app.press("label:Next");
  await app.waitFor("label:Create");
  await app.press("label:Create");
  await app.waitFor("text:SAVED");
  const calls = app.texts().join("\n");
  expect(calls).toContain('"runtime":"acp.traecli"');
  expect(calls).toContain('"model":"acp.traecli:deepseek-flash"');
  expect(calls).toContain('"thinkingLevel":"medium"');
});
