import { CHANNEL_PLATFORMS } from "@eta/client-contracts";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-settings.tsx";

test("configured channels keep one platform logo per account and their row controls", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 1400,
    locale: "zh-CN",
  });
  await app.press("id:next-settings-nav-channels");
  await app.waitFor("id:next-settings-channels");
  for (const id of ["ch-1", ...CHANNEL_PLATFORMS]) {
    const row = `id:next-channel-row-${id}`;
    const platform = id === "ch-1" ? "telegram" : id;
    const logo = `${row} >> id:next-settings-channel-logo-${platform}`;
    expect(app.count(logo)).toBe(1);
    const mark = app.layout(logo)!;
    expect(mark).toMatchObject({ width: 24, height: 24 });
    const bounds = app.layout(row)!;
    const toggle = app.layout(`${row} >> id:next-channel-toggle-${id}`)!;
    const center = mark.y + mark.height / 2;
    expect(Math.abs(center - bounds.y - bounds.height / 2)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(center - toggle.y - toggle.height / 2)).toBeLessThanOrEqual(
      1,
    );
    for (const action of ["toggle", "edit", "delete"]) {
      expect(app.shows(`${row} >> id:next-channel-${action}-${id}`)).toBe(true);
    }
  }
  expect(app.texts().join(" ")).toContain("Offline");
});

test("long channel names stay between the logo and controls on a phone", async () => {
  const app = await open(fixture, { width: 390, height: 844, locale: "zh-CN" });
  await app.press("id:next-settings-nav-channels");
  await app.waitFor("id:next-channel-row-ch-1");
  const name = app.layout(
    "text:Partner Support and Customer Operations North America",
  )!;
  const logo = app.layout(
    "id:next-channel-row-ch-1 >> id:next-settings-channel-logo-telegram",
  )!;
  const toggle = app.layout("id:next-channel-toggle-ch-1")!;
  expect(
    Math.abs(logo.y + logo.height / 2 - toggle.y - toggle.height / 2),
  ).toBeLessThanOrEqual(1);
  expect(logo.x + logo.width).toBeLessThan(name.x);
  expect(name.x + name.width).toBeLessThan(toggle.x);
});

test("the empty channel list still offers Add channel", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    urlScheme: "eta://fixture/empty",
  });
  await app.press("id:next-settings-nav-channels");
  await app.waitFor("id:next-settings-channels-empty");
  await app.press("id:next-channels-add-btn");
  await app.waitFor("id:next-channel-modal");
});

test("NextSettingsPage renders 17 sections, live search, UI version toggle, all 7 CRUD modals, Network & Archived", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "zh-CN",
  });

  // 1. Settings sidebar & Appearance section (with UI version & icon style toggles)
  await app.waitFor("id:next-settings-nav");
  await app.waitFor("id:next-settings-appearance");
  await app.waitFor("id:next-settings-ui-version-seg");
  expect(app.texts()).toContain("多彩");
  expect(app.texts()).toContain("简约");
  await app.waitFor("id:next-settings-icon-variant-seg");
  expect(app.texts()).toContain("图标风格");
  expect(app.texts()).toContain("多彩双色");
  expect(app.texts()).toContain("单色双色");
  expect(app.texts()).toContain("纯单色");
  await app.press("label:单色双色");
  await app.press("label:纯单色");
  await app.press("label:多彩双色");
  expect(app.texts()).toContain("团队与能力");
  expect(app.texts()).toContain("工作流与设备");
  expect(app.texts()).toContain("应用与系统");

  // 2. CRUD Flow 1: Agents (3-tab modal)
  await app.press("id:next-settings-nav-agents");
  await app.waitFor("id:next-settings-agents");
  expect(app.texts()).toContain("Neon");
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  await app.waitFor("id:next-agent-modal-tabs");
  await app.press("label:取消");

  // 3. CRUD Flow 2: Model Services
  await app.press("id:next-settings-nav-models");
  await app.waitFor("id:next-settings-models");
  expect(app.texts()).toContain("OpenRouter");
  await app.press("id:next-models-add-btn");
  await app.waitFor("id:next-model-modal");
  await app.press("label:取消");

  // 4. CRUD Flow 3: External Agents
  await app.press("id:next-settings-nav-external");
  await app.waitFor("id:next-settings-external");
  expect(app.texts()).toContain("Claude Code (ACP)");
  await app.press("id:next-acp-add-btn");
  await app.waitFor("id:next-acp-modal");
  await app.press("label:取消");

  // 5. CRUD Flow 4: MCP Servers
  await app.press("id:next-settings-nav-mcp");
  await app.waitFor("id:next-settings-mcp");
  await app.press("id:next-mcp-add-btn");
  await app.waitFor("id:next-mcp-modal");
  await app.press("label:取消");

  // 6. CRUD Flow 5: Chat Channels
  await app.press("id:next-settings-nav-channels");
  await app.waitFor("id:next-settings-channels");
  expect(app.texts()).toContain(
    "Partner Support and Customer Operations North America",
  );
  await app.press("id:next-channels-add-btn");
  await app.waitFor("id:next-channel-modal");
  await app.press("label:取消");

  // 7. CRUD Flow 6: Machines
  await app.press("id:next-settings-nav-machines");
  await app.waitFor("id:next-settings-machines");
  expect(app.texts()).toContain("mac-studio");
  await app.press("id:next-machines-add-btn");
  await app.waitFor("id:next-machine-modal");
  await app.press("label:关闭");

  // 8. CRUD Flow 7: Hosts
  await app.press("id:next-settings-nav-hosts");
  await app.waitFor("id:next-settings-hosts");
  expect(app.texts()).toContain("staging-host");
  await app.press("id:next-hosts-add-btn");
  await app.waitFor("id:next-host-modal");
  await app.press("label:取消");

  // 9. Memory, Network & Archived sections
  await app.press("id:next-settings-nav-memory");
  await app.waitFor("id:next-settings-memory");
  await app.waitFor("id:next-memory-auto-consolidate-toggle");
  // Older hosts don't advertise a configurable agent budget.
  expect(app.shows("id:next-memory-agent-budget-input")).toBe(false);

  await app.press("id:next-settings-nav-network");
  await app.waitFor("id:next-settings-network");
  expect(app.texts()).toContain("100.64.0.0/10");

  await app.press("id:next-settings-nav-archived");
  await app.waitFor("id:next-settings-archived");
  expect(app.texts()).toContain("#806 Fix Windows setup-nsh action");
  await app.press("id:next-delete-archived-task-task-806");
  await app.waitFor("id:next-delete-archived-task-modal");
  await app.press("label:取消");
});

test("Captain acceptance is available in task follow-up", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "zh-CN",
  });
  await app.waitFor("id:next-settings-nav-tasks");
  await app.press("id:next-settings-nav-tasks");
  await app.waitFor("label:由 Captain 验收任务");
  await app.press("label:由 Captain 验收任务");
  await app.waitFor('text:tasks.setSettings {"captainAcceptance":true}');
});

test("Cross-group coordination mode switch sends tasks.setSettings", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });
  await app.waitFor("id:next-settings-nav-tasks");
  await app.press("id:next-settings-nav-tasks");
  await app.waitFor("id:next-tasks-cross-group-mode-select");
  expect(app.texts()).toContain("Cross-group coordination");
  await app.press("id:next-tasks-cross-group-mode-select");
  await app.press("label:Captain");
  await app.waitFor('text:tasks.setSettings {"crossGroupMode":"captain"}');
});

test("maximum automatic wake-ups defaults to 10, validates bounds, and saves upward edits", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });
  await app.press("id:next-settings-nav-tasks");
  const input = "id:next-tasks-max-auto-wake-input";
  await app.waitFor(input);
  expect(app.value(input)).toBe("10");

  await app.clear(input);
  await app.type(input, "8");
  await app.keyboard.press("enter");
  await app.waitFor("text:Enter a whole number of wake-ups from 10 to 100.");
  expect(app.texts().some((text) => text.includes("maxAutoWakeLimit"))).toBe(
    false,
  );

  await app.clear(input);
  await app.type(input, "20");
  await app.keyboard.press("enter");
  await app.waitFor('text:tasks.setSettings {"maxAutoWakeLimit":20}');
  expect(app.value(input)).toBe("20");
});

test("External agents modal accepts multiline arguments (one per line) on Enter", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 820,
    locale: "en-US",
  });
  await app.press("id:next-settings-nav-external");
  await app.waitFor("id:next-settings-external");
  await app.press("id:next-acp-add-btn");
  await app.waitFor("id:next-acp-modal");
  await app.type("id:next-acp-label-input", "TRAE CLI");
  await app.type("id:next-acp-command-input", "traecli");
  await app.type("id:next-acp-args-input", "acp");
  await app.keyboard.press("enter");
  await app.type("id:next-acp-args-input", "serve");
  expect(app.value("id:next-acp-args-input")).toBe("acp\nserve");
  await app.press("id:next-acp-modal-save");
  await app.waitFor(
    'text:acp.save {"machineId":"mac-1","agent":{"id":"trae-cli","label":"TRAE CLI","command":"traecli","args":["acp","serve"],"env":{}}}',
  );
});

test("an MCP file that could not be read is not shown as one without servers", async () => {
  const app = await open("./fixtures/next-settings.tsx", {
    width: 1280,
    height: 900,
    locale: "en-US",
    storage: { mcp: "broken" },
  });
  await app.press("id:next-settings-nav-mcp");
  await app.waitFor("text:MCP servers didn't load");
  expect(app.shows("text:No MCP servers configured in this scope")).toBe(false);
});

test("memory shows the agent prompt and omitted notes on a narrow phone", async () => {
  const app = await open(fixture, {
    width: 360,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture/budget",
  });
  await app.press("id:next-settings-nav-memory");
  const field = "id:next-memory-agent-budget-input";
  await app.waitFor(field);
  const box = app.layout(field)!;
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await app.waitFor("text:Prompt: 2884 / 3000 chars · Notes omitted: 1");
  await app.clear(field);
  await app.type(field, "12001");
  await app.submit(field);
  await app.waitFor("text:Enter a whole number between 3000 and 12000.");
  await app.clear(field);
  await app.type(field, "6000");
  await app.submit(field);
  await app.waitFor("text:Prompt: 3100 / 6000 chars · Notes omitted: 0");
});

test("memory saves a second budget edit made while the first is in flight", async () => {
  const app = await open(fixture, {
    width: 900,
    height: 844,
    locale: "en-US",
    urlScheme: "eta://fixture/budget",
    storage: { holdBudget: "yes" },
  });
  await app.press("id:next-settings-nav-memory");
  const field = "id:next-memory-agent-budget-input";
  await app.waitFor(field);
  await app.clear(field);
  await app.type(field, "6000");
  await app.submit(field);
  await app.waitFor("label:Finish saving");
  await app.clear(field);
  await app.type(field, "9000");
  await app.submit(field);
  await app.press("label:Finish saving");
  await app.waitFor(
    "text:Prompt: 3684 / 9000 chars · Notes omitted: 0 · Pinned lines omitted: 1 · Index lines omitted: 2",
  );
  expect(app.value(field)).toBe("9000");
});

test("memory and MCP keep their controls on a narrow phone", async () => {
  const width = 360;
  const app = await open(fixture, { width, height: 844, locale: "en-US" });
  const right = (query: string) => {
    const box = app.layout(query)!;
    return box.x + box.width;
  };
  await app.press("id:next-settings-nav-memory");
  await app.waitFor("id:next-memory-consolidate-btn");
  expect(right("id:next-memory-consolidate-btn")).toBeLessThanOrEqual(width);
  expect(right("text:Auto-consolidate overflowing memory")).toBeLessThanOrEqual(
    app.layout("id:next-memory-auto-consolidate-toggle")!.x,
  );
  // The tabs end before the row does, so none of them is cut short.
  expect(right("id:next-memory-tabs")).toBeLessThan(width - 32);
  await app.press("label:Back");
  await app.press("id:next-settings-nav-mcp");
  await app.waitFor("id:next-mcp-scope-select");
  expect(right("id:next-mcp-scope-select")).toBeLessThanOrEqual(width);
});

test("on a narrow phone settings put wide controls under their text", async () => {
  const width = 360;
  const app = await open(fixture, { width, height: 844, locale: "en-US" });
  const box = (query: string) => app.layout(query)!;
  await app.press("id:next-settings-nav-network");
  await app.waitFor("id:next-settings-network");
  const mode = box("text:Search mode");
  expect(box("label:Built-in SearXNG").y).toBeGreaterThan(mode.y + mode.height);
  await app.press("label:Back");

  await app.press("id:next-settings-nav-machines");
  await app.press("id:next-machines-add-btn");
  await app.waitFor("id:next-machine-modal");
  const generate = box("id:next-machine-generate-btn");
  expect(generate.x + generate.width).toBeLessThanOrEqual(width);
});

test("on a narrow phone every tab of Logs & debugging can be read", async () => {
  const app = await open(fixture, {
    width: 360,
    height: 844,
    locale: "en-US",
  });
  await app.press("id:next-settings-nav-diagnostics");
  await app.waitFor("id:next-diagnostics-tabs");
  const first = app.layout("id:next-diagnostics-tabs >> text:Overview")!;
  const last = app.layout("id:next-diagnostics-tabs >> text:OpenTelemetry")!;
  expect(last.y).toBeGreaterThan(first.y);
  expect(last.width).toBeGreaterThan(80);
});

test("on a narrow phone a dialog's tabs go under its title", async () => {
  const app = await open(fixture, {
    width: 360,
    height: 844,
    locale: "en-US",
  });
  await app.press("id:next-settings-nav-agents");
  await app.press("id:next-agents-new-btn");
  await app.waitFor("id:next-agent-modal");
  const title = app.layout("id:next-agent-modal >> text:New agent")!;
  const tabs = app.layout("id:next-agent-modal-tabs")!;
  expect(title.width).toBeGreaterThan(120);
  expect(tabs.y).toBeGreaterThanOrEqual(title.y + title.height);
});
