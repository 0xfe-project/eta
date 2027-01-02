import type { Layout } from "./src/components";
import type {
  OnboardingFlow,
  OnboardingStep,
} from "./src/pages/onboarding/record";
import type { HostAddress } from "./src/services/host";
import type { Theme, UiVersion } from "./src/shared/appearance-types";
import { parseConnectLink } from "@eta/client-contracts/connect-link";
import { desktopTooOld, MIN_DESKTOP } from "@eta/client-contracts/desktop";
import {
  appInfo,
  cleanup,
  colorScheme,
  effect,
  mount,
  openUrl,
  platform,
  signal,
  untracked,
  UrlScheme,
  View,
  windowSize,
} from "nsh";
import { EtaQueryProvider } from "./src/api/eta-query";
import { createAppearancePreferences } from "./src/app/appearance-preferences";
import { AttachmentVideo } from "./src/app/attachment-video";
import { ClientUpdateNotice } from "./src/app/client-update-notice";
import { ClientUpdateScreen } from "./src/app/client-update-screen";
import { findSavedHostAgain } from "./src/app/find-host-again";
import {
  createSavedHosts,
  needsLocalHostStart,
  sameHostAddress,
  SavedHosts,
} from "./src/app/saved-hosts";
import { Workspace as MinimalistWorkspace } from "./src/app/workspace";
import { canReturnToWorkspace, showsWorkspace } from "./src/app/workspace-gate";
import {
  Button,
  Fonts,
  Label,
  palette,
  Palette,
  Revealed,
  row,
  SafeArea,
  Screen,
} from "./src/components";
import {
  createElementPicker,
  ElementPickerOverlay,
  ElementPicking,
} from "./src/components/element-picker";
import {
  completeAppFonts,
  loadAppFonts,
} from "./src/components/fonts/app-fonts";
import { useModels } from "./src/components/model-select";
import { NotificationHost } from "./src/components/notifications";
import { settled } from "./src/components/pending";
import { control, icon, space } from "./src/components/tokens";
import { desktopWindow } from "./src/desktop/material";
import { DesktopWindow, WindowBar } from "./src/desktop/window";
import { createLanguagePreference, LanguageSettings, uiText } from "./src/i18n";
import {
  NextClientUpdateNotice,
  NextDesktopCompatibilityNotice,
} from "./src/next/navigation/client-update-notice";
import {
  NextClientUpdateScreen,
  NextHostRestartScreen,
} from "./src/next/navigation/update-screens";
import { NextWorkspaceSkeleton } from "./src/next/navigation/workspace-skeleton";
import { NextLocalFileViewer, NextNotificationHost } from "./src/next/ui";
import { NextWorkspace as ColorfulWorkspace } from "./src/next/workspace";
import { resumeComposerOutbox } from "./src/pages/chat/composer-draft";
import { LocalFileViewer } from "./src/pages/chat/files/local-viewer";
import { Connection, WorkspaceSkeleton } from "./src/pages/connection";
import { HostRestartScreen } from "./src/pages/connection/host-restart";
import {
  canStartHost,
  isDesktopPlatform,
  startLocalHost,
} from "./src/pages/connection/local-host";
import { Onboard } from "./src/pages/onboarding";
import {
  fullOnboarding,
  onboardingSteps,
  readOnboarded,
  saveOnboarded,
} from "./src/pages/onboarding/record";
import { SshDeployStep } from "./src/pages/onboarding/ssh-deploy-step";
import {
  AttachmentFiles,
  createAttachmentFiles,
} from "./src/services/attachment-files";
import { clientUpdate } from "./src/services/client-update";
import {
  addressFrom,
  createHost,
  defaultAddress,
  Host,
  useHost,
} from "./src/services/host";
import { createLocalFiles, LocalFiles } from "./src/services/local-files";
import { readHostId } from "./src/services/nearby-hosts";
import { createPictureMode, PictureModes } from "./src/services/picture-mode";
import {
  createProcessDetail,
  ProcessDetails,
} from "./src/services/process-detail";
import { createNotificationPreference } from "./src/services/system-notifications";
import { isColorfulUiActive } from "./src/shared/appearance-types";
import { syncLocalSessionAuth } from "./src/shared/remote-access";
import { link, workspaceLocation } from "./src/shared/routes";
import {
  requestedTemplate,
  takeTemplateFromPage,
  templateLinkId,
} from "./src/shared/templates/link";

function pairingAddress(
  url: string | null | undefined,
): HostAddress | undefined {
  try {
    const link = url ? parseConnectLink(url) : undefined;
    return link
      ? { origin: addressFrom(link.address), token: link.token || undefined }
      : undefined;
  } catch {
    return undefined;
  }
}

/** A link into the first-start SSH deployment step, also used for UI captures. */
function wantsSshDeploy(): boolean {
  const current = UrlScheme.url();
  if (!current || platform.os !== "web") return false;
  try {
    return new URL(current).searchParams.get("sshDeploy") === "1";
  } catch {
    return false;
  }
}

function AppOnboarding(props: {
  layout: Layout;
  theme: Theme;
  onTheme: (mode: Theme) => void;
  uiVersion: UiVersion;
  onUiVersion: (version: UiVersion) => void;
}) {
  const host = useHost();
  const models = useModels();
  const start = workspaceLocation();
  const phone = () => props.layout === "phone";
  const availableSteps = () =>
    onboardingSteps.filter((step) => step !== "appearance" || !phone());
  const setup = signal<OnboardingFlow | undefined>(
    start.page === "onboard"
      ? { ...fullOnboarding, steps: availableSteps() }
      : undefined,
  );
  const onboarded = signal<OnboardingStep[] | undefined | null>(null);
  void readOnboarded().then(onboarded.set);
  let checkedSetup = false;
  function leaveSetup() {
    saveOnboarded();
    setup.set(undefined);
    link("chat");
  }
  if (platform.os === "web") {
    cleanup(
      UrlScheme.on("change", () => {
        const next = workspaceLocation();
        setup.set(
          next.page === "onboard"
            ? { ...fullOnboarding, steps: availableSteps() }
            : undefined,
        );
      }),
    );
  }
  effect(() => {
    const record = onboarded();
    const providers = host.section("providers", "config");
    if (
      !checkedSetup &&
      record !== null &&
      providers &&
      host.state().targets.agents &&
      (!host.can("llm.refresh") || host.state().targets.llm) &&
      host.state().status === "open"
    ) {
      checkedSetup = true;
      const agentsSetUp =
        host.people().length > 0 ||
        host.conversations().some((item) => item.kind === "group");
      const steps = availableSteps();
      const missing: Record<OnboardingStep, boolean> = {
        appearance: !phone(),
        model: !models().length,
        agents: !agentsSetUp,
      };
      const handled = record ?? (agentsSetUp ? onboardingSteps : []);
      const pending = steps.filter(
        (step) => !handled.includes(step) && missing[step],
      );
      if (start.page === "chat" && !phone() && pending.length)
        setup.set({
          steps: pending,
          welcome: pending.length === steps.length,
        });
    }
  });
  return (
    <If when={setup()}>
      {(flow) => (
        <Onboard
          phone={phone()}
          steps={flow().steps}
          welcome={flow().welcome}
          uiVersion={props.uiVersion}
          onUiVersion={props.onUiVersion}
          theme={props.theme}
          onTheme={props.onTheme}
          onClose={leaveSetup}
        />
      )}
    </If>
  );
}

function DesktopApp() {
  return (
    <DesktopWindow>
      <App />
    </DesktopWindow>
  );
}

function App() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: platform.os !== "web" });
  resumeComposerOutbox(host);
  const pictureMode = createPictureMode();
  const processDetail = createProcessDetail();
  const attachmentFiles = createAttachmentFiles(host);
  const localFiles = createLocalFiles();
  const language = createLanguagePreference();
  const elementPicker = createElementPicker();
  const notifications = createNotificationPreference();
  const initial = defaultAddress();
  const {
    theme,
    fonts,
    chatWidth,
    chatRail,
    scrollableTiling,
    paletteId,
    flavor,
    uiVersion,
    iconVariant,
    changeTheme,
    changePalette,
    changeFlavor,
    changeFonts,
    changeChatWidth,
    changeChatRail,
    changeScrollableTiling,
    changeUiVersion,
    changeIconVariant,
  } = createAppearancePreferences();
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const openedWith =
    platform.os === "web" ? undefined : pairingAddress(UrlScheme.url());
  const forcedConnect = signal(Boolean(openedWith));
  requestedTemplate.set(
    takeTemplateFromPage() ??
      (platform.os === "web" ? undefined : templateLinkId(UrlScheme.url())),
  );
  const userConnecting = signal(false);
  const openingWeb = signal(false);
  const loadingWebWorkspace = () => {
    const page = UrlScheme.url();
    return (
      platform.os === "web" &&
      !!page &&
      !forcedConnect() &&
      !userConnecting() &&
      host.address()?.origin === new URL(page).origin &&
      host.failures() === 0 &&
      !host.hasConnected()
    );
  };
  // The workspace's skeleton, once it appeared, stays its least time before the workspace.
  const workspaceSettled = settled(() => !loadingWebWorkspace());
  const startingLocal = signal(false);
  const offeredAddress = signal<HostAddress | undefined>(openedWith);
  const dismissedPhoneSetup = signal<string | undefined>(undefined);
  const sshDeploy = signal(wantsSshDeploy());
  const dismissCompatibility = signal(false);
  const applicationVersion = appInfo().version ?? undefined;
  let localLaunchGeneration = 0;

  async function resumeLocalHost(
    address: HostAddress,
    options: { disconnectFirst?: boolean } = {},
  ) {
    if (!canStartHost) {
      forcedConnect.set(true);
      return;
    }
    const generation = ++localLaunchGeneration;
    if (options.disconnectFirst) {
      offeredAddress.set(undefined);
      forcedConnect.set(false);
      host.start(null);
    }
    startingLocal.set(true);
    host.watchUpgrade(address);
    try {
      const resumed = await startLocalHost();
      if (
        generation === localLaunchGeneration &&
        !host.address() &&
        !forcedConnect()
      ) {
        host.start({ ...resumed, local: true });
      }
    } catch {
      if (
        generation === localLaunchGeneration &&
        !host.address() &&
        !forcedConnect()
      ) {
        if (host.upgrade()?.state === "running") host.start(address);
        else {
          host.watchUpgrade(null);
          forcedConnect.set(true);
        }
      }
    } finally {
      if (generation === localLaunchGeneration) startingLocal.set(false);
    }
  }

  cleanup(() => host.start(null));
  clientUpdate.start();
  const startupHost = savedHosts.load();
  if (initial) host.start(initial);
  if (!initial)
    void startupHost
      .then(async (address) => {
        if (!address || host.address() || forcedConnect()) return;
        if (!address.local) {
          host.start(address);
          return;
        }
        await resumeLocalHost(address);
      })
      .catch(() => {});
  function connect(address: HostAddress) {
    if (openingWeb()) return;
    if (
      sameHostAddress(address, host.address()) &&
      host.hasConnected() &&
      host.state().status === "open"
    ) {
      offeredAddress.set(undefined);
      forcedConnect.set(false);
      savedHosts.remember(address);
      return;
    }
    userConnecting.set(true);
    const current = UrlScheme.url();
    if (
      platform.os === "web" &&
      address.token &&
      current &&
      address.origin === new URL(current).origin
    ) {
      void signInHere(address);
      return;
    }
    if (
      platform.os === "web" &&
      (address.token || (current && address.origin !== new URL(current).origin))
    ) {
      void openWebHost(address);
      return;
    }
    connectInApp(address);
  }

  function switchHost(address: HostAddress) {
    if (openingWeb() || startingLocal()) return;
    if (
      sameHostAddress(address, host.address()) &&
      host.hasConnected() &&
      host.state().status === "open"
    ) {
      offeredAddress.set(undefined);
      forcedConnect.set(false);
      savedHosts.remember(address);
      return;
    }
    if (
      needsLocalHostStart({
        address,
        activeOrigin: host.address()?.origin,
        activeOpen: host.hasConnected() && host.state().status === "open",
        canStartHost,
      })
    ) {
      userConnecting.set(true);
      void resumeLocalHost(address, { disconnectFirst: true });
      return;
    }
    connect(address);
  }

  function connectInApp(address: HostAddress) {
    localLaunchGeneration++;
    offeredAddress.set(undefined);
    forcedConnect.set(false);
    host.start(address);
  }

  function openConnection() {
    localLaunchGeneration++;
    forcedConnect.set(true);
  }

  function cancelConnection() {
    offeredAddress.set(undefined);
    forcedConnect.set(false);
  }

  // Switching hosts leaves the first-start step behind; it belongs to the host it opened on.
  effect(() => {
    if (forcedConnect()) sshDeploy.set(false);
  });

  /**
   * On the host's own page a token becomes the session cookie in place, so it never sits in the
   * address bar. A token the host refuses leaves no cookie, and the socket's refusal says so.
   */
  async function signInHere(address: HostAddress) {
    openingWeb.set(true);
    try {
      await syncLocalSessionAuth(
        { address: () => address, setToken: () => {} },
        address.token,
        { origin: address.origin, attempts: 1 },
      );
    } finally {
      openingWeb.set(false);
    }
    connectInApp(address);
  }

  async function openWebHost(address: HostAddress) {
    openingWeb.set(true);
    try {
      if (!address.token) {
        try {
          await fetch(new URL("/up", address.origin), {
            mode: "no-cors",
            signal: AbortSignal.timeout(3000),
          });
        } catch {
          connectInApp(address);
          return;
        }
      }
      const next = new URL(address.origin);
      if (address.token) next.searchParams.set("token", address.token);
      await host.action(async () => {
        if (!(await openUrl(next.href)).opened)
          throw new Error("The host address could not be opened.");
        savedHosts.remember(address);
      });
    } finally {
      openingWeb.set(false);
    }
  }
  if (platform.os !== "web")
    cleanup(
      UrlScheme.on("open", ({ url }) => {
        const template = templateLinkId(url);
        if (template) {
          requestedTemplate.set(template);
          return;
        }
        const address = pairingAddress(url);
        if (!address) return;
        offeredAddress.set(address);
        forcedConnect.set(true);
      }),
    );
  effect(() => {
    const current = host.address();
    const origin = current?.origin ?? "";
    const dismissed = untracked(dismissedPhoneSetup);
    if (dismissed !== undefined && dismissed !== origin) {
      dismissedPhoneSetup.set(undefined);
    }
    if (host.hasConnected() && current) savedHosts.remember(current);
  });
  // After the effect above has saved the host: its first `hello` comes before `hasConnected`.
  effect(() => {
    if (!host.hasConnected()) return;
    const build = host.state().build;
    const current = untracked(host.address);
    if (build && current) savedHosts.noteVersion(current.origin, build);
  });
  // The id of a host it reached, which finds it again when its address changes.
  effect(() => {
    if (!host.hasConnected()) return;
    const current = untracked(host.address);
    if (!current || current.local) return;
    void readHostId(current.origin).then(
      (hostId) => {
        if (hostId) savedHosts.noteHostId(current.origin, hostId);
      },
      () => {},
    );
  });
  // A saved host that stopped answering at its address is looked for on this network by its id,
  // once per address, and reached where it answers now.
  const lookedFor = new Set<string>();
  effect(() => {
    if (host.failures() < 1) return;
    const current = untracked(host.address);
    if (!current || lookedFor.has(current.origin)) return;
    lookedFor.add(current.origin);
    void findSavedHostAgain(savedHosts, current).then(
      (found) => {
        if (found && untracked(host.address) === current) host.start(found);
      },
      () => {},
    );
  });
  const gate = () => ({
    connected: host.hasConnected(),
    everConnected: host.everConnected(),
    changingHost: forcedConnect(),
    settled: workspaceSettled(),
  });
  const c = () => palette(colorScheme(), paletteId(), flavor());
  const colorfulUi = () =>
    isColorfulUiActive({
      layout: layout(),
      os: platform.os,
      uiVersion: uiVersion(),
    });
  return (
    <LanguageSettings.Provider value={language}>
      <ElementPicking.Provider value={elementPicker}>
        <Host.Provider value={host}>
          <EtaQueryProvider host={host}>
            <SavedHosts.Provider value={savedHosts}>
              <PictureModes.Provider value={pictureMode}>
                <ProcessDetails.Provider value={processDetail}>
                  <AttachmentFiles.Provider value={attachmentFiles}>
                    <LocalFiles.Provider value={localFiles}>
                      <Palette.Provider value={c}>
                        <Fonts.Provider value={fonts}>
                          <Screen.Provider value={layout}>
                            <SafeArea
                              testID="app-safe-area"
                              style={{
                                backgroundColor: desktopWindow
                                  ? undefined
                                  : c().canvas,
                              }}
                            >
                              <If
                                when={desktopWindow && !showsWorkspace(gate())}
                              >
                                <WindowBar />
                              </If>
                              <If
                                when={showsWorkspace(gate())}
                                else={
                                  <If
                                    when={
                                      loadingWebWorkspace() ||
                                      !workspaceSettled()
                                    }
                                    else={
                                      <Connection
                                        initial={
                                          offeredAddress() ??
                                          (canReturnToWorkspace(gate())
                                            ? null
                                            : host.address())
                                        }
                                        layout={layout()}
                                        resuming={startingLocal()}
                                        openingWeb={openingWeb()}
                                        choosingHost={forcedConnect()}
                                        activeOrigin={host.address()?.origin}
                                        activeConnected={
                                          host.hasConnected() &&
                                          host.state().status === "open"
                                        }
                                        backdrop={
                                          colorfulUi() ? (
                                            <NextWorkspaceSkeleton backdrop />
                                          ) : undefined
                                        }
                                        onCancel={
                                          canReturnToWorkspace(gate())
                                            ? cancelConnection
                                            : undefined
                                        }
                                        onLocalLaunch={() =>
                                          sshDeploy.set(true)
                                        }
                                        onConnect={connect}
                                      />
                                    }
                                  >
                                    <Revealed>
                                      <If
                                        when={colorfulUi()}
                                        else={
                                          <WorkspaceSkeleton
                                            layout={layout()}
                                          />
                                        }
                                      >
                                        <NextWorkspaceSkeleton />
                                      </If>
                                    </Revealed>
                                  </If>
                                }
                              >
                                <If
                                  when={colorfulUi()}
                                  else={
                                    <MinimalistWorkspace
                                      layout={layout()}
                                      theme={theme()}
                                      onTheme={changeTheme}
                                      paletteId={paletteId()}
                                      onPalette={changePalette}
                                      flavor={flavor()}
                                      onFlavor={changeFlavor}
                                      chatWidth={chatWidth()}
                                      onChatWidth={changeChatWidth}
                                      chatRail={chatRail()}
                                      onChatRail={changeChatRail}
                                      scrollableTiling={scrollableTiling()}
                                      onScrollableTiling={(next) => {
                                        changeScrollableTiling(next);
                                        if (
                                          next &&
                                          uiVersion() !== "colorful"
                                        ) {
                                          changeUiVersion("colorful");
                                        }
                                      }}
                                      onFonts={changeFonts}
                                      uiVersion={uiVersion()}
                                      onUiVersion={changeUiVersion}
                                      notifications={{
                                        enabled: () => notifications.enabled(),
                                        changeEnabled:
                                          notifications.changeEnabled,
                                      }}
                                      onConnect={openConnection}
                                      onSwitchHost={switchHost}
                                      phoneSetupDismissedFor={dismissedPhoneSetup()}
                                      onDismissPhoneSetup={(origin) =>
                                        dismissedPhoneSetup.set(origin)
                                      }
                                      onboardingManaged
                                    />
                                  }
                                >
                                  <ColorfulWorkspace
                                    layout={layout()}
                                    theme={theme()}
                                    onTheme={changeTheme}
                                    paletteId={paletteId()}
                                    onPalette={changePalette}
                                    flavor={flavor()}
                                    onFlavor={changeFlavor}
                                    chatWidth={chatWidth()}
                                    onChatWidth={changeChatWidth}
                                    chatRail={chatRail()}
                                    onChatRail={changeChatRail}
                                    scrollableTiling={scrollableTiling()}
                                    onScrollableTiling={changeScrollableTiling}
                                    onFonts={changeFonts}
                                    uiVersion={uiVersion()}
                                    onUiVersion={changeUiVersion}
                                    iconVariant={iconVariant()}
                                    onIconVariant={changeIconVariant}
                                    notifications={{
                                      enabled: () => notifications.enabled(),
                                      changeEnabled:
                                        notifications.changeEnabled,
                                    }}
                                    onConnect={openConnection}
                                    onSwitchHost={switchHost}
                                    phoneSetupDismissedFor={dismissedPhoneSetup()}
                                    onDismissPhoneSetup={(origin) =>
                                      dismissedPhoneSetup.set(origin)
                                    }
                                    updateNoticeManaged
                                  />
                                </If>
                                <If
                                  when={
                                    sshDeploy() && host.can("machines.install")
                                  }
                                >
                                  <SshDeployStep
                                    onClose={() => sshDeploy.set(false)}
                                  />
                                </If>
                                <If when={!sshDeploy()}>
                                  <AppOnboarding
                                    layout={layout()}
                                    theme={theme()}
                                    onTheme={changeTheme}
                                    uiVersion={uiVersion()}
                                    onUiVersion={changeUiVersion}
                                  />
                                </If>
                              </If>
                              <If when={!forcedConnect()}>
                                <If
                                  when={colorfulUi()}
                                  else={
                                    <HostRestartScreen
                                      onConnect={openConnection}
                                    />
                                  }
                                >
                                  <NextHostRestartScreen
                                    onConnect={openConnection}
                                  />
                                </If>
                              </If>
                              <If
                                when={colorfulUi()}
                                else={<ClientUpdateScreen />}
                              >
                                <NextClientUpdateScreen />
                              </If>
                              <If
                                when={
                                  isDesktopPlatform &&
                                  host.hasConnected() &&
                                  !dismissCompatibility() &&
                                  desktopTooOld(applicationVersion)
                                }
                              >
                                <If
                                  when={colorfulUi()}
                                  else={
                                    <View
                                      role="alert"
                                      style={{
                                        ...row,
                                        flexShrink: 0,
                                        minHeight: space[40],
                                        paddingLeft: space[16],
                                        paddingRight: space[4],
                                        borderTopWidth: 1,
                                        borderColor: c().border,
                                        backgroundColor: c().canvas,
                                        gap: space[8],
                                      }}
                                    >
                                      <Label style={{ flex: 1 }}>
                                        {uiText("thisHostNeedsTheEtaDesktop", {
                                          MIN_DESKTOP,
                                          applicationVersion,
                                        })}
                                      </Label>
                                      <Button
                                        label={uiText(
                                          "dismissCompatibilityWarning",
                                        )}
                                        icon="close"
                                        iconOnly
                                        size={control.lg}
                                        iconSize={icon.md}
                                        tone="ghost"
                                        onPress={() =>
                                          dismissCompatibility.set(true)
                                        }
                                      />
                                    </View>
                                  }
                                >
                                  <NextDesktopCompatibilityNotice
                                    applicationVersion={applicationVersion}
                                    onDismiss={() =>
                                      dismissCompatibility.set(true)
                                    }
                                  />
                                </If>
                              </If>
                              <If
                                when={colorfulUi()}
                                else={<ClientUpdateNotice />}
                              >
                                <NextClientUpdateNotice />
                              </If>
                            </SafeArea>
                            <If when={colorfulUi()} else={<NotificationHost />}>
                              <NextNotificationHost />
                            </If>
                            <ElementPickerOverlay />
                            {attachmentFiles.writer()}
                            <AttachmentVideo next={colorfulUi()} />
                            <If
                              when={colorfulUi()}
                              else={<LocalFileViewer layout={layout()} />}
                            >
                              <NextLocalFileViewer />
                            </If>
                          </Screen.Provider>
                        </Fonts.Provider>
                      </Palette.Provider>
                    </LocalFiles.Provider>
                  </AttachmentFiles.Provider>
                </ProcessDetails.Provider>
              </PictureModes.Provider>
            </SavedHosts.Provider>
          </EtaQueryProvider>
        </Host.Provider>
      </ElementPicking.Provider>
    </LanguageSettings.Provider>
  );
}

// The shipped face is in before the first frame, as an imported font would be (`app-fonts.ts`).
loadAppFonts()
  .catch((error: unknown) =>
    console.error("eta: the app font did not load", error),
  )
  .finally(() => {
    mount(desktopWindow ? DesktopApp : App);
    completeAppFonts();
  });
