import { expect, test } from "nsh/test";
import { createAppearancePreferences } from "../src/app/appearance-preferences";
import { isNextUiActive } from "../src/shared/appearance-types";
import {
  acpMachines,
  acpWritable,
  buildAgentPatch,
  buildProviderSavePayload,
  formatHeaderLines,
  groupAcpByMachine,
  parseHeaderLines,
  parseModelsCsv,
  parsePrivateNetworkError,
  uniqueProviderId,
  validateFontName,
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

test("desktop default uiVersion is 'legacy', supports opt-in to 'next', while phone/tablet stay unconditionally on legacy UI", () => {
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
  ).toBe(false);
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
});
