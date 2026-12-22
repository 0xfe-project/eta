import type {
  UpgradeBusy,
  UpgradePhase,
  UpgradeStatusView,
} from "@eta/client-contracts";
import type { UpdateProgress } from "nsh/updater";
import type {
  ClientChannel,
  ClientOffer,
} from "../../../services/client-update";
import type { ClientUpdatePlatform } from "../../../shared/client-update-notice";
import {
  appInfo,
  cleanup,
  Clipboard,
  effect,
  platform,
  signal,
  untracked,
  View,
} from "nsh";
import { uiText } from "../../../i18n";
import {
  clientPlatform,
  clientUpdatable,
  clientUpdate,
  clientVersion,
} from "../../../services/client-update";
import { useHost } from "../../../services/host";
import { openExternalLink } from "../../../shared/browsers";
import {
  clientUpdateActionLabel,
  pressClientUpdateAction,
} from "../../../shared/client-update-notice";
import { useHostUpdate } from "../../../shared/host-update";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { border, icon, radius, space, weight } from "../../../shared/tokens";
import {
  downloadPercent,
  megabytes,
  resultLabel,
  resultNotice,
  resultTone,
  stepNames,
  stepOf,
} from "../../../shared/update-progress";
import {
  KubaiIcon,
  Modal,
  NextMarkdown,
  NextSpinner,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";
import {
  SetButton,
  SetFormField,
  SetInput,
  SetPill,
  SetProgressBar,
  SetRow,
  SetSection,
  SetStatusBanner,
} from "./settings-primitives";

const confirmModalWidth = 460;
const sourceModalWidth = 480;
const hintMaxWidth = 560;
/** How long Copy reads "Copied" after a press. */
const copiedResetMs = 2500;
const isDesktopPlatform = ["macos", "linux", "windows"].includes(platform.os);
const totalUpgradeSteps = stepNames.length - 1;

const phaseName = {
  starting: "updatePreparing",
  downloading: "updateDownloading",
  waiting: "updateWaiting",
  stopping: "updateStopping",
  "backing-up": "updateBackingUp",
  restarting: "updateRestarting",
  verifying: "updateVerifying",
  "rolling-back": "restoringThePreviousVersion",
} as const satisfies Record<UpgradePhase, Parameters<typeof uiText>[0]>;

const blockedExplanation = {
  source: "updateCheckout",
  "no-service": "updateNeedsService",
  "no-windows-service": "updateNeedsWindowsService",
  "other-file": "updateDifferentBinary",
} as const;

export interface UpdatesClientState {
  channel: () => ClientChannel;
  offer: () => ClientOffer | undefined;
  checking: () => boolean;
  checked: () => boolean;
  progress: () => UpdateProgress | undefined;
  percentage: () => number | undefined;
  downloading: () => boolean;
  ready: () => boolean;
  restarting: () => boolean;
  failure: () => string;
  busy: () => boolean;
  check: () => Promise<void>;
  download: () => Promise<void>;
  restart: () => Promise<void>;
  changeChannel: (next: ClientChannel) => void;
}

export interface UpdatesSectionProps {
  onConnect: () => void;
  clientUpdateState?: UpdatesClientState;
  clientUpdatable?: boolean;
  clientPlatform?: ClientUpdatePlatform;
  clientVersion?: string;
}

function busyItemLabels(work: readonly UpgradeBusy[]) {
  return [
    ...new Set(
      work.map(({ name, number, kind }) =>
        kind === "task"
          ? uiText("busyTaskUpdate", {
              number: number === undefined ? "" : ` #${number}`,
              name,
            })
          : uiText(
              kind === "routine" ? "busyRoutineUpdate" : "busyReplyUpdate",
              { name },
            ),
      ),
    ),
  ];
}

function HostBusyList(props: {
  work: readonly UpgradeBusy[];
  label: string;
  testID?: string;
}) {
  return (
    <If when={props.work.length > 0}>
      <View testID={props.testID} style={{ gap: space[4] }}>
        <NextText variant="small" tone="ink" weight={weight.medium}>
          {props.label}
        </NextText>
        <View style={{ gap: space[2], paddingLeft: space[12] }}>
          <Each of={busyItemLabels(props.work)} key={(label) => label}>
            {(label) => (
              <NextText variant="small" tone="muted">
                {`• ${label()}`}
              </NextText>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}

/** How to set up the Windows service, on the Host's own computer. */
function WindowsServiceSetup(props: { command: string }) {
  const c = colors();
  const host = useHost();
  const el = () => nextElevation(c());
  const copied = signal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));

  async function copy() {
    await Clipboard.writeText(props.command);
    copied.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => copied.set(false), copiedResetMs);
  }

  return (
    <View
      testID="next-updates-windows-service"
      style={{ gap: space[8], paddingTop: space[4] }}
    >
      <NextText variant="small" tone="mutedInk">
        {uiText("updateWindowsServiceRun")}
      </NextText>
      <View
        style={{
          ...row,
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: space[12],
          backgroundColor: el().card,
          borderWidth: border.hair,
          borderColor: c().border,
          borderRadius: radius.md,
        }}
      >
        <NextText
          variant="small"
          mono
          style={{ flex: 1, minWidth: 0, userSelect: "text" }}
        >
          {props.command}
        </NextText>
        <SetButton
          testID="next-updates-windows-service-copy"
          label={copied() ? uiText("copied") : uiText("copy")}
          icon={copied() ? "check" : "copy"}
          tone="quiet"
          onPress={() => void host.action(copy)}
        />
      </View>
      <NextText variant="small" tone="mutedInk">
        {uiText("updateWindowsServicePassword")}
      </NextText>
      <NextText variant="small" tone="mutedInk">
        {uiText("updateWindowsServiceHandOver")}
      </NextText>
    </View>
  );
}

function mapResultTone(
  tone: ReturnType<typeof resultTone>,
): "green" | "warning" | "red" | "muted" {
  return tone === "faint" ? "muted" : tone;
}

function hostPhaseDescription(
  phase: UpgradePhase,
  now: UpgradeStatusView | undefined,
  starting: boolean,
): string {
  if (starting || phase === "starting") return uiText("updateStartingDetail");
  if (phase === "downloading") {
    const download = now?.download;
    if (!download) return uiText("updateStartingDetail");
    return download.total
      ? uiText("updateDownloadedOf", {
          received: megabytes(download.received),
          total: megabytes(download.total),
        })
      : uiText("updateDownloadedSome", {
          received: megabytes(download.received),
        });
  }
  switch (phase) {
    case "waiting":
      return uiText("updateWaitingDetail");
    case "stopping":
      return uiText("updateStepStopping");
    case "backing-up":
      return uiText("updateStepBackingUp");
    case "restarting":
      return uiText("updateRestarting");
    case "verifying":
      return uiText("updateVerifying");
    case "rolling-back":
      return uiText("updateStepRestoring", { version: now?.from ?? "" });
    default:
      return uiText("updateStartingDetail");
  }
}

export function UpdatesSection(props: UpdatesSectionProps) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const update = useHostUpdate({ closeConfirmImmediately: false });
  const {
    check,
    status,
    pending,
    error,
    checkedAt,
    advanced,
    notes,
    confirm,
    editor,
    draft,
    connected,
    active,
    editable,
    channelEditable,
    unavailable,
    canRead,
    result,
    starting,
    updateNow,
    version,
    offer,
    canUpdate,
    windowsServiceCommand,
    token,
    source,
    refresh,
    save,
    request,
    edit,
    closeEditor,
  } = update;

  const app = props.clientUpdateState ?? clientUpdate;
  const isClientUpdatable = () => props.clientUpdatable ?? clientUpdatable;
  const platformKind = () => props.clientPlatform ?? clientPlatform;
  const appVersion = () =>
    props.clientVersion ?? clientVersion() ?? appInfo().version ?? "dev";

  const clientCheckedAt = signal(0);
  const nowClock = signal(Date.now());
  const clientConfirm = signal(false);
  const startingForce = signal<boolean | undefined>(undefined);
  const hostChannelOptimistic = signal<"stable" | "pre" | undefined>(undefined);
  const editorAction = signal<"save" | "reset" | undefined>(undefined);

  const clockTimer = setInterval(() => nowClock.set(Date.now()), 30_000);
  cleanup(() => clearInterval(clockTimer));

  const hostCanCheck = () =>
    canRead() && (!pending() || pending() === "check") && !active();
  const appCanCheck = () =>
    isClientUpdatable() &&
    !app.downloading() &&
    !app.restarting() &&
    !app.ready();
  const isCheckingAny = () => pending() === "check" || app.checking();

  async function runClientCheck() {
    if (!appCanCheck() || app.checking()) return;
    await app.check();
    if (app.checked()) {
      const now = Date.now();
      clientCheckedAt.set(now);
      nowClock.set(now);
    }
  }

  function checkBoth() {
    if (hostCanCheck()) void refresh();
    if (appCanCheck()) void runClientCheck();
  }

  // Host auto-checks via `useHostUpdate`; auto-check Client on page open too.
  if (appCanCheck()) void runClientCheck();

  const lastCheckedAt = () => Math.max(checkedAt(), clientCheckedAt());
  const lastCheckedLabel = () => {
    const at = lastCheckedAt();
    if (!at) return "";
    const minutes = Math.floor(Math.max(0, nowClock() - at) / 60_000);
    if (minutes < 1) return uiText("updateCheckedJustNow");
    if (minutes < 60) return uiText("updateCheckedMinutes", { minutes });
    return uiText("updateCheckedHours", { hours: Math.floor(minutes / 60) });
  };

  const desktopTitle = () => {
    const address = host.address();
    if (address?.local) return uiText("updateLocalHost");
    return isDesktopPlatform && address
      ? `eta host · ${address.origin}`
      : uiText("updateServerHost");
  };

  const hostPercent = () => downloadPercent(status()?.download);
  const hostChecking = () =>
    (pending() === "check" &&
      !active() &&
      !starting() &&
      (result()?.state ?? "done") === "done") ||
    (!unavailable() && !check() && !error());

  const hostStatusPill = (): {
    tone: "blue" | "green" | "warning" | "red" | "muted";
    label: string;
    busy: boolean;
  } => {
    if (starting()) {
      return { tone: "blue", label: uiText("updateStarting"), busy: true };
    }
    if (active()) {
      const now = status()!;
      if (now.phase === "downloading" && hostPercent() !== undefined) {
        return {
          tone: "blue",
          label: uiText("updateDownloadingPercent", { percent: hostPercent() }),
          busy: true,
        };
      }
      return {
        tone: now.phase === "rolling-back" ? "warning" : "blue",
        label: uiText(phaseName[now.phase]),
        busy: true,
      };
    }
    if (hostChecking()) {
      return { tone: "blue", label: uiText("updateChecking"), busy: true };
    }
    const ended = result();
    if (ended && ended.state !== "done") {
      return {
        tone: mapResultTone(resultTone(ended)),
        label: resultLabel(ended),
        busy: false,
      };
    }
    const reason = unavailable();
    if (reason) return { tone: "muted", label: reason, busy: false };
    if (error() || check()?.error) {
      return { tone: "red", label: uiText("updateCheckFailed"), busy: false };
    }
    if (offer()) {
      return { tone: "warning", label: uiText("updateAvailable"), busy: false };
    }
    if (check()?.heldOnPrerelease) {
      return {
        tone: "warning",
        label: uiText("updatePreRelease"),
        busy: false,
      };
    }
    if (check()?.blocked) {
      return { tone: "warning", label: uiText("updateManual"), busy: false };
    }
    return { tone: "green", label: uiText("updateUpToDate"), busy: false };
  };

  const hostVersionDescription = () => {
    const current = version();
    if (active() && status()?.to && current) {
      return `${current} → ${status()!.to}`;
    }
    if (offer() && current && check()?.latest) {
      return `${current} → ${check()!.latest}`;
    }
    return current ?? (host.state().build || "—");
  };

  const hostOfferLabel = () => {
    const latest = check()?.latest ?? "";
    const ended = result();
    if (ended?.state === "rolled-back" && ended.to === latest) {
      return uiText("updateTryVersionAgain", { version: latest });
    }
    if (ended?.state === "failed" || ended?.state === "lost") {
      return uiText("updateTryAgain");
    }
    return uiText("updateToVersion", { version: latest });
  };

  const currentPhase = (): UpgradePhase =>
    starting() ? "starting" : (status()?.phase ?? "starting");
  const canCancelHost = () =>
    host.can("upgrade.cancel") &&
    ["starting", "downloading", "waiting"].includes(status()?.phase ?? "");
  const waitingOnWork = () =>
    status()?.phase === "waiting" && (status()?.busy?.length ?? 0) > 0;
  const hostBarPercent = () => {
    const phase = currentPhase();
    if (phase === "downloading") return hostPercent();
    if (
      phase === "stopping" ||
      phase === "backing-up" ||
      phase === "restarting" ||
      phase === "verifying"
    ) {
      return Math.round((stepOf[phase] / totalUpgradeSteps) * 100);
    }
    return undefined;
  };

  const note = () => check()?.notes ?? undefined;

  const clientTitle = () =>
    platformKind() === "android"
      ? uiText("androidAppHere")
      : platformKind() === "flatpak"
        ? uiText("flatpakAppHere")
        : uiText("desktopAppHere");

  const clientStatusPill = (): {
    tone: "blue" | "green" | "warning" | "red" | "muted";
    label: string;
    busy: boolean;
  } => {
    if (!isClientUpdatable()) {
      return {
        tone: "muted",
        label: uiText("updateNotUpdatable"),
        busy: false,
      };
    }
    if (app.restarting()) {
      return { tone: "blue", label: uiText("restarting"), busy: true };
    }
    if (app.downloading()) {
      const pct = app.percentage();
      return {
        tone: "blue",
        label:
          pct === undefined
            ? uiText("downloading")
            : uiText("downloadingWithCount", { percentage: pct }),
        busy: true,
      };
    }
    if (app.checking()) {
      return { tone: "blue", label: uiText("updateChecking"), busy: true };
    }
    if (app.ready() && app.offer()) {
      return { tone: "green", label: uiText("updateReadyStatus"), busy: false };
    }
    if (app.offer()) {
      return { tone: "warning", label: uiText("updateAvailable"), busy: false };
    }
    if (app.failure()) {
      return { tone: "red", label: uiText("updateCheckFailed"), busy: false };
    }
    if (app.checked()) {
      return { tone: "green", label: uiText("updateUpToDate"), busy: false };
    }
    return {
      tone: "muted",
      label: uiText("updateClientNotChecked"),
      busy: false,
    };
  };

  const clientVersionDescription = () =>
    app.offer() ? `${appVersion()} → ${app.offer()!.version}` : appVersion();

  const clientProgressDetail = () => {
    if (app.restarting()) return uiText("restarting");
    const dl = app.progress();
    if (!dl) return uiText("downloading");
    if (dl.total && dl.total > 0) {
      return uiText("updateClientDownloadedOf", {
        received: megabytes(dl.received),
        total: megabytes(dl.total),
      });
    }
    return uiText("updateClientDownloadedSome", {
      received: megabytes(dl.received),
    });
  };

  // Channel controls
  const showHostChannel = () =>
    connected() && host.can("upgrade.setPrerelease");
  const showClientChannel = () => isClientUpdatable();
  const hostChannelServerValue = (): "stable" | "pre" =>
    check()?.prerelease ? "pre" : "stable";
  const hostChannelValue = () =>
    hostChannelOptimistic() ?? hostChannelServerValue();

  effect(() => {
    if (hostChannelOptimistic() === hostChannelServerValue()) {
      hostChannelOptimistic.set(undefined);
    }
  });

  async function selectHostChannel(next: "stable" | "pre") {
    if (!channelEditable() || next === hostChannelValue()) return;
    const previous = hostChannelOptimistic();
    hostChannelOptimistic.set(next);
    const saved = await save("setPrerelease", { prerelease: next === "pre" });
    if (!saved) hostChannelOptimistic.set(previous);
  }

  const hostChannelSaving = () =>
    pending() === "setPrerelease" ||
    (hostChannelOptimistic() !== undefined && pending() === "check");

  // Advanced source settings
  const advancedOpen = () =>
    advanced() ??
    ((Boolean(source()) && source()!.source !== "build") ||
      Boolean(check()?.error));
  const sourceKind = () =>
    source()?.source === "env"
      ? uiText("updateEnvironment")
      : source()?.source === "setting"
        ? uiText("updateSettingsSource")
        : uiText("updateDefaultSource");
  const sourceDetail = () => {
    const upstream = source();
    return upstream
      ? `${upstream.label} · ${sourceKind()}`
      : error() || uiText("updateChecking");
  };
  const tokenKind = () =>
    token()?.from === "Settings"
      ? uiText("updateTokenSaved")
      : token()?.from === "gh"
        ? "GitHub CLI"
        : (token()?.from ?? uiText("updateNoToken"));
  const tokenHint = () => {
    const credential = token();
    if (!credential?.saved || credential.from === "Settings") {
      return uiText("updatePrivateTokenHint");
    }
    return credential.saved !== credential.host
      ? uiText("updateTokenOtherHost", { host: credential.saved })
      : uiText("updateTokenPriority", {
          source: credential.from ?? uiText("updateTokenEnvironment"),
        });
  };

  // Modals helpers
  const localHost = () => Boolean(host.address()?.local);
  const hostUpdating = () => localHost() && status()?.state === "running";

  effect(() => {
    if (
      clientConfirm() &&
      localHost() &&
      host.state().status === "open" &&
      host.can("upgrade.check")
    ) {
      untracked(() => {
        void host.checkUpgrade().catch(() => {});
      });
    }
  });

  function closeConfirmHost() {
    if (pending()) return;
    confirm.set(false);
    error.set("");
    startingForce.set(undefined);
  }

  async function submitHostUpgrade(force: boolean) {
    if (!canUpdate() || pending()) return;
    startingForce.set(force);
    try {
      await request("start", { force });
    } finally {
      startingForce.set(undefined);
    }
  }

  async function submitEditor(mode: "upstream" | "token", reset: boolean) {
    editorAction.set(reset ? "reset" : "save");
    try {
      if (mode === "upstream") {
        await save("setUpstream", reset ? {} : { upstream: draft().trim() });
      } else {
        await save("setToken", reset ? {} : { token: draft().trim() });
      }
    } finally {
      editorAction.set(undefined);
    }
  }

  return (
    <View testID="next-settings-updates" style={{ gap: space[24] }}>
      {/* Page-level Check Header (outside individual version rows) */}
      <View
        testID="next-updates-header"
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[12],
          paddingHorizontal: space[2],
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <If
            when={isCheckingAny()}
            else={
              <If when={lastCheckedAt() > 0}>
                <NextText variant="small" tone="muted">
                  {lastCheckedLabel()}
                </NextText>
              </If>
            }
          >
            <View style={{ ...row, gap: space[8] }}>
              <NextSpinner size={icon.sm} tone="muted" />
              <NextText variant="small" tone="muted">
                {uiText("updateChecking")}
              </NextText>
            </View>
          </If>
        </View>
        <SetButton
          testID="next-updates-check-btn"
          icon="refresh"
          busy={isCheckingAny()}
          disabled={!hostCanCheck() && !appCanCheck()}
          label={
            lastCheckedAt() > 0 || app.checked()
              ? uiText("checkAgain")
              : uiText("checkForUpdates")
          }
          onPress={checkBoth}
        />
      </View>

      {/* Card 1: Versions & Updates */}
      <SetSection
        searchRowId="updates-version"
        testID="next-updates-versions"
        title={uiText("updateVersionsSection")}
      >
        {/* Host Row */}
        <SetRow
          testID="next-updates-host-row"
          title={desktopTitle()}
          titleBadge={
            <SetPill
              testID="next-updates-host-status"
              tone={hostStatusPill().tone}
              label={hostStatusPill().label}
              busy={hostStatusPill().busy}
            />
          }
          description={hostVersionDescription()}
          descriptionMono
          trailing={
            <If
              when={active() || starting()}
              else={
                <If
                  when={!unavailable() && offer()}
                  else={
                    <If when={unavailable()}>
                      <SetButton
                        testID="next-updates-connect-btn"
                        label={
                          !connected()
                            ? uiText("connectHost")
                            : uiText("changeHost")
                        }
                        onPress={props.onConnect}
                      />
                    </If>
                  }
                >
                  <SetButton
                    testID="next-updates-install-host-btn"
                    label={hostOfferLabel()}
                    tone="primary"
                    disabled={!canUpdate()}
                    onPress={() => {
                      error.set("");
                      confirm.set(true);
                    }}
                  />
                </If>
              }
            >
              <View style={{ ...row, gap: space[8] }}>
                <If when={waitingOnWork() && host.can("upgrade.start")}>
                  <SetButton
                    testID="next-updates-host-force-btn"
                    label={uiText("updateNow")}
                    tone="primary"
                    busy={pending() === "start"}
                    disabled={!connected() || Boolean(pending())}
                    onPress={() => void updateNow()}
                  />
                </If>
                <If when={starting() || canCancelHost()}>
                  <SetButton
                    testID="next-updates-host-cancel-btn"
                    label={uiText("cancelUpdate")}
                    tone="secondary"
                    busy={pending() === "cancel"}
                    disabled={!connected() || Boolean(pending()) || starting()}
                    onPress={() => void request("cancel", {})}
                  />
                </If>
              </View>
            </If>
          }
        />

        {/* Host Release Notes Disclosure */}
        <If
          when={
            offer() && note() && !active() && !starting() ? note() : undefined
          }
        >
          {(release) => (
            <View
              style={{
                borderTopWidth: border.hair,
                borderColor: c().border,
                paddingHorizontal: space[16],
                paddingVertical: space[12],
                gap: space[8],
              }}
            >
              <View
                testID="next-updates-release-notes-toggle"
                role="button"
                accessibilityLabel={uiText("whatsNew")}
                accessibilityState={{ expanded: notes() }}
                onPress={() => notes.set(!notes())}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[8],
                  paddingVertical: space[2],
                  borderRadius: radius.sm,
                  cursor: "pointer",
                }}
              >
                <View style={{ ...row, gap: space[8] }}>
                  <KubaiIcon name="file" sm tone="muted" />
                  <NextText variant="small" tone="ink" weight={weight.medium}>
                    {uiText("whatsNew")}
                  </NextText>
                </View>
                <KubaiIcon name={notes() ? "down" : "right"} sm tone="muted" />
              </View>
              <If when={notes()}>
                <View
                  testID="next-updates-release-notes-body"
                  style={{ gap: space[12], paddingTop: space[4] }}
                >
                  <NextMarkdown
                    text={{ text: release().text }}
                    label={uiText("releaseNotes")}
                    variant="small"
                  />
                  <If when={release().url}>
                    {(url) => (
                      <View style={{ alignSelf: "flex-start" }}>
                        <SetButton
                          testID="next-updates-full-notes-btn"
                          icon="external"
                          tone="quiet"
                          label={uiText("readFullReleaseNotes")}
                          onPress={() =>
                            void host.action(() => openExternalLink(url()))
                          }
                        />
                      </View>
                    )}
                  </If>
                </View>
              </If>
            </View>
          )}
        </If>

        {/* Host Live 5-Step Progress Panel */}
        <If when={active() || starting()}>
          <View
            testID="next-updates-host-progress"
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              backgroundColor: el().recessed,
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              gap: space[12],
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <NextText variant="small" tone="mutedInk" style={{ flex: 1 }}>
                {hostPhaseDescription(currentPhase(), status(), starting())}
              </NextText>
              <If
                when={
                  currentPhase() === "downloading" &&
                  hostPercent() !== undefined
                }
              >
                <NextText variant="small" tone="mutedInk" mono tabular>
                  {`${hostPercent()}%`}
                </NextText>
              </If>
            </View>
            <SetProgressBar
              testID="next-updates-host-progress-bar"
              percent={hostBarPercent()}
              tone={currentPhase() === "rolling-back" ? "warning" : "blue"}
              label={uiText("downloadProgress")}
            />
            <View
              testID="next-updates-host-steps"
              style={{ ...row, gap: space[4] }}
            >
              <Each of={[...stepNames]} key={(name) => name}>
                {(name, index) => {
                  const currentStep = () => stepOf[currentPhase()];
                  const stepState = () =>
                    index() < currentStep()
                      ? "done"
                      : index() === currentStep()
                        ? "current"
                        : "todo";
                  const fillWidth = (): `${number}%` => {
                    if (
                      stepState() === "current" &&
                      index() === 0 &&
                      hostPercent() !== undefined
                    ) {
                      return `${Math.max(4, hostPercent()!)}%`;
                    }
                    return stepState() === "todo" ? "0%" : "100%";
                  };
                  const stepColor = () =>
                    stepState() === "done"
                      ? c().green
                      : currentPhase() === "rolling-back"
                        ? c().warning
                        : c().blue;
                  return (
                    <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                      <View
                        style={{
                          height: space[4],
                          borderRadius: radius.pill,
                          backgroundColor: c().border,
                          overflow: "hidden",
                          flexDirection: "row",
                        }}
                      >
                        <View
                          style={{
                            height: space[4],
                            width: fillWidth(),
                            borderRadius: radius.pill,
                            backgroundColor: stepColor(),
                          }}
                        />
                      </View>
                      <NextText
                        variant="caption"
                        lines={1}
                        tone={
                          stepState() === "current"
                            ? "ink"
                            : stepState() === "done"
                              ? "mutedInk"
                              : "faint"
                        }
                        weight={
                          stepState() === "current"
                            ? weight.medium
                            : weight.regular
                        }
                      >
                        {uiText(name())}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>
            <If when={currentPhase() === "waiting"}>
              <HostBusyList
                testID="next-updates-host-waiting-busy"
                work={status()?.busy ?? []}
                label={uiText("waitingFor")}
              />
            </If>
          </View>
        </If>

        {/* Host Result / Error / Blocked Inline Banners */}
        <If
          when={
            !active() && !starting() && result()?.state !== "done"
              ? result()
              : undefined
          }
        >
          {(ended) => (
            <View
              style={{
                borderTopWidth: border.hair,
                borderColor: c().border,
                paddingHorizontal: space[16],
                paddingVertical: space[12],
              }}
            >
              <SetStatusBanner
                testID="next-updates-host-result-banner"
                tone={mapResultTone(resultTone(ended()))}
                text={resultNotice(ended()).title}
                detail={resultNotice(ended()).body}
              />
            </View>
          )}
        </If>

        <If
          when={
            (error() && !editor() && !confirm()) || check()?.error
              ? (error() && !editor() && !confirm() ? error() : "") ||
                check()?.error ||
                ""
              : undefined
          }
        >
          {(errText) => (
            <View
              style={{
                borderTopWidth: border.hair,
                borderColor: c().border,
                paddingHorizontal: space[16],
                paddingVertical: space[12],
              }}
            >
              <SetStatusBanner
                testID="next-updates-host-error-banner"
                tone="red"
                text={errText()}
              />
            </View>
          )}
        </If>

        <If when={check()?.blocked}>
          {(blocked) => (
            <View
              style={{
                borderTopWidth: border.hair,
                borderColor: c().border,
                paddingHorizontal: space[16],
                paddingVertical: space[12],
              }}
            >
              <If
                when={windowsServiceCommand()}
                else={
                  <SetStatusBanner
                    testID="next-updates-host-blocked-banner"
                    tone="warning"
                    text={uiText(blockedExplanation[blocked()])}
                  />
                }
              >
                {(command) => (
                  <NextStatusBanner
                    testID="next-updates-host-blocked-banner"
                    tone="warning"
                    message={uiText(blockedExplanation[blocked()])}
                  >
                    <WindowsServiceSetup command={command()} />
                  </NextStatusBanner>
                )}
              </If>
            </View>
          )}
        </If>

        {/* Client Row */}
        <SetRow
          divider
          testID="next-updates-client-row"
          title={clientTitle()}
          titleBadge={
            <SetPill
              testID="next-updates-client-status"
              tone={clientStatusPill().tone}
              label={clientStatusPill().label}
              busy={clientStatusPill().busy}
            />
          }
          description={clientVersionDescription()}
          descriptionMono
          trailing={
            <If
              when={
                isClientUpdatable() && !app.downloading() && !app.restarting()
                  ? app.offer()
                  : undefined
              }
              else={
                <If
                  when={
                    isClientUpdatable() &&
                    app.failure() &&
                    !app.checking() &&
                    !app.downloading() &&
                    !app.restarting()
                  }
                >
                  <SetButton
                    testID="next-updates-client-action-btn"
                    label={uiText("retry")}
                    onPress={() => void runClientCheck()}
                  />
                </If>
              }
            >
              {(clientOffer) => (
                <SetButton
                  testID="next-updates-client-action-btn"
                  label={
                    app.failure() && !app.ready()
                      ? uiText("retry")
                      : clientUpdateActionLabel(
                          clientOffer(),
                          platformKind(),
                          app,
                        )
                  }
                  tone="primary"
                  disabled={app.busy()}
                  onPress={() =>
                    pressClientUpdateAction(() => clientConfirm.set(true), app)
                  }
                />
              )}
            </If>
          }
        />

        {/* Client Inline Progress Row */}
        <If
          when={isClientUpdatable() && (app.downloading() || app.restarting())}
        >
          <View
            testID="next-updates-client-progress"
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              backgroundColor: el().recessed,
              paddingHorizontal: space[16],
              paddingVertical: space[12],
              gap: space[8],
            }}
          >
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}>
                <NextSpinner size={icon.sm} tone="blue" />
                <NextText variant="small" tone="mutedInk" lines={1}>
                  {clientProgressDetail()}
                </NextText>
              </View>
              <If when={app.downloading() && app.percentage() !== undefined}>
                <NextText variant="small" tone="mutedInk" mono tabular>
                  {`${app.percentage()}%`}
                </NextText>
              </If>
            </View>
            <SetProgressBar
              testID="next-updates-client-progress-bar"
              percent={app.downloading() ? app.percentage() : undefined}
              label={uiText("downloadProgress")}
            />
          </View>
        </If>

        {/* Client Platform / Package Hints */}
        <If when={isClientUpdatable() && platformKind() === "flatpak"}>
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              paddingHorizontal: space[16],
              paddingVertical: space[8],
            }}
          >
            <NextText
              variant="small"
              tone="muted"
              style={{ maxWidth: hintMaxWidth }}
            >
              {uiText("flatpakUpdateHint")}
            </NextText>
          </View>
        </If>

        <If
          when={
            isClientUpdatable() &&
            app.ready() &&
            app.offer()?.kind === "package"
          }
        >
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              paddingHorizontal: space[16],
              paddingVertical: space[8],
            }}
          >
            <NextText
              variant="small"
              tone="muted"
              style={{ maxWidth: hintMaxWidth }}
            >
              {uiText("reopenEtaToUse", { version: app.offer()!.version })}
            </NextText>
          </View>
        </If>

        {/* Client Inline Error Banner */}
        <If when={isClientUpdatable() && app.failure() && !clientConfirm()}>
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              paddingHorizontal: space[16],
              paddingVertical: space[12],
            }}
          >
            <SetStatusBanner
              testID="next-updates-client-error-banner"
              tone="red"
              text={app.failure()}
            />
          </View>
        </If>
      </SetSection>

      {/* Card 2: Update Channels */}
      <If when={showHostChannel() || showClientChannel()}>
        <SetSection
          testID="next-updates-channels"
          title={uiText("whichVersions")}
        >
          <If when={showHostChannel()}>
            <SetRow
              testID="next-updates-host-channel-row"
              title={uiText("channelHost")}
              trailing={
                <View style={{ ...row, gap: space[8] }}>
                  <If when={hostChannelSaving()}>
                    <NextSpinner
                      testID="next-updates-host-channel-spinner"
                      size={icon.sm}
                      tone="muted"
                    />
                  </If>
                  <SegControl
                    testID="next-updates-host-channel-seg"
                    accessibilityLabel={uiText("channel")}
                    value={hostChannelValue()}
                    disabled={!channelEditable()}
                    options={[
                      {
                        value: "stable" as const,
                        label: uiText("updateChannelStable"),
                      },
                      {
                        value: "pre" as const,
                        label: uiText("updateChannelPrerelease"),
                      },
                    ]}
                    onChange={(next) => void selectHostChannel(next)}
                  />
                </View>
              }
            />
          </If>
          <If when={showClientChannel()}>
            <SetRow
              divider={showHostChannel()}
              testID="next-updates-client-channel-row"
              title={uiText("desktopApp")}
              trailing={
                <View style={{ ...row, gap: space[8] }}>
                  <If when={app.checking()}>
                    <NextSpinner
                      testID="next-updates-client-channel-spinner"
                      size={icon.sm}
                      tone="muted"
                    />
                  </If>
                  <SegControl
                    testID="next-updates-client-channel-seg"
                    accessibilityLabel={uiText("appUpdateChannel")}
                    value={app.channel()}
                    disabled={
                      app.downloading() || app.restarting() || app.ready()
                    }
                    options={[
                      {
                        value: "stable" as const,
                        label: uiText("updateChannelStable"),
                      },
                      {
                        value: "rc" as const,
                        label: uiText("updateChannelPrerelease"),
                      },
                    ]}
                    onChange={(next) => app.changeChannel(next)}
                  />
                </View>
              }
            />
          </If>
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
              paddingHorizontal: space[16],
              paddingVertical: space[12],
            }}
          >
            <NextText
              variant="small"
              tone="muted"
              style={{ maxWidth: hintMaxWidth }}
            >
              {uiText("preReleasesRcBetaGetNew")}
            </NextText>
          </View>
        </SetSection>
      </If>

      {/* Card 3: Collapsible Advanced Update Source */}
      <If when={canRead() || Boolean(check())}>
        <SetSection
          testID="next-updates-advanced"
          title={uiText("updatesFrom")}
        >
          <SetRow
            testID="next-updates-advanced-toggle"
            title={uiText("whereUpdatesComeFrom")}
            description={!advancedOpen() ? sourceDetail() : undefined}
            accessibilityLabel={uiText("whereUpdatesComeFrom")}
            accessibilityState={{ expanded: advancedOpen() }}
            onPress={() => advanced.set(!advancedOpen())}
            trailing={
              <KubaiIcon
                name={advancedOpen() ? "down" : "right"}
                sm
                tone="muted"
              />
            }
          />
          <If when={advancedOpen()}>
            <SetRow
              divider
              testID="next-updates-upstream-row"
              title={uiText("updatesFrom")}
              description={sourceDetail()}
              trailing={
                <If
                  when={
                    source() &&
                    source()?.source !== "env" &&
                    host.can("upgrade.setUpstream")
                  }
                >
                  <SetButton
                    testID="next-updates-upstream-btn"
                    label={uiText("settingsChange")}
                    disabled={!editable()}
                    onPress={() => edit("upstream")}
                  />
                </If>
              }
            />
            <If when={token()?.host}>
              <SetRow
                divider
                testID="next-updates-token-row"
                title={uiText("accessToken")}
                description={`${tokenKind()} · ${tokenHint()}`}
                trailing={
                  <If when={host.can("upgrade.setToken")}>
                    <SetButton
                      testID="next-updates-token-btn"
                      label={
                        token()?.saved
                          ? uiText("settingsChange")
                          : uiText("setTokenAction")
                      }
                      disabled={!editable()}
                      onPress={() => edit("token")}
                    />
                  </If>
                }
              />
            </If>
          </If>
        </SetSection>
      </If>

      {/* Modal 1: Confirm Host Update */}
      <If when={confirm()}>
        <Modal
          testID="next-updates-confirm-host-modal"
          title={uiText("updateTheHostTo", { value1: check()?.latest ?? "" })}
          width={confirmModalWidth}
          dismissible={!pending()}
          onClose={closeConfirmHost}
          footer={
            <>
              <SetButton
                label={uiText("cancel")}
                disabled={Boolean(pending())}
                onPress={closeConfirmHost}
              />
              <View style={{ ...row, gap: space[8] }}>
                <If
                  when={check()?.busy.length}
                  else={
                    <SetButton
                      testID="next-updates-confirm-host-start"
                      label={uiText("update")}
                      tone="primary"
                      busy={pending() === "start"}
                      disabled={!canUpdate() || Boolean(pending())}
                      onPress={() => void submitHostUpgrade(false)}
                    />
                  }
                >
                  <SetButton
                    testID="next-updates-confirm-host-force"
                    label={uiText("updateNow")}
                    tone="danger"
                    busy={pending() === "start" && startingForce() === true}
                    disabled={!canUpdate() || Boolean(pending())}
                    onPress={() => void submitHostUpgrade(true)}
                  />
                  <SetButton
                    testID="next-updates-confirm-host-wait"
                    label={uiText("waitForWork")}
                    tone="primary"
                    busy={pending() === "start" && startingForce() === false}
                    disabled={!canUpdate() || Boolean(pending())}
                    onPress={() => void submitHostUpgrade(false)}
                  />
                </If>
              </View>
            </>
          }
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {uiText("etaDownloadsTheReleaseBacksUp")}
            </NextText>
            <HostBusyList
              testID="next-updates-confirm-host-busy"
              work={check()?.busy ?? []}
              label={uiText("theRestartWouldStop")}
            />
            <If when={error()}>
              <SetStatusBanner
                testID="next-updates-confirm-host-error"
                tone="red"
                text={error()}
              />
            </If>
          </View>
        </Modal>
      </If>

      {/* Modal 2: Confirm Desktop App Restart */}
      <If when={clientConfirm()}>
        <Modal
          testID="next-updates-confirm-client-modal"
          title={uiText("updateTheDesktopAppTo", {
            version: app.offer()?.version ?? "",
          })}
          width={confirmModalWidth}
          dismissible={!app.restarting()}
          onClose={() => {
            if (!app.restarting()) clientConfirm.set(false);
          }}
          footer={
            <>
              <SetButton
                label={uiText("cancel")}
                disabled={app.restarting()}
                onPress={() => {
                  if (!app.restarting()) clientConfirm.set(false);
                }}
              />
              <SetButton
                testID="next-updates-confirm-client-restart"
                label={uiText("restartNow")}
                tone="primary"
                busy={app.restarting()}
                disabled={hostUpdating()}
                onPress={() => {
                  if (!hostUpdating() && !app.restarting()) void app.restart();
                }}
              />
            </>
          }
        >
          <View style={{ gap: space[12] }}>
            <NextText variant="small" tone="mutedInk">
              {localHost()
                ? uiText("etaQuitsSwapsInTheNew")
                : uiText("etaQuitsSwapsInTheNewVersion")}
            </NextText>
            <If when={localHost()}>
              <HostBusyList
                testID="next-updates-confirm-client-busy"
                work={host.upgradeCheck()?.busy ?? []}
                label={uiText("theRestartWouldStop")}
              />
            </If>
            <If when={hostUpdating()}>
              <SetStatusBanner
                testID="next-updates-client-host-lock-banner"
                tone="warning"
                text={uiText("waitForHostUpdateBeforeRestart")}
              />
            </If>
            <If when={app.failure()}>
              <SetStatusBanner
                testID="next-updates-client-modal-error"
                tone="red"
                text={app.failure()}
              />
            </If>
          </View>
        </Modal>
      </If>

      {/* Modal 3: Advanced Source / Access Token Editor */}
      <If when={editor()}>
        {(mode) => (
          <Modal
            testID="next-updates-source-modal"
            title={
              mode() === "upstream"
                ? uiText("changeWhereUpdatesComeFrom")
                : uiText("setAccessToken")
            }
            width={sourceModalWidth}
            dismissible={!pending()}
            onClose={closeEditor}
            footer={
              <>
                <If
                  when={
                    mode() === "upstream" ? source()?.saved : token()?.saved
                  }
                  else={<View />}
                >
                  <SetButton
                    testID="next-updates-source-reset-btn"
                    label={
                      mode() === "upstream"
                        ? uiText("useDefault")
                        : uiText("removeToken")
                    }
                    busy={
                      pending() ===
                        (mode() === "upstream" ? "setUpstream" : "setToken") &&
                      editorAction() === "reset"
                    }
                    disabled={!editable()}
                    onPress={() => void submitEditor(mode(), true)}
                  />
                </If>
                <View style={{ ...row, gap: space[8] }}>
                  <SetButton
                    label={uiText("cancel")}
                    disabled={Boolean(pending())}
                    onPress={closeEditor}
                  />
                  <SetButton
                    testID="next-updates-source-save-btn"
                    label={uiText("save")}
                    tone="primary"
                    busy={
                      pending() ===
                        (mode() === "upstream" ? "setUpstream" : "setToken") &&
                      editorAction() === "save"
                    }
                    disabled={!editable() || !draft().trim()}
                    onPress={() => void submitEditor(mode(), false)}
                  />
                </View>
              </>
            }
          >
            <View style={{ gap: space[12] }}>
              <If
                when={mode() === "upstream"}
                else={
                  <NextText variant="small" tone="muted">
                    {uiText("theTokenIsStoredOnThe", {
                      host: token()?.host,
                    })}
                  </NextText>
                }
              >
                <SetStatusBanner
                  tone="warning"
                  text={uiText("theHostInstallsAndRunsCode")}
                />
              </If>
              <SetFormField
                label={
                  mode() === "upstream"
                    ? uiText("repositoryOrReleaseServer")
                    : uiText("accessToken")
                }
              >
                <SetInput
                  testID="next-updates-source-input"
                  label={
                    mode() === "upstream"
                      ? uiText("repositoryOrReleaseServer")
                      : uiText("accessToken")
                  }
                  placeholder={
                    mode() === "upstream"
                      ? (source()?.fallback ?? undefined)
                      : undefined
                  }
                  mono
                  masked={mode() === "token"}
                  value={draft()}
                  onChange={draft.set}
                  onSubmit={() => {
                    if (editable() && draft().trim()) {
                      void submitEditor(mode(), false);
                    }
                  }}
                />
              </SetFormField>
              <If when={error()}>
                <SetStatusBanner
                  testID="next-updates-source-error"
                  tone="red"
                  text={error()}
                />
              </If>
            </View>
          </Modal>
        )}
      </If>
    </View>
  );
}
