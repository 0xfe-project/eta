import type {
  UpgradeCheckView,
  UpgradeStatusView,
} from "@eta/client-contracts";
import type { UpdateProgress } from "nsh/updater";
import type {
  ClientChannel,
  ClientOffer,
} from "../../src/services/client-update";
import type { ClientUpdatePlatform } from "../../src/shared/client-update-notice";
import type { UpdatesClientState } from "../../src/next/pages/settings/section-updates";
import {
  colorScheme,
  mount,
  signal,
  Storage,
  Text,
  UrlScheme,
  View,
} from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { loadAppFonts } from "../../src/components/fonts/app-fonts";
import { NextSettingsPage } from "../../src/next/pages/settings";
import { UpdatesSection } from "../../src/next/pages/settings/section-updates";
import { clientUpdate } from "../../src/services/client-update";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

const baseCheck: UpgradeCheckView = {
  version: "0.9.0",
  latest: null,
  available: false,
  prerelease: false,
  heldOnPrerelease: false,
  blocked: null,
  busy: [],
  upstream: {
    label: "0xfe-project/eta",
    source: "build",
    saved: null,
    fallback: "0xfe-project/eta",
  },
  token: {
    host: "github.com",
    from: null,
    saved: null,
  },
  notes: null,
  error: null,
};

const availableNotes = {
  text: "### Highlights\n- Faster sync across daemons\n- Smoother update confirmation modals",
  url: "https://github.com/0xfe-project/eta/releases/tag/v0.9.1",
};

const runningBase: UpgradeStatusView = {
  id: "u-live",
  state: "running",
  phase: "starting",
  from: "0.9.0",
  to: "0.9.1",
  startedAt: now,
  log: [],
};

const appOfferSample: ClientOffer = {
  kind: "app",
  version: "1.3.0",
  update: {
    version: "1.3.0",
    url: "https://github.com/0xfe-project/eta/releases/download/v1.3.0/eta.dmg",
    canInstall: true,
    shell: false,
  },
};

const flatpakOfferSample: ClientOffer = {
  kind: "app",
  version: "1.3.0",
  update: {
    version: "1.3.0",
    url: "https://github.com/0xfe-project/eta/releases/download/v1.3.0/eta.flatpak",
    canInstall: false,
    shell: false,
  },
};

const androidApkOfferSample: ClientOffer = {
  kind: "app",
  version: "1.3.0",
  update: {
    version: "1.3.0",
    url: "https://github.com/0xfe-project/eta/releases/download/v1.3.0/eta.apk",
    canInstall: false,
    shell: true,
  },
};

const androidPackageOfferSample: ClientOffer = {
  kind: "package",
  version: "1.2.1",
  build: 42,
  notes: "Bug fix package",
};

function makeCheck(scenario: string): UpgradeCheckView {
  switch (scenario) {
    case "available":
      return {
        ...baseCheck,
        latest: "0.9.1",
        available: true,
        notes: availableNotes,
      };
    case "busy":
      return {
        ...baseCheck,
        latest: "0.9.1",
        available: true,
        notes: availableNotes,
        busy: [
          { kind: "task", number: 1, name: "Write release notes" },
          { kind: "routine", name: "Nightly backup" },
        ],
      };
    case "blocked-service":
      return {
        ...baseCheck,
        blocked: "no-service",
      };
    case "blocked-windows-service":
      return {
        ...baseCheck,
        blocked: "no-windows-service",
      };
    case "blocked-source":
      return {
        ...baseCheck,
        blocked: "source",
      };
    case "held-prerelease":
      return {
        ...baseCheck,
        version: "0.9.1-rc.2",
        heldOnPrerelease: true,
      };
    case "custom-upstream":
      return {
        ...baseCheck,
        upstream: {
          label: "custom/eta-fork",
          source: "setting",
          saved: "custom/eta-fork",
          fallback: "0xfe-project/eta",
        },
        token: {
          host: "github.com",
          from: "Settings",
          saved: "github.com",
        },
      };
    case "check-error":
      return {
        ...baseCheck,
        error: "Rate limit exceeded on upstream",
      };
    default:
      return baseCheck;
  }
}

interface FixtureConfig {
  mode: string;
  theme?: "light" | "dark";
  clientUpdatable: boolean;
  clientPlatform: ClientUpdatePlatform;
  clientVersion: string;
  clientDefer: boolean;
  clientOffer: string;
  clientFail: boolean;
  hostStatus: "open" | "reconnecting";
  hostLocal: boolean;
  hostCanCheck: boolean;
  hostDefer: boolean;
  hostFailCheck: boolean;
  hostScenario: string;
  hostProgram: string;
  deferStart: boolean;
  deferPrerelease: boolean;
  hideControls: boolean;
  hostProgress: string;
  clientProgress: string;
}

function Fixture(props: FixtureConfig) {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const themeOverride = signal<"light" | "dark" | undefined>(props.theme);
  const theme = () =>
    themeOverride() ?? (colorScheme() === "dark" ? "dark" : "light");
  const rpcCalls = signal<{ target: string; action: string; args: unknown }[]>(
    [],
  );
  const connectCount = signal(0);
  const clientChecks = signal(0);
  const clientRestarts = signal(0);
  const currentHostScenario = signal(props.hostScenario);

  clientUpdate.offer.set(undefined);
  clientUpdate.failure.set("");
  clientUpdate.ready.set(false);
  clientUpdate.checking.set(false);
  clientUpdate.checked.set(true);

  const clientChannel = signal<ClientChannel>("stable");
  const clientOffer = signal<ClientOffer | undefined>(undefined);
  const clientChecking = signal(false);
  const clientChecked = signal(false);
  const clientProgress = signal<UpdateProgress | undefined>(undefined);
  const clientDownloading = signal(false);
  const clientReady = signal(false);
  const clientRestarting = signal(false);
  const clientFailure = signal("");

  const resolveOffer = (kind: string): ClientOffer | undefined => {
    switch (kind) {
      case "app":
        return appOfferSample;
      case "flatpak":
        return flatpakOfferSample;
      case "apk":
        return androidApkOfferSample;
      case "package":
        return androidPackageOfferSample;
      default:
        return undefined;
    }
  };

  let startAttempt = 0;
  let hostCheckResolvers: (() => void)[] = [];
  let clientCheckResolvers: (() => void)[] = [];
  let prereleaseResolvers: {
    resolve: () => void;
    reject: (e: Error) => void;
  }[] = [];

  const ops = [
    ...(props.hostCanCheck ? ["upgrade.check"] : []),
    "upgrade.start",
    "upgrade.cancel",
    "upgrade.setPrerelease",
    "upgrade.setUpstream",
    "upgrade.setToken",
    ...(props.hostProgram ? ["data.check"] : []),
  ];

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  host.state.update((s) => ({
    ...s,
    status: props.hostStatus,
    ops,
    targets: {
      ...s.targets,
      agents: list([]),
      plugins: list([]),
      machines: list([]),
      providers: { sections: {}, revisions: {}, version: 0 },
      acp: { sections: { machines: {} }, revisions: {}, version: 0 },
      mcp: list([]),
      channels: list([]),
      tasks: {
        sections: { list: [], archived: [] },
        revisions: {},
        version: 0,
      },
      conversations: list([]),
      projects: list([]),
      memory: { sections: {}, revisions: {}, version: 0 },
      ...(props.hostProgram
        ? {
            data: {
              sections: { program: props.hostProgram },
              revisions: {},
              version: 0,
            },
          }
        : {}),
    },
  }));

  host.address.set({
    origin: "http://127.0.0.1:4242",
    local: props.hostLocal,
  });

  host.checkUpgrade = async () => {
    rpcCalls.set([
      ...rpcCalls(),
      { target: "upgrade", action: "check", args: {} },
    ]);
    if (props.hostDefer) {
      await new Promise<void>((resolve) => hostCheckResolvers.push(resolve));
    }
    if (props.hostFailCheck) {
      throw new Error("GitHub did not answer");
    }
    const existing = host.upgradeCheck();
    const base = makeCheck(currentHostScenario());
    host.upgradeCheck.set(
      existing
        ? {
            ...base,
            prerelease: existing.prerelease,
            upstream: existing.upstream,
            token: existing.token,
          }
        : base,
    );
  };

  host.call = (async (target: string, action: string, args: unknown = {}) => {
    rpcCalls.set([...rpcCalls(), { target, action, args }]);
    if (target === "upgrade" && action === "start") {
      if (props.deferStart) {
        const attempt = ++startAttempt;
        return await new Promise<{ id: string }>((resolve, reject) => {
          setTimeout(() => {
            if (attempt === 1) reject(new Error("Upgrade service refused"));
            else resolve({ id: "u-live" });
          }, 150);
        });
      }
      return { id: "u-live" };
    }
    if (target === "upgrade" && action === "setPrerelease") {
      if (props.deferPrerelease) {
        await new Promise<void>((resolve, reject) =>
          prereleaseResolvers.push({ resolve, reject }),
        );
      }
      const next = Boolean((args as { prerelease?: boolean }).prerelease);
      const cur = host.upgradeCheck() ?? makeCheck(currentHostScenario());
      host.upgradeCheck.set({ ...cur, prerelease: next });
      return { prerelease: next };
    }
    if (target === "upgrade" && action === "setUpstream") {
      const upstream = (args as { upstream?: string }).upstream;
      const cur = host.upgradeCheck() ?? makeCheck(currentHostScenario());
      host.upgradeCheck.set({
        ...cur,
        upstream: {
          label: upstream ?? cur.upstream.fallback,
          source: upstream ? "setting" : "build",
          saved: upstream ?? null,
          fallback: cur.upstream.fallback,
        },
      });
      return cur.upstream;
    }
    if (target === "upgrade" && action === "setToken") {
      const token = (args as { token?: string }).token;
      const cur = host.upgradeCheck() ?? makeCheck(currentHostScenario());
      host.upgradeCheck.set({
        ...cur,
        token: {
          host: cur.token.host,
          from: token ? "Settings" : null,
          saved: token ? (cur.token.host ?? "github.com") : null,
        },
      });
      return { saved: token ? "github.com" : null };
    }
    if (target === "upgrade" && action === "cancel") {
      return { cancelled: true };
    }
    return {};
  }) as typeof host.call;

  const injectedClient: UpdatesClientState = {
    channel: clientChannel,
    offer: clientOffer,
    checking: clientChecking,
    checked: clientChecked,
    progress: clientProgress,
    percentage: () => {
      const p = clientProgress();
      return p?.total
        ? Math.min(100, Math.round((100 * p.received) / p.total))
        : undefined;
    },
    downloading: clientDownloading,
    ready: clientReady,
    restarting: clientRestarting,
    failure: clientFailure,
    busy: () => clientChecking() || clientDownloading() || clientRestarting(),
    check: async () => {
      clientChecks.set(clientChecks() + 1);
      clientChecking.set(true);
      clientFailure.set("");
      try {
        if (props.clientDefer) {
          await new Promise<void>((resolve) =>
            clientCheckResolvers.push(resolve),
          );
        }
        if (props.clientFail) {
          throw new Error("Client update server unreachable");
        }
        const nextOffer = resolveOffer(props.clientOffer);
        clientOffer.set(nextOffer);
        clientChecked.set(true);
      } catch (err) {
        clientFailure.set(err instanceof Error ? err.message : String(err));
      } finally {
        clientChecking.set(false);
      }
    },
    download: async () => {
      const current = clientOffer();
      if (!current) return;
      clientFailure.set("");
      clientDownloading.set(true);
      clientProgress.set({ received: 45_000_000, total: 100_000_000 });
    },
    restart: async () => {
      clientRestarts.set(clientRestarts() + 1);
      clientRestarting.set(true);
    },
    changeChannel: (next) => {
      if (next === clientChannel()) return;
      clientChannel.set(next);
      if (!clientReady()) {
        clientOffer.set(undefined);
        clientChecked.set(false);
        void injectedClient.check();
      }
    },
  };

  if (props.hostProgress === "downloading") {
    host.upgrade.set({
      ...runningBase,
      phase: "downloading",
      download: { received: 243_500_000, total: 391_600_000 },
    });
  } else if (props.hostProgress === "waiting") {
    host.upgrade.set({
      ...runningBase,
      phase: "waiting",
      busy: [{ kind: "task", number: 7, name: "Deploy build" }],
    });
  }

  if (props.clientProgress === "downloading") {
    clientOffer.set(appOfferSample);
    clientChecked.set(true);
    clientDownloading.set(true);
    clientProgress.set({ received: 48_200_000, total: 100_000_000 });
  }

  if (props.mode === "page" && !props.hostDefer) {
    host.upgradeCheck.set(makeCheck(currentHostScenario()));
  }

  const ctrlBtn = (testID: string, label: string, onPress: () => void) => (
    <View
      testID={testID}
      role="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: "#cccccc",
      }}
    >
      <Text>{label}</Text>
    </View>
  );

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={() => palette(theme())}>
          <View style={{ flex: 1, backgroundColor: palette(theme()).canvas }}>
            <If when={!props.hideControls}>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: 8,
                }}
              >
                {ctrlBtn("ctrl-answer-host", "Answer host", () => {
                  const listToResolve = [...hostCheckResolvers];
                  hostCheckResolvers = [];
                  for (const r of listToResolve) r();
                })}
                {ctrlBtn("ctrl-answer-client", "Answer client", () => {
                  const listToResolve = [...clientCheckResolvers];
                  clientCheckResolvers = [];
                  for (const r of listToResolve) r();
                })}
                {ctrlBtn("ctrl-resolve-pre", "Resolve prerelease", () => {
                  const next = prereleaseResolvers.shift();
                  if (next) next.resolve();
                })}
                {ctrlBtn("ctrl-fail-pre", "Fail prerelease", () => {
                  const next = prereleaseResolvers.shift();
                  if (next) next.reject(new Error("Channel change rejected"));
                })}
                {ctrlBtn("ctrl-host-downloading", "Host downloading", () =>
                  host.upgrade.set({
                    ...runningBase,
                    phase: "downloading",
                    download: { received: 243_500_000, total: 391_600_000 },
                  }),
                )}
                {ctrlBtn("ctrl-host-waiting", "Host waiting", () =>
                  host.upgrade.set({
                    ...runningBase,
                    phase: "waiting",
                    busy: [{ kind: "task", number: 7, name: "Deploy build" }],
                  }),
                )}
                {ctrlBtn("ctrl-host-failed", "Host failed", () =>
                  host.upgrade.set({
                    id: "u-fail",
                    state: "failed",
                    phase: "downloading",
                    from: "0.9.0",
                    to: "0.9.5",
                    startedAt: now,
                    finishedAt: now,
                    error: "Checksum mismatch",
                    log: [],
                  }),
                )}
                {ctrlBtn("ctrl-host-rolled-back", "Host rolled back", () =>
                  host.upgrade.set({
                    id: "u-rb",
                    state: "rolled-back",
                    phase: "rolling-back",
                    from: "0.9.0",
                    to: "0.9.1",
                    startedAt: now,
                    finishedAt: now,
                    error: "New binary exited early",
                    log: [],
                  }),
                )}
                {ctrlBtn("ctrl-host-done", "Host done", () =>
                  host.upgrade.set({
                    id: "u-done",
                    state: "done",
                    phase: "verifying",
                    from: "0.9.0",
                    to: "0.9.1",
                    startedAt: now,
                    finishedAt: now,
                    log: [],
                  }),
                )}
                {ctrlBtn("ctrl-client-ready", "Client ready", () => {
                  clientDownloading.set(false);
                  clientProgress.set(undefined);
                  clientReady.set(true);
                })}
                {ctrlBtn("ctrl-client-fail", "Client fail", () => {
                  clientDownloading.set(false);
                  clientProgress.set(undefined);
                  clientFailure.set("Download checksum invalid");
                })}
                {ctrlBtn(
                  "ctrl-set-page-client-offer",
                  "Page client offer",
                  () => {
                    clientOffer.set(appOfferSample);
                  },
                )}
                {ctrlBtn("ctrl-set-page-host-clear", "Page host clear", () => {
                  host.upgradeCheck.set(baseCheck);
                })}
                {ctrlBtn("ctrl-toggle-theme", "Toggle theme", () => {
                  themeOverride.set(theme() === "light" ? "dark" : "light");
                })}
                <Text testID="rpc-log">{`rpc:${JSON.stringify(rpcCalls())}`}</Text>
                <Text testID="connect-count">{`connect:${connectCount()}`}</Text>
                <Text testID="client-checks">{`clientChecks:${clientChecks()}`}</Text>
                <Text testID="client-restarts">{`clientRestarts:${clientRestarts()}`}</Text>
              </View>
            </If>
            <If
              when={props.mode === "page"}
              else={
                <View style={{ flex: 1, padding: 24, maxWidth: 744 }}>
                  <UpdatesSection
                    onConnect={() => connectCount.set(connectCount() + 1)}
                    clientUpdateState={injectedClient}
                    clientUpdatable={props.clientUpdatable}
                    clientPlatform={props.clientPlatform}
                    clientVersion={props.clientVersion}
                  />
                </View>
              }
            >
              <NextSettingsPage
                initialSection="updates"
                theme={theme()}
                onTheme={(mode) =>
                  themeOverride.set(mode === "dark" ? "dark" : "light")
                }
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
                updatesOverride={{
                  clientUpdateState: injectedClient,
                  clientUpdatable: props.clientUpdatable,
                  clientPlatform: props.clientPlatform,
                  clientVersion: props.clientVersion,
                }}
                onConnect={() => connectCount.set(connectCount() + 1)}
                onBack={() => {}}
              />
            </If>
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

function readUrlParams(): URLSearchParams {
  try {
    const raw = UrlScheme.url();
    if (raw) return new URL(raw).searchParams;
  } catch {
    // Ignore when URL scheme is unavailable in headless tests.
  }
  return new URLSearchParams();
}

const params = readUrlParams();

function readOpt(key: string, storageVal: string | null): string | null {
  return params.get(key) ?? storageVal;
}

void Promise.all([
  loadAppFonts().catch(() => {}),
  Storage.getItem("mode"),
  Storage.getItem("theme"),
  Storage.getItem("clientUpdatable"),
  Storage.getItem("clientPlatform"),
  Storage.getItem("clientVersion"),
  Storage.getItem("clientDefer"),
  Storage.getItem("clientOffer"),
  Storage.getItem("clientFail"),
  Storage.getItem("hostStatus"),
  Storage.getItem("hostLocal"),
  Storage.getItem("hostCanCheck"),
  Storage.getItem("hostDefer"),
  Storage.getItem("hostFailCheck"),
  Storage.getItem("hostScenario"),
  Storage.getItem("hostProgram"),
  Storage.getItem("deferStart"),
  Storage.getItem("deferPrerelease"),
  Storage.getItem("hideControls"),
  Storage.getItem("hostProgress"),
  Storage.getItem("clientProgress"),
]).then(
  ([
    _fonts,
    mode,
    theme,
    cUpdatable,
    cPlatform,
    cVersion,
    cDefer,
    cOffer,
    cFail,
    hStatus,
    hLocal,
    hCanCheck,
    hDefer,
    hFailCheck,
    hScenario,
    hProgram,
    dStart,
    dPrerelease,
    hideControls,
    hostProgress,
    clientProgress,
  ]) => {
    const plat = readOpt("clientPlatform", cPlatform);
    const themeChoice = readOpt("theme", theme);
    mount(() => (
      <Fixture
        mode={readOpt("mode", mode) ?? "section"}
        theme={
          themeChoice === "dark"
            ? "dark"
            : themeChoice === "light"
              ? "light"
              : undefined
        }
        clientUpdatable={readOpt("clientUpdatable", cUpdatable) !== "false"}
        clientPlatform={
          plat === "none"
            ? undefined
            : ((plat ?? "desktop") as ClientUpdatePlatform)
        }
        clientVersion={readOpt("clientVersion", cVersion) ?? "1.2.0"}
        clientDefer={readOpt("clientDefer", cDefer) === "true"}
        clientOffer={readOpt("clientOffer", cOffer) ?? "none"}
        clientFail={readOpt("clientFail", cFail) === "true"}
        hostStatus={
          readOpt("hostStatus", hStatus) === "reconnecting"
            ? "reconnecting"
            : "open"
        }
        hostLocal={readOpt("hostLocal", hLocal) !== "false"}
        hostCanCheck={readOpt("hostCanCheck", hCanCheck) !== "false"}
        hostDefer={readOpt("hostDefer", hDefer) === "true"}
        hostFailCheck={readOpt("hostFailCheck", hFailCheck) === "true"}
        hostScenario={readOpt("hostScenario", hScenario) ?? "uptodate"}
        hostProgram={readOpt("hostProgram", hProgram) ?? ""}
        deferStart={readOpt("deferStart", dStart) === "true"}
        deferPrerelease={readOpt("deferPrerelease", dPrerelease) === "true"}
        hideControls={readOpt("hideControls", hideControls) === "true"}
        hostProgress={readOpt("hostProgress", hostProgress) ?? ""}
        clientProgress={readOpt("clientProgress", clientProgress) ?? ""}
      />
    ));
  },
);
