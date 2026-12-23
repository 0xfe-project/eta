import type {
  MachineView,
  McpServerView,
  SpanView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { expect, test } from "nsh/test";
import {
  computeTraceFrame,
  computeTraceGap,
  lasted,
  leavesOrigin,
  settingProblem,
  spanBarPercent,
} from "../src/shared/diagnostics-format";
import {
  mcpServerKey,
  serverStatus,
  statusTone,
  toolsDescription,
  transportDescription,
} from "../src/shared/mcp-presentation";
import {
  discoveryErrorText,
  endpointName,
  formatContext,
  presetName,
  saveErrorText,
  sourcePresets,
  wireErrorText,
} from "../src/shared/model-sources";
import { placeFailure } from "../src/shared/new-conversation/place-errors";
import {
  isMachineUpdatable,
  machineStatus,
  machineSystem,
  qrCodeSvgDataUri,
  retrySameTailscalePort,
  tailscaleHttpsUrl,
} from "../src/shared/remote-access";
import {
  filterSettingsGroups,
  searchSettingsRows,
  SETTINGS_ROW_INDEX,
} from "../src/shared/settings-sections";

test("shared/model-sources exposes presets and formats discovery/context metadata", () => {
  const presets = sourcePresets();
  expect(presets.length).toBeGreaterThan(5);
  const firstKeyPreset = presets.find((p) => p.group === "key" && "kind" in p);
  expect(firstKeyPreset).toBeDefined();
  expect(presetName(firstKeyPreset!, [])).toBeTruthy();
  const localPreset = presets.find((p) => p.id === "local");
  expect(localPreset).toBeDefined();
  expect(presetName(localPreset!, [])).toBe("Local models");
  expect(endpointName("http://127.0.0.1:11434/v1", true)).toBe("Ollama");
  expect(endpointName("https://custom.internal/v1", false)).toBe(
    "custom.internal",
  );
  expect(formatContext(128_000)).toBe("128K");
  expect(discoveryErrorText(new Error("401 unauthorized"))).toBeTruthy();
});

test("a host failure is told the same when another error wraps it", () => {
  const wrapped = (error: WireError) =>
    new Error(error.message, { cause: error });
  for (const error of [
    new WireError("disconnected", "closed"),
    new WireError("timeout", "no reply"),
    new WireError("server", "refused", { code: "no_credentials" }),
  ]) {
    expect(wireErrorText(wrapped(error))).toBe(wireErrorText(error));
    expect(discoveryErrorText(wrapped(error))).toBe(discoveryErrorText(error));
  }
  const listing = new WireError("server", "discovery_http_404");
  expect(discoveryErrorText(wrapped(listing))).toBe(
    discoveryErrorText(listing),
  );
  const stale = new WireError("server", "config_changed");
  expect(saveErrorText(wrapped(stale))).toBe(saveErrorText(stale));
  const place = new WireError("server", "nope", {
    code: "not_directory",
  });
  expect(placeFailure(wrapped(place))).toEqual(placeFailure(place));
  const other = new WireError("server", "disk full");
  expect(placeFailure(wrapped(other))).toEqual(placeFailure(other));
});

test("shared/remote-access labels pending nodes accurately, generates QR data URIs, and computes Tailscale URLs", () => {
  const pendingMachine = {
    id: "m-pending",
    name: "edge-arm",
    kind: "daemon",
    install: "service",
    status: "pending",
    os: "linux",
    build: "outdated",
  } as unknown as MachineView;
  expect(machineStatus(pendingMachine)).toBe("Awaiting approval");
  expect(machineSystem("darwin")).toBe("macOS");
  expect(isMachineUpdatable(pendingMachine)).toBe(false);

  const onlineUpdatable = {
    ...pendingMachine,
    id: "m-online",
    status: "online",
  } as unknown as MachineView;
  expect(isMachineUpdatable(onlineUpdatable)).toBe(true);

  const qrUri = qrCodeSvgDataUri("eta://connect?token=secret");
  expect(qrUri.startsWith("data:image/svg+xml;base64,")).toBe(true);
  expect(tailscaleHttpsUrl("host.ts.net", 8443)).toBe(
    "https://host.ts.net:8443",
  );
  expect(
    retrySameTailscalePort({
      enabled: false,
      installed: true,
      running: true,
      httpsCapable: true,
      port: 8443,
      magicDnsName: "host.ts.net",
      activeUrl: null,
      holderStatus: undefined,
      diagnostic: "probe-failed",
    }),
  ).toBe(8443);
});

test("shared/diagnostics-format computes trace frames, gaps, bar percents, OTel errors, and uptime", () => {
  const spans: SpanView[] = [
    {
      spanId: "root",
      parentId: null,
      kind: "run",
      name: "run",
      startedAt: 1000,
      endedAt: 2000,
      ok: true,
      attributes: {},
    },
    {
      spanId: "m1",
      parentId: "root",
      kind: "model",
      name: "chat claude-4",
      startedAt: 1100,
      endedAt: 1600,
      ok: true,
      attributes: {},
    },
    {
      spanId: "t1",
      parentId: "root",
      kind: "tool",
      name: "execute_tool read_file",
      startedAt: 1700,
      endedAt: 1900,
      ok: false,
      attributes: {},
    },
  ];

  const frame = computeTraceFrame(spans);
  expect(frame.start).toBe(1000);
  expect(frame.length).toBe(1000);
  expect(computeTraceGap(spans[0], spans)).toBe(300);
  expect(spanBarPercent(spans[1]!, frame)).toEqual({ left: 10, width: 50 });
  expect(lasted(2 * 3600 * 1000)).toBeTruthy();
  expect(
    leavesOrigin(
      "https://otel.a.internal:4318",
      "https://otel.b.internal:4318",
    ),
  ).toBe(true);
  expect(
    settingProblem(new Error("invalid_endpoint: not http or https")),
  ).toBeTruthy();
});

test("shared/mcp-presentation handles OAuth states and legacy fixture compatibility safely", () => {
  const needsLogin: McpServerView = {
    agentId: "a1",
    agentName: "Neon",
    server: "linear",
    source: "~/.eta/mcp.json",
    transport: "http",
    lifecycle: "lazy",
    state: "needs-auth",
    toolCount: 0,
    error: null,
    auth: "needs_login",
    overriddenBy: null,
    overrides: null,
  };
  expect(serverStatus(needsLogin)).toBe("Needs sign-in");
  expect(statusTone(needsLogin)).toBe("warning");
  expect(transportDescription(needsLogin)).toContain("HTTP");
  expect(toolsDescription(3)).toContain("3");
  expect(mcpServerKey(needsLogin)).toContain("linear");

  const legacyFixture = {
    ...needsLogin,
    state: "ready",
    lifecycle: "session",
    auth: "none",
  } as unknown as McpServerView;
  expect(serverStatus(legacyFixture)).toBe("Connected");
  expect(statusTone(legacyFixture)).toBe("green");
});

test("shared/settings-sections supports row-level search with subTabs while keeping section filtering exact", () => {
  expect(SETTINGS_ROW_INDEX.length).toBeGreaterThanOrEqual(20);

  const otel = searchSettingsRows("opentelemetry", "en");
  expect(otel.length).toBeGreaterThan(0);
  expect(otel[0]!.row.sectionId).toBe("diagnostics");
  expect(otel[0]!.row.subTab).toBe("telemetry");

  const qrZh = searchSettingsRows("扫码", "zh");
  expect(qrZh.some((m) => m.row.id === "machines-phone-qr")).toBe(true);

  const oauthMatches = searchSettingsRows("oauth", "en");
  expect(oauthMatches.some((m) => m.row.sectionId === "models")).toBe(true);
  expect(oauthMatches.some((m) => m.row.sectionId === "mcp")).toBe(true);

  const byId = filterSettingsGroups("mcp", (s) => s.legacyKey);
  expect(byId.map((g) => g.items.map((i) => i.id))).toEqual([["mcp"]]);

  const byKw = filterSettingsGroups("loopback", (s) => s.legacyKey);
  expect(byKw.map((g) => g.items.map((i) => i.id))).toEqual([["network"]]);
});
