import type { ViewLayout } from "nsh/test";
import { expect, open, test } from "nsh/test";

/**
 * Layout stability of the Next UI (Colorful) agent create/edit modal: paired fields share one
 * control line, and the modal never changes size or position while the runtime, the model list
 * or the runtimes probe changes state.
 */

const fixture = "./fixtures/next-agent-modal-layout.tsx";
/** Matches `PROBE_DELAY_MS` in the fixture, plus a frame or two. */
const PROBE_WAIT_MS = 2100;
const tolerance = 0.5;
/** What the fixture's failing probe reads as once `problemText` words it. */
const probeErrorText = "Can't reach the host. Try again once it's connected.";
const themes = ["light", "dark"] as const;
type Theme = (typeof themes)[number];
type App = Awaited<ReturnType<typeof open>>;

const modelControls = [
  "id:next-agent-model-select",
  "id:next-agent-model-input",
  "id:next-agent-model-loading",
];

/** Every control of the Basic tab that is laid out in a stable place, plus the footer. */
const tracked = {
  name: "id:next-agent-name-input",
  machine: "id:next-agent-machine-select",
  runtime: "id:next-agent-runtime-select",
  refresh: "id:next-agent-runtimes-refresh",
  thinking: "id:next-agent-thinking-select",
  persona: "id:next-agent-persona-input",
  avatar: "id:next-agent-avatar-roll",
  save: "id:next-agent-modal-save",
} as const;

type Snapshot = Record<string, ViewLayout>;

async function openModal(
  scenario: string,
  theme: Theme,
  options: { edit?: string; models?: boolean } = {},
): Promise<App> {
  const query = `theme=${theme}${options.models === false ? "&models=0" : ""}`;
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    platform: "web",
    colorScheme: theme,
    reducedMotion: true,
    clock: {},
    urlScheme: `eta://fixture/${scenario}?${query}`,
  });
  if (options.edit) {
    await app.press(`id:next-agent-edit-${options.edit}`);
  } else {
    await app.press("id:next-agents-new-btn");
  }
  await app.waitFor("id:next-agent-runtime-select");
  return app;
}

function shown(app: App, selector: string): ViewLayout | undefined {
  const frame = app.layout(selector);
  return frame && !frame.hidden ? frame : undefined;
}

function modelFrame(app: App): ViewLayout {
  for (const selector of modelControls) {
    const frame = shown(app, selector);
    if (frame) return frame;
  }
  throw new Error("no Default Model control on screen");
}

function snapshot(app: App): Snapshot {
  const out: Snapshot = {
    modal: shown(app, "id:next-agent-modal")!,
    model: modelFrame(app),
  };
  for (const [key, selector] of Object.entries(tracked)) {
    const frame = shown(app, selector);
    if (frame) out[key] = frame;
  }
  return out;
}

/** What a test found out of place, reported together once the test ends. */
type Problems = string[];

function sameLine(
  problems: Problems,
  step: string,
  a: ViewLayout,
  b: ViewLayout,
  what: string,
) {
  if (Math.abs(a.y - b.y) >= tolerance) {
    problems.push(`${step}: ${what} top ${a.y} vs ${b.y}`);
  }
  if (Math.abs(a.height - b.height) >= tolerance) {
    problems.push(`${step}: ${what} height ${a.height} vs ${b.height}`);
  }
}

/** Runtime ↔ Default Model, Thinking ↔ Persona and Name ↔ Machine share one control line. */
function aligned(problems: Problems, step: string, s: Snapshot) {
  sameLine(problems, step, s.runtime!, s.model!, "runtime/model");
  sameLine(problems, step, s.name!, s.machine!, "name/machine");
  if (s.persona) {
    sameLine(problems, step, s.thinking!, s.persona, "thinking/persona");
  }
}

/** Nothing moved or resized between two states: the modal box and every control in it. */
function noShift(
  problems: Problems,
  step: string,
  before: Snapshot,
  after: Snapshot,
) {
  for (const [key, a] of Object.entries(before)) {
    const b = after[key];
    if (!b) continue;
    if (Math.abs(a.y - b.y) >= tolerance) {
      problems.push(`${step}: ${key}.y ${a.y} → ${b.y}`);
    }
    if (Math.abs(a.height - b.height) >= tolerance) {
      problems.push(`${step}: ${key}.height ${a.height} → ${b.height}`);
    }
  }
}

async function chooseRuntime(app: App, label: string) {
  await app.press("id:next-agent-runtime-select");
  await app.waitFor(`label:${label}`);
  await app.press(`label:${label}`);
}

for (const theme of themes) {
  test(`[${theme}] create, Eta runtime with configured models: paired controls share a line`, async () => {
    const app = await openModal("models", theme);
    await app.waitFor("id:next-agent-model-select");
    expect(app.count("id:next-agent-persona-input")).toBe(1);
    const problems: Problems = [];
    aligned(problems, "eta", snapshot(app));
    expect(problems).toEqual([]);
  });

  test(`[${theme}] create, Eta runtime without configured models: manual model input aligns with the runtime select`, async () => {
    const app = await openModal("models", theme, { models: false });
    await app.waitFor("id:next-agent-model-input");
    const problems: Problems = [];
    aligned(problems, "eta manual", snapshot(app));
    expect(problems).toEqual([]);
  });

  test(`[${theme}] edit, external runtime: paired controls share a line`, async () => {
    const app = await openModal("models", theme, { edit: "ag-ext" });
    await app.waitFor("id:next-agent-model-select");
    const problems: Problems = [];
    aligned(problems, "claude", snapshot(app));
    expect(problems).toEqual([]);
  });

  test(`[${theme}] switching runtime eta → Claude → Codex → eta never moves the modal or its controls`, async () => {
    const app = await openModal("models", theme);
    await app.waitFor("id:next-agent-model-select");
    const problems: Problems = [];
    const eta = snapshot(app);
    aligned(problems, "eta", eta);

    await chooseRuntime(app, "Claude Code");
    await app.waitFor("id:next-agent-model-select");
    expect(app.count("id:next-agent-persona-input")).toBe(0);
    const claude = snapshot(app);
    aligned(problems, "claude", claude);
    noShift(problems, "eta → claude", eta, claude);

    await chooseRuntime(app, "Codex");
    await app.waitFor("id:next-agent-model-select");
    const codex = snapshot(app);
    aligned(problems, "codex", codex);
    noShift(problems, "claude → codex", eta, codex);

    await chooseRuntime(app, "eta (built-in)");
    await app.waitFor("id:next-agent-persona-input");
    const back = snapshot(app);
    aligned(problems, "eta again", back);
    noShift(problems, "codex → eta", eta, back);
    expect(problems).toEqual([]);
  });

  test(`[${theme}] model list loading → loaded keeps the same box`, async () => {
    const app = await openModal("slow", theme);
    const problems: Problems = [];
    const eta = snapshot(app);
    await chooseRuntime(app, "Claude Code");
    await app.waitFor("id:next-agent-model-loading");
    expect(app.texts()).toContain("Loading models…");
    expect(app.accessibility("id:next-agent-model-loading")).toMatchObject({
      disabled: true,
    });
    const loading = snapshot(app);
    aligned(problems, "loading", loading);
    noShift(problems, "eta → claude (loading)", eta, loading);

    await app.wait(PROBE_WAIT_MS);
    await app.waitFor("id:next-agent-model-select");
    const loaded = snapshot(app);
    aligned(problems, "loaded", loaded);
    noShift(problems, "loading → loaded", loading, loaded);
    expect(problems).toEqual([]);
  });

  test(`[${theme}] probe error (Retry + message) → retry → recovered never moves anything`, async () => {
    const app = await openModal("slow-error", theme, { edit: "ag-ext" });
    await app.waitFor("id:next-agent-model-loading");
    const problems: Problems = [];
    const loading = snapshot(app);
    aligned(problems, "loading", loading);

    await app.wait(PROBE_WAIT_MS);
    await app.waitFor("id:next-agent-model-retry");
    expect(app.texts()).toContain(probeErrorText);
    const failed = snapshot(app);
    aligned(problems, "error", failed);
    noShift(problems, "loading → error", loading, failed);

    await app.press("id:next-agent-model-retry");
    await app.waitFor("id:next-agent-model-loading");
    expect(app.count("id:next-agent-model-retry")).toBe(0);
    const retrying = snapshot(app);
    aligned(problems, "retrying", retrying);
    noShift(problems, "error → retrying", failed, retrying);

    await app.wait(PROBE_WAIT_MS);
    await app.waitFor("id:next-agent-model-select");
    expect(app.texts()).not.toContain(probeErrorText);
    const recovered = snapshot(app);
    aligned(problems, "recovered", recovered);
    noShift(problems, "retrying → recovered", loading, recovered);
    expect(problems).toEqual([]);
  });

  test(`[${theme}] runtime hint appearing and disappearing never moves anything`, async () => {
    const app = await openModal("unauth", theme, { edit: "ag-ext" });
    await app.waitUntil(() =>
      app.texts().join("\n").includes("isn't signed in"),
    );
    const problems: Problems = [];
    const hinted = snapshot(app);
    aligned(problems, "hint", hinted);

    await chooseRuntime(app, "eta (built-in)");
    await app.waitFor("id:next-agent-persona-input");
    expect(app.texts().join("\n")).not.toContain("isn't signed in");
    const plain = snapshot(app);
    aligned(problems, "no hint", plain);
    noShift(problems, "hint → no hint", hinted, plain);
    expect(problems).toEqual([]);
  });
}
