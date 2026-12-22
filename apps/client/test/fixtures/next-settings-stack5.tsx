import type {
  AgentView,
  BackupSettings,
  DataBackups,
  DatabaseCheck,
  DataPlace,
  DataSpace,
  DiagnosticsSettings,
  DiagnosticsStatus,
  LlmAccounts,
  LlmModel,
  LlmQuota,
  LogPage,
  MachineInstallView,
  MachineView,
  McpFileServer,
  McpServerView,
  ProblemGroup,
  ProvidersView,
  RunPage,
  TailscaleServeStatusView,
  TraceDetail,
} from "@eta/client-contracts";
import type { ElementPickerController } from "../../src/shared/element-picker-context";
import { mount, signal, Storage } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextSettingsPage } from "../../src/next/pages/settings";
import { Host } from "../../src/services/host";
import { ElementPicking } from "../../src/shared/element-picker-context";
import { createHost } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

function Stack5Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const now = Date.now();
  const pickerEnabled = signal(false);

  const listSection = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const providersConfig: ProvidersView = {
    revision: "rev-stack5",
    providers: [
      {
        id: "openrouter",
        name: "OpenRouter",
        kind: "openai-compatible",
        baseUrl: "https://openrouter.ai/api/v1",
        hasApiKey: true,
        models: [{ id: "deepseek-v4", name: "DeepSeek V4" }],
      },
    ],
    privateNetwork: {
      loopback: true,
      allow: ["100.64.0.0/10"],
      invalid: [],
    },
  };

  let llmAccountsState: LlmAccounts = {
    ready: true,
    connectors: [
      {
        id: "codex",
        name: "ChatGPT / Codex",
        flow: "oauth_device",
      },
      {
        id: "gemini",
        name: "Gemini CLI / Code Assist",
        flow: "api_key",
      },
    ],
    connections: [
      {
        id: "conn-codex-1",
        connector: "codex",
        label: "dev@eta.example",
        plan: "Plus",
        state: "active",
        createdAt: new Date(now - 7200_000).toISOString(),
      },
    ],
  };

  const llmModelsState: LlmModel[] = [
    {
      id: "gpt-5.4",
      connector: "codex",
      name: "GPT-5.4",
      contextWindow: 256_000,
      status: "available",
      available: true,
    },
  ];

  const llmQuotaState: LlmQuota[] = [
    {
      connectionId: "conn-codex-1",
      plan: "Plus",
      windows: [
        {
          kind: "5h",
          used: 32,
          resetsAt: new Date(now + 3600_000).toISOString(),
        },
      ],
    },
  ];

  let machinesState: MachineView[] = [
    {
      id: "mac-primary",
      name: "mac-studio",
      kind: "primary",
      status: "online",
      platform: "darwin/arm64",
      os: "darwin/arm64",
      version: "1.4.0",
      latestVersion: "1.4.0",
      updateAvailable: false,
      updating: false,
    } as unknown as MachineView,
    {
      id: "linux-pending",
      name: "edge-arm-box",
      kind: "daemon",
      status: "pending",
      platform: "linux/arm64",
      os: "linux/arm64",
      fingerprint: "SHA256:abc123fingerprint",
      version: "1.3.0",
      latestVersion: "1.4.0",
      updateAvailable: true,
      updating: false,
    } as unknown as MachineView,
    {
      id: "linux-worker",
      name: "gpu-worker-01",
      kind: "daemon",
      install: "service",
      build: "outdated",
      status: "online",
      os: "linux",
      platform: "linux/x64",
      version: "1.3.0",
      latestVersion: "1.4.0",
      updating: false,
    } as unknown as MachineView,
  ];

  let tailscaleState: TailscaleServeStatusView = {
    enabled: false,
    installed: true,
    running: true,
    httpsCapable: true,
    port: 443,
    magicDnsName: "mac-studio.tail123.ts.net",
    activeUrl: null,
    holderStatus: undefined,
    diagnostic: undefined,
  };

  const mcpFileServers: McpFileServer[] = [
    {
      name: "linear-oauth",
      url: "https://mcp.linear.app/sse",
      headers: { "X-Team": "eng" },
      disabled: false,
    },
    {
      name: "github-stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      disabled: false,
    },
  ];

  let mcpLiveServers: McpServerView[] = [
    {
      agentId: "agent-1",
      agentName: "Neon",
      server: "linear-oauth",
      source: "~/.eta/mcp.json",
      transport: "sse",
      lifecycle: "lazy",
      state: "needs-auth",
      toolCount: 0,
      error: null,
      auth: "needs_login",
      overriddenBy: null,
      overrides: null,
    },
    {
      agentId: "agent-1",
      agentName: "Neon",
      server: "github-stdio",
      source: "~/.eta/mcp.json",
      transport: "stdio",
      lifecycle: "keep-alive",
      state: "connected",
      toolCount: 12,
      error: null,
      auth: "none",
      overriddenBy: null,
      overrides: null,
    },
  ];

  function signInMcp() {
    mcpLiveServers = mcpLiveServers.map((s) =>
      s.server === "linear-oauth"
        ? { ...s, auth: "signed_in", state: "connected", toolCount: 8 }
        : s,
    );
    syncAll();
  }

  const diagStatus: DiagnosticsStatus = {
    errors: 1,
    lastLogId: 42,
    lastSpanId: 19,
    bytes: 4_194_304,
    keepDays: 14,
    host: {
      version: "1.4.0-dev",
      startedAt: now - 3 * 3600_000,
      previous: { kind: "stopped", at: now - 4 * 3600_000 },
    },
    export: {
      sentAt: now - 300_000,
      error: null,
      pending: 0,
    },
  };

  let diagSettings: DiagnosticsSettings = {
    export: {
      enabled: false,
      endpoint: "http://localhost:4318",
      logs: true,
      traces: true,
    },
    headers: ["Authorization"],
  };

  let dataBackups: DataBackups = {
    backups: [
      {
        name: "eta-2026-12-15-manual.db.zst",
        reason: "manual",
        at: now - 2 * 3600_000,
        version: "1.4.0",
        migration: "0042",
        bytes: 2_048_576,
        check: "ok",
        sameKey: true,
      },
    ],
    resets: [],
    failed: null,
    copyFailed: null,
  };

  let dataCheck: DatabaseCheck = {
    at: now - 3600_000,
    ahead: [],
  };

  let dataSettings: BackupSettings = {
    auto: true,
    keepDaily: 7,
    maxBytes: 1024 * 1024 * 1024,
    copyTo: null,
  };

  const dataPlaces: DataPlace[] = [
    { key: "data", path: "/var/lib/eta", kind: "folder" },
    { key: "database", path: "/var/lib/eta/eta.db", kind: "file" },
  ];

  const dataSpace: DataSpace = {
    at: now - 60_000,
    total: 12_582_912,
    entries: [
      { name: "eta.db", bytes: 4_194_304 },
      { name: "logs", bytes: 8_388_608 },
    ],
  };

  const problemList: ProblemGroup[] = [
    {
      fingerprint: "fp-timeout-1",
      level: "error",
      source: "llm",
      message: "Upstream gateway rate limit exceeded",
      count: 3,
      firstAt: now - 7200_000,
      lastAt: now - 600_000,
    },
  ];

  const logPage: LogPage = {
    entries: [
      {
        id: 101,
        at: now - 600_000,
        level: "error",
        source: "llm",
        message: "Upstream gateway rate limit exceeded",
        detail: "Retry-After: 30s",
        fingerprint: "fp-timeout-1",
        traceId: "trace-run-1",
        attributes: { model: "gpt-5.4", status: 429 },
      },
      {
        id: 102,
        at: now - 900_000,
        level: "info",
        source: "host",
        message: "Daemon handshake completed",
        detail: null,
        fingerprint: "fp-info-1",
        traceId: null,
        attributes: {},
      },
    ],
    more: false,
  };

  const runPage: RunPage = {
    runs: [
      {
        id: 1,
        traceId: "trace-run-1",
        agentId: "agent-1",
        title: "Investigate deploy latency",
        sessionId: "sess-abc12345",
        startedAt: now - 600_000,
        endedAt: now - 597_200,
        status: "failed",
        modelCalls: 1,
        toolCalls: 1,
        toolErrors: 1,
      },
    ],
    more: false,
  };

  const traceDetail: TraceDetail = {
    spans: [
      {
        spanId: "s-root",
        parentId: null,
        kind: "run",
        name: "run",
        startedAt: now - 600_000,
        endedAt: now - 597_200,
        ok: false,
        attributes: { error: "Upstream rate limit" },
      },
      {
        spanId: "s-model",
        parentId: "s-root",
        kind: "model",
        name: "chat gpt-5.4",
        startedAt: now - 599_800,
        endedAt: now - 598_000,
        ok: true,
        attributes: { inputTokens: 1200, outputTokens: 240 },
      },
    ],
    logs: [logPage.entries[0]!],
  };

  const installs: MachineInstallView[] = [];

  const syncAll = () => {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        providers: {
          sections: { config: providersConfig },
          revisions: {},
          version: (s.targets.providers?.version ?? 0) + 1,
        },
        llm: {
          sections: {
            accounts: llmAccountsState,
            models: llmModelsState,
            quota: llmQuotaState,
          },
          revisions: {},
          version: (s.targets.llm?.version ?? 0) + 1,
        },
        machines: {
          sections: {
            list: machinesState,
            installs,
            tailscaleServe: tailscaleState,
          },
          revisions: {},
          version: (s.targets.machines?.version ?? 0) + 1,
        },
        mcp: listSection(mcpLiveServers),
        diagnostics: {
          sections: {
            status: diagStatus,
            settings: diagSettings,
          },
          revisions: {},
          version: (s.targets.diagnostics?.version ?? 0) + 1,
        },
        data: {
          sections: {
            backups: dataBackups,
            check: dataCheck,
            settings: dataSettings,
            places: dataPlaces,
            space: dataSpace,
            program: "eta-host",
            worktrees: null,
            walking: null,
            maintenance: null,
          },
          revisions: {},
          version: (s.targets.data?.version ?? 0) + 1,
        },
      },
    }));
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: [
      "providers.save",
      "providers.delete",
      "providers.discover",
      "providers.refresh",
      "providers.check",
      "llm.loginStart",
      "llm.loginPoll",
      "llm.loginSubmit",
      "llm.loginCancel",
      "llm.setEnabled",
      "llm.remove",
      "llm.refresh",
      "machines.enroll",
      "machines.approve",
      "machines.install",
      "machines.phoneLink",
      "machines.addresses",
      "machines.setTailscaleServe",
      "machines.upgrade",
      "machines.update",
      "machines.remove",
      "machines.removePreview",
      "mcp.servers",
      "mcp.saveServer",
      "mcp.deleteServer",
      "mcp.login",
      "mcp.completeLogin",
      "mcp.reconnect",
      "mcp.logout",
      "diagnostics.logs",
      "diagnostics.sources",
      "diagnostics.problems",
      "diagnostics.runs",
      "diagnostics.trace",
      "diagnostics.report",
      "diagnostics.bundle",
      "diagnostics.bundleSize",
      "diagnostics.bundleSessions",
      "diagnostics.clear",
      "diagnostics.setExport",
      "diagnostics.setHeader",
      "diagnostics.testExport",
      "data.check",
      "data.backupNow",
      "data.delete",
      "data.setSettings",
      "data.space",
      "data.maintain",
      "data.reveal",
    ],
    targets: {
      agents: listSection<AgentView>([
        {
          id: "agent-1",
          name: "Neon",
          model: "openrouter/deepseek-v4",
          system: false,
          builtIn: true,
          builtin: true,
          tools: [],
          plugins: [],
          instructions: "",
          persona: "",
          machineId: "mac-primary",
          thinkingLevel: null,
        } as unknown as AgentView,
      ]),
    },
  }));
  syncAll();

  host.address.set({ origin: "http://127.0.0.1:19999", local: true });

  host.call = (async (target: string, action: string, args?: unknown) => {
    const payload = (args ?? {}) as Record<string, unknown>;

    if (target === "llm" && action === "loginStart") {
      return {
        login: {
          id: "login-codex-1",
          connector: payload.connector,
          status: "pending",
          flow: "oauth_device",
          userCode: "ETA-4291",
          url: "https://auth.openai.com/device",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      };
    }
    if (target === "llm" && action === "loginPoll") {
      return {
        login: {
          id: payload.id,
          connector: "codex",
          status: "pending",
          flow: "oauth_device",
          userCode: "ETA-4291",
          url: "https://auth.openai.com/device",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      };
    }
    if (target === "llm" && action === "setEnabled") {
      llmAccountsState = {
        ...llmAccountsState,
        connections: llmAccountsState.connections.map((c) =>
          c.id === payload.id
            ? { ...c, state: payload.enabled ? "active" : "disabled" }
            : c,
        ),
      };
      syncAll();
      return {};
    }
    if (target === "providers" && action === "discover") {
      return {
        models: [
          { id: "llama3.3", name: "Llama 3.3 70B" },
          { id: "qwen2.5-coder", name: "Qwen 2.5 Coder" },
        ],
        baseUrl: payload.baseUrl,
        kind: payload.kind ?? "openai-compatible",
      };
    }
    if (target === "providers" && action === "check") {
      return { checks: {} };
    }

    if (target === "machines" && action === "addresses") {
      return {
        routes: [
          {
            kind: "lan",
            url: "http://192.168.1.42:4242",
            label: "LAN",
            reachable: true,
          },
          {
            kind: "tailscale_https",
            url: "https://mac-studio.tail123.ts.net:8443",
            label: "Tailscale",
            reachable: true,
          },
        ],
        preferredUrl: "http://192.168.1.42:4242",
        tailscaleServe: tailscaleState,
      };
    }
    if (target === "machines" && action === "phoneLink") {
      const base = String(payload.url ?? "http://192.168.1.42:4242");
      return {
        url: base,
        link: `${base}/#token=phone-pair-xyz`,
      };
    }
    if (target === "machines" && action === "approve") {
      const targetId = payload.machineId ?? payload.id;
      machinesState = machinesState.map((m) =>
        m.id === targetId ? { ...m, status: "online" } : m,
      );
      syncAll();
      return {};
    }
    if (target === "machines" && action === "setTailscaleServe") {
      const port = Number(payload.port ?? 443);
      tailscaleState = {
        ...tailscaleState,
        enabled: Boolean(payload.enabled),
        activeUrl: payload.enabled
          ? `https://mac-studio.tail123.ts.net:${port}`
          : null,
      };
      syncAll();
      return {
        ok: true,
        tailscaleServe: tailscaleState,
        routes: [
          {
            kind: "lan",
            url: "http://192.168.1.42:4242",
            label: "LAN",
            reachable: true,
          },
          {
            kind: "tailscale",
            url:
              tailscaleState.activeUrl ??
              "https://mac-studio.tail123.ts.net:443",
            label: "Tailscale",
            reachable: true,
          },
        ],
        preferredUrl: tailscaleState.activeUrl ?? "http://192.168.1.42:4242",
      };
    }
    if (target === "machines" && action === "install") {
      installs.push({
        id: "inst-ssh-1",
        target: String(payload.target ?? "root@gpu-2"),
        stage: "installing",
        startedAt: Date.now(),
        done: true,
        ok: true,
        error: null,
      } as unknown as MachineInstallView);
      syncAll();
      return { id: "inst-ssh-1" };
    }

    if (target === "mcp" && action === "servers") {
      return { path: "~/.eta/mcp.json", servers: mcpFileServers };
    }
    if (target === "mcp" && action === "login") {
      if ((await Storage.getItem("browserLogin")) === "automatic") signInMcp();
      return {
        pendingId: "mcp-pending-linear",
        authorizationUrl: "https://linear.app/oauth/authorize?client_id=eta",
      };
    }
    if (target === "mcp" && action === "completeLogin") {
      signInMcp();
      if ((await Storage.getItem("browserLogin")) === "race")
        throw new Error("No pending login with that id");
      return { ok: true };
    }
    if (target === "mcp" && action === "logout") {
      mcpLiveServers = mcpLiveServers.map((s) =>
        s.server === payload.server
          ? { ...s, auth: "needs_login", state: "needs-auth", toolCount: 0 }
          : s,
      );
      syncAll();
      return {};
    }
    if (target === "mcp" && action === "reconnect") {
      return { ok: true, message: null };
    }

    if (target === "diagnostics" && action === "problems") return problemList;
    if (target === "diagnostics" && action === "logs") {
      const f = payload;
      const filtered = logPage.entries.filter((entry) => {
        if (f.fingerprint && entry.fingerprint !== f.fingerprint) return false;
        if (f.traceId && entry.traceId !== f.traceId) return false;
        if (
          f.search &&
          !entry.message.toLowerCase().includes(String(f.search).toLowerCase())
        ) {
          return false;
        }
        return true;
      });
      return { entries: filtered, more: false };
    }
    if (target === "diagnostics" && action === "sources") {
      return ["llm", "host"];
    }
    if (target === "diagnostics" && action === "runs") return runPage;
    if (target === "diagnostics" && action === "trace") return traceDetail;
    if (target === "diagnostics" && action === "report") {
      return { text: "Eta diagnostics summary v1.4.0" };
    }
    if (target === "diagnostics" && action === "bundleSessions") {
      return [
        {
          sessionId: "sess-abc12345",
          title: "Investigate deploy latency",
          lastRunAt: now - 600_000,
          bytes: 4096,
        },
      ];
    }
    if (target === "diagnostics" && action === "bundleSize") {
      return { bytes: 8192 };
    }
    if (target === "diagnostics" && action === "bundle") {
      return {
        name: "eta-bundle-2026-12-15.txt",
        text: "=== SYSTEM ===\nEta 1.4.0-dev\n=== LOGS ===\n[error] Upstream rate limit\n",
      };
    }
    if (target === "diagnostics" && action === "testExport") {
      return { ok: true };
    }
    if (target === "diagnostics" && action === "setExport") {
      diagSettings = {
        ...diagSettings,
        export: { ...diagSettings.export, ...payload },
      };
      syncAll();
      return diagSettings.export;
    }

    if (target === "data" && action === "check") {
      const res = { ok: true as const, at: Date.now() };
      dataCheck = { ...dataCheck, at: res.at };
      syncAll();
      return res;
    }
    if (target === "data" && action === "backupNow") {
      const next = {
        name: "eta-manual-now.db.zst",
        reason: "manual" as const,
        at: Date.now(),
        version: "1.4.0",
        migration: "0042",
        bytes: 2_100_000,
        check: "ok",
        sameKey: true,
      };
      dataBackups = { ...dataBackups, backups: [next, ...dataBackups.backups] };
      syncAll();
      return { name: next.name };
    }
    if (target === "data" && action === "space") {
      syncAll();
      return dataSpace;
    }

    return {};
  }) as typeof host.call;

  const elementPicker: ElementPickerController = {
    enabled: pickerEnabled,
    hovered: () => undefined,
    bounds: () => null,
    notice: () => undefined,
    copy: () => Promise.resolve(),
    keys: "Cmd+Shift+C",
    enter: () => {},
    leave: () => {},
    set: (v) => pickerEnabled.set(v),
  };

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <ElementPicking.Provider value={elementPicker}>
            <NextSettingsPage
              theme="light"
              onTheme={() => {}}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={true}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion="colorful"
              onUiVersion={() => {}}
              iconVariant="colorful"
              onIconVariant={() => {}}
              onConnect={() => {}}
              onBack={() => {}}
            />
          </ElementPicking.Provider>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Stack5Fixture />);
