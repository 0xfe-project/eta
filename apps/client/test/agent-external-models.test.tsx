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
  // The create wizard: name and model (step 1) → instructions (2) → plugins (3, Create).
  await app.press("id:next-agent-modal-next");
  await app.press("id:next-agent-modal-next");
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
