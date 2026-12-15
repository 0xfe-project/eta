import { expect, test } from "nsh/test";
import { createAppearancePreferences } from "../src/app/appearance-preferences";
import { isNextUiActive } from "../src/shared/appearance-types";
import {
  acpMachines,
  acpWritable,
  buildAgentPatch,
  buildProviderSavePayload,
  formatHeaderLines,
  formatMemoryEntryMeta,
  groupAcpByMachine,
  parseHeaderLines,
  parseModelsCsv,
  parsePrivateNetworkError,
  primaryWritableProjects,
  uniqueProviderId,
  validateFontName,
  validateMarketProxyUrl,
  validateMarketSourceUrl,
  validateMaxActiveRuns,
} from "../src/shared/settings-builders";
import {
  filterSettingsGroups,
  findSettingsSection,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
} from "../src/shared/settings-sections";

test("SETTINGS_SECTIONS covers all 17 real sections across 3 groups", () => {
  expect(SETTINGS_SECTIONS.length).toBe(17);
  expect(SETTINGS_GROUPS.length).toBe(3);
  const groupedCount = SETTINGS_GROUPS.reduce(
    (sum, grp) => sum + grp.items.length,
    0,
  );
  expect(groupedCount).toBe(17);
  expect(findSettingsSection("appearance").legacyKey).toBe("Appearance");
  expect(findSettingsSection("memory").legacyKey).toBe("Memory");
  expect(findSettingsSection("network").legacyKey).toBe("Network");
  expect(findSettingsSection("archived").legacyKey).toBe("Archived");
});

test("filterSettingsGroups filters live by id, translated label, and keywords", () => {
  const byId = filterSettingsGroups("mcp", (s) => s.legacyKey);
  expect(byId.length).toBe(1);
  expect(byId[0]!.items.map((i) => i.id)).toEqual(["mcp"]);

  const byKeyword = filterSettingsGroups("loopback", (s) => s.legacyKey);
  expect(byKeyword.length).toBe(1);
  expect(byKeyword[0]!.items.map((i) => i.id)).toEqual(["network"]);

  const all = filterSettingsGroups("", (s) => s.legacyKey);
  expect(all.length).toBe(3);
});

test("desktop default uiVersion is 'legacy', supports opt-in to 'next' across desktop and narrow desktop (<1200px) windows, while phone stays on legacy UI", () => {
  const prefs = createAppearancePreferences();
  expect(prefs.uiVersion()).toBe("legacy");

  expect(
    isNextUiActive({
      layout: "desktop",
      os: "web",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(false);
  expect(
    isNextUiActive({
      layout: "desktop",
      os: "macos",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(false);

  prefs.changeUiVersion("next");
  expect(prefs.uiVersion()).toBe("next");

  expect(
    isNextUiActive({
      layout: "desktop",
      os: "web",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(true);
  expect(
    isNextUiActive({
      layout: "desktop",
      os: "macos",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(true);
  expect(
    isNextUiActive({
      layout: "tablet",
      os: "web",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(true);
  expect(
    isNextUiActive({
      layout: "phone",
      os: "web",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(false);
  expect(
    isNextUiActive({
      layout: "desktop",
      os: "ios",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(false);
  expect(
    isNextUiActive({
      layout: "desktop",
      os: "android",
      uiVersion: prefs.uiVersion(),
    }),
  ).toBe(false);
});

test("settings CRUD builders validate and construct payloads cleanly", () => {
  expect(uniqueProviderId("OpenRouter", ["openrouter"])).toBe("openrouter-2");
  expect(parseModelsCsv("gpt-5.4, o4-mini, gpt-5.4").map((m) => m.id)).toEqual([
    "gpt-5.4",
    "o4-mini",
  ]);

  const headers = parseHeaderLines("X-Custom: foo\nX-Empty:");
  expect(headers.length).toBe(2);
  expect(headers[0]!.name).toBe("X-Custom");
  expect(headers[0]!.value).toBe("foo");
  expect(formatHeaderLines({ "X-A": "1", "User-Agent": null })).toBe(
    "X-A: 1\nUser-Agent:",
  );

  const payload = buildProviderSavePayload(undefined, {
    id: "or",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    kind: "openai-compatible",
    models: [{ id: "deepseek-v4", name: "deepseek-v4" }],
  });
  expect(payload.id).toBe("or");
  expect(payload.models.length).toBe(1);

  const agentCreate = buildAgentPatch(undefined, {
    name: "  Neon  ",
    instructions: "Be concise",
    model: "gemini-4-neon",
    runtime: "eta",
    plugins: ["github-mcp"],
    persona: "",
    machineId: null,
  });
  expect(agentCreate.name).toBe("Neon");
  expect(agentCreate.plugins).toEqual(["github-mcp"]);

  const machines = [
    {
      id: "d1",
      name: "linux-box",
      kind: "daemon" as const,
      status: "online" as const,
    },
    {
      id: "p1",
      name: "mac-studio",
      kind: "primary" as const,
      status: "online" as const,
    },
  ];
  const ordered = acpMachines(machines as never);
  expect(ordered[0]!.id).toBe("p1");
  expect(
    acpWritable(ordered[0], {
      p1: { agents: [] },
    } as never),
  ).toBe(true);

  const grouped = groupAcpByMachine(
    machines as never,
    {
      p1: {
        agents: [
          {
            id: "claude",
            label: "Claude",
            command: "claude",
            args: [],
            env: {},
            status: "available",
          },
        ],
      },
    } as never,
  );
  expect(grouped.length).toBe(2);
  expect(grouped[0]!.primary).toBe(true);
  expect(grouped[0]!.agents.length).toBe(1);

  expect(
    parsePrivateNetworkError(new Error("invalid_private_network: syntax bad")),
  ).toBe("syntax");
  expect(validateFontName("Geist Variable")).toBe(true);
  expect(validateFontName("bad;font<script>")).toBe(false);

  // Agent patch preserves and updates thinkingLevel
  const agentWithThinking = buildAgentPatch(
    {
      id: "a1",
      name: "Neon",
      instructions: "",
      model: "gpt-5.4",
      runtime: "eta",
      plugins: [],
      persona: "",
      machineId: null,
      thinkingLevel: "low",
    } as never,
    {
      name: "Neon",
      instructions: "",
      model: "gpt-5.4",
      runtime: "eta",
      plugins: [],
      persona: "",
      machineId: null,
      thinkingLevel: "high",
    },
  );
  expect(agentWithThinking).toEqual({ thinkingLevel: "high" });

  // MCP primary writable projects filter
  const writable = primaryWritableProjects(
    [
      { id: "p1", name: "Primary", kind: "primary", status: "online" },
      { id: "d1", name: "Daemon", kind: "daemon", status: "online" },
    ] as never,
    [
      { id: "proj-b", display: "Beta", machineId: "p1", archived: false },
      { id: "proj-a", display: "Alpha", machineId: "p1", archived: false },
      { id: "proj-arch", display: "Old", machineId: "p1", archived: true },
      { id: "proj-d", display: "Remote", machineId: "d1", archived: false },
    ] as never,
  );
  expect(writable.map((p) => p.id)).toEqual(["proj-a", "proj-b"]);

  // Market URL & proxy validation
  expect(validateMarketSourceUrl("not-a-url", [])).toBe("invalid");
  expect(validateMarketSourceUrl("ftp://example.com", [])).toBe("invalid");
  expect(
    validateMarketSourceUrl("https://example.com/index.json", [
      "https://example.com/index.json",
    ]),
  ).toBe("duplicate");
  expect(
    validateMarketSourceUrl("https://example.com/index.json", []),
  ).toBeUndefined();
  expect(validateMarketProxyUrl("")).toBe(true);
  expect(validateMarketProxyUrl("https://mirror.example.com")).toBe(true);
  expect(validateMarketProxyUrl("bad-proxy")).toBe(false);

  // Machine max active runs (1..20)
  expect(validateMaxActiveRuns("1")).toBe(1);
  expect(validateMaxActiveRuns("20")).toBe(20);
  expect(validateMaxActiveRuns("0")).toBeUndefined();
  expect(validateMaxActiveRuns("21")).toBeUndefined();
  expect(validateMaxActiveRuns("abc")).toBeUndefined();

  // Memory entry metadata formatting
  expect(
    formatMemoryEntryMeta({
      id: "m1",
      section: "Decisions",
      topic: "ui",
      date: "2026-12-11",
      author: "neon",
      text: "Use v73 cards",
      tier: "core",
    } as never),
  ).toBe("m1 · Decisions · topic:ui · 2026-12-11 · @neon");
});
