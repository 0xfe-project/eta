import type {
  MachinePathContent,
  UpgradeCheckView,
  UpgradeStatusView,
} from "@eta/client-contracts";
import type {
  ClientChannel,
  ClientOffer,
  createClientUpdate,
} from "../../src/services/client-update";
import type { UiVersion } from "../../src/shared/appearance-types";
import type { ClientUpdateNoticeState } from "../../src/shared/client-update-notice";
import type { ViewedPicture } from "../../src/shared/picture-viewer-state";
import type { ProgressHandle } from "../../src/shared/progress-store";
import { colorScheme, mount, signal, View, windowSize } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { ClientUpdateNotice } from "../../src/app/client-update-notice";
import { ClientUpdateScreen } from "../../src/app/client-update-screen";
import {
  Button,
  Fonts,
  Label,
  palette,
  Palette,
  row,
  SafeArea,
  Screen,
} from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { space } from "../../src/components/tokens";
import {
  NextClientUpdateNotice,
  NextDesktopCompatibilityNotice,
} from "../../src/next/navigation/client-update-notice";
import {
  NextClientUpdateScreen,
  NextHostRestartScreen,
} from "../../src/next/navigation/update-screens";
import { NextWorkspaceSkeleton } from "../../src/next/navigation/workspace-skeleton";
import { UpdatesSection } from "../../src/next/pages/settings/section-updates";
import {
  Modal,
  NextLightbox,
  NextLocalFileViewer,
  NextNotificationHost,
} from "../../src/next/ui";
import { LocalFileViewer } from "../../src/pages/chat/files/local-viewer";
import { WorkspaceSkeleton } from "../../src/pages/connection";
import { HostRestartScreen } from "../../src/pages/connection/host-restart";
import { createHost, Host } from "../../src/services/host";
import { createLocalFiles, LocalFiles } from "../../src/services/local-files";
import { isColorfulUiActive } from "../../src/shared/appearance-types";
import { startProgress } from "../../src/shared/progress-store";
import { showToast } from "../../src/shared/toast-store";

const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const galleryPictures: ViewedPicture[] = [
  {
    key: "gal-1",
    caption: "first-shot.png · 4.0 KB",
    src: () => tinyPng,
    failed: () => false,
  },
  {
    key: "gal-2",
    caption: "second-shot.png · 8.0 KB",
    src: () => tinyPng,
    failed: () => false,
  },
];

const appOffer: ClientOffer = {
  kind: "app",
  version: "1.4.0",
  update: {
    version: "1.4.0",
    url: "https://example.invalid/eta-1.4.0.dmg",
    canInstall: true,
    shell: false,
  },
};

function createMockClientUpdate() {
  const channel = signal<ClientChannel>("stable");
  const offer = signal<ClientOffer | undefined>(undefined);
  const checking = signal(false);
  const checked = signal(false);
  const downloading = signal(false);
  const ready = signal(false);
  const restarting = signal(false);
  const failure = signal("");
  const dismissed = signal<string | undefined>(undefined);
  const progress = signal<{ received: number; total?: number } | undefined>(
    undefined,
  );
  const restartCalls = signal(0);

  const state = {
    channel,
    offer,
    notice: () => {
      const current = offer();
      if (!current) return undefined;
      if (dismissed() === current.version && !downloading() && !ready()) {
        return undefined;
      }
      return current;
    },
    checking,
    checked,
    downloading,
    restarting,
    ready,
    busy: () => checking() || downloading() || restarting(),
    failure,
    progress,
    percentage: () => {
      const cur = progress();
      return cur?.total
        ? Math.min(100, Math.round((100 * cur.received) / cur.total))
        : undefined;
    },
    check: async () => {
      checking.set(true);
    },
    download: async () => {
      downloading.set(true);
      progress.set({ received: 6_200_000, total: 10_000_000 });
    },
    restart: async () => {
      restartCalls.update((n) => n + 1);
      restarting.set(true);
    },
    dismiss: () => {
      dismissed.set(offer()?.version);
    },
    changeChannel: (next: ClientChannel) => {
      channel.set(next);
    },
    offerSig: offer,
    checkingSig: checking,
    downloadingSig: downloading,
    readySig: ready,
    restartingSig: restarting,
    failureSig: failure,
    dismissedSig: dismissed,
    progressSig: progress,
    restartCalls,
  };
  return state satisfies ClientUpdateNoticeState & typeof state;
}

function Fixture() {
  const host = createHost();
  const localFiles = createLocalFiles();
  const mockUpdate = createMockClientUpdate();

  const uiVersion = signal<UiVersion>("colorful");
  const showsWorkspace = signal(false);
  const forcedConnect = signal(false);
  const compatibilityOpen = signal(false);
  const settingsUpdatesOpen = signal(false);
  const outerModalOpen = signal(false);
  const nestedModalOpen = signal(false);
  const galleryIndex = signal<number | undefined>(undefined);
  const skeletonMode = signal<"none" | "main" | "backdrop">("none");

  const undoCount = signal(0);
  const cancelCount = signal(0);
  const retryCount = signal(0);
  const openCount = signal(0);
  const outerClosed = signal(0);
  const nestedClosed = signal(0);
  const connectCount = signal(0);
  const hostRetryCount = signal(0);

  let activeDeterminate: ProgressHandle | undefined;
  let activeIndeterminate: ProgressHandle | undefined;

  const upgradeCheckView: UpgradeCheckView = {
    version: "0.9.0",
    latest: "0.9.1",
    available: true,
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

  host.state.update((s) => ({
    ...s,
    status: "open",
    build: "0.9.0",
    ops: [
      "projects.readPath",
      "upgrade.check",
      "upgrade.start",
      "upgrade.cancel",
      "upgrade.setPrerelease",
    ],
    targets: {
      ...s.targets,
      upgrade: {
        version: 1,
        revisions: {},
        sections: {
          check: upgradeCheckView,
        },
      },
    },
  }));

  host.retry = () => {
    hostRetryCount.update((n) => n + 1);
  };

  host.call = (async (
    target: string,
    action: string,
    args: Record<string, unknown>,
  ) => {
    if (target === "projects" && action === "readPath") {
      const path = String(args.path ?? "");
      if (path === "/workspace/src") {
        const res: MachinePathContent = {
          kind: "directory",
          machine: { id: "m1", name: "mac-studio" },
          path: "/workspace/src",
          truncated: false,
          entries: [
            {
              kind: "file",
              name: "app.ts",
              path: "/workspace/src/app.ts",
              hidden: false,
            },
            {
              kind: "file",
              name: "README.md",
              path: "/workspace/src/README.md",
              hidden: false,
            },
          ],
        };
        return res;
      }
      if (path.endsWith(".md")) {
        const res: MachinePathContent = {
          kind: "text",
          machine: { id: "m1", name: "mac-studio" },
          path,
          text: "# Project Readme\n\nSee [app.ts](/workspace/src/app.ts).",
          size: 54,
          truncated: false,
        };
        return res;
      }
      const res: MachinePathContent = {
        kind: "text",
        machine: { id: "m1", name: "mac-studio" },
        path,
        text: "const a = 1;\nconst b = 2;\nexport const targetLine = a + b;\nconst c = 4;",
        size: 72,
        truncated: false,
      };
      return res;
    }
    return {};
  }) as typeof host.call;

  const layout = () =>
    windowSize().width < 600
      ? ("phone" as const)
      : windowSize().width < 1200
        ? ("tablet" as const)
        : ("desktop" as const);
  const nextUi = () =>
    isColorfulUiActive({
      layout: layout(),
      os: "macos",
      uiVersion: uiVersion(),
    });
  const c = () => palette(colorScheme());
  const fonts = () => ({ interface: "", mono: "" });

  const triggerToast = () =>
    showToast({
      title: "Message copied",
      body: "Ready to paste",
      tone: "green",
      action: {
        label: "Undo",
        onPress: () => undoCount.update((n) => n + 1),
      },
    });

  const triggerDeterminate = () => {
    activeDeterminate = startProgress({
      id: "export-job",
      icon: "file",
      title: "Exporting archive",
      detail: "18.4 MB of 29.6 MB",
      progress: 0.4,
      onCancel: () => cancelCount.update((n) => n + 1),
    });
  };

  const triggerIndeterminate = () => {
    activeIndeterminate = startProgress({
      id: "sync-job",
      icon: "refresh",
      title: "Syncing workspace",
      onCancel: () => cancelCount.update((n) => n + 1),
    });
  };

  const triggerHostError = () => {
    host.error.set("Can't reach the host");
    host.errorDetail.set("ECONNREFUSED 127.0.0.1:4312");
  };

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <LocalFiles.Provider value={localFiles}>
          <Palette.Provider value={c}>
            <Fonts.Provider value={fonts}>
              <Screen.Provider value={layout}>
                <SafeArea
                  testID="app-safe-area"
                  style={{ backgroundColor: c().canvas }}
                >
                  <View style={{ flex: 1, padding: space[16], gap: space[8] }}>
                    <Label>
                      {`UI:${uiVersion()} Workspace:${showsWorkspace() ? 1 : 0} Undo:${undoCount()} Cancel:${cancelCount()} Retry:${retryCount()} Open:${openCount()} OuterClosed:${outerClosed()} NestedClosed:${nestedClosed()} Connect:${connectCount()} HostRetry:${hostRetryCount()} RestartCalls:${mockUpdate.restartCalls()}`}
                    </Label>

                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Button
                        label="Toggle UI Version"
                        onPress={() =>
                          uiVersion.update((v) =>
                            v === "colorful" ? "minimalist" : "colorful",
                          )
                        }
                      />
                      <Button
                        label="Toggle Workspace"
                        onPress={() => showsWorkspace.update((v) => !v)}
                      />
                      <Button label="Show Toast" onPress={triggerToast} />
                      <Button
                        label="Show Warning Toast"
                        onPress={() =>
                          showToast({
                            title: "Rate limit near",
                            tone: "warning",
                          })
                        }
                      />
                      <Button
                        label="Start Determinate"
                        onPress={triggerDeterminate}
                      />
                      <Button
                        label="Advance Determinate"
                        onPress={() =>
                          activeDeterminate?.update({
                            progress: 0.75,
                            detail: "22.2 MB of 29.6 MB",
                          })
                        }
                      />
                      <Button
                        label="Complete With Path"
                        onPress={() =>
                          activeDeterminate?.complete({
                            title: "Archive exported",
                            path: "/tmp/eta-export.zip",
                            onOpen: () => openCount.update((n) => n + 1),
                            showWhenQuick: true,
                          })
                        }
                      />
                      <Button
                        label="Start Indeterminate"
                        onPress={triggerIndeterminate}
                      />
                      <Button
                        label="Fail Indeterminate"
                        onPress={() =>
                          activeIndeterminate?.fail({
                            title: "Sync failed",
                            detail: "Socket timeout",
                            onRetry: () => retryCount.update((n) => n + 1),
                          })
                        }
                      />
                      <Button
                        label="Trigger Host Error"
                        onPress={triggerHostError}
                      />
                      <Button
                        label="Open Outer Modal"
                        onPress={() => outerModalOpen.set(true)}
                      />
                    </View>

                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Button
                        label="Offer Client Update"
                        onPress={() => {
                          mockUpdate.dismissedSig.set(undefined);
                          mockUpdate.failureSig.set("");
                          mockUpdate.readySig.set(false);
                          mockUpdate.downloadingSig.set(false);
                          mockUpdate.restartingSig.set(false);
                          mockUpdate.checkingSig.set(false);
                          mockUpdate.progressSig.set(undefined);
                          mockUpdate.offerSig.set(appOffer);
                        }}
                      />
                      <Button
                        label="Client Checking"
                        onPress={() => mockUpdate.checkingSig.set(true)}
                      />
                      <Button
                        label="Client Download Indeterminate"
                        onPress={() => {
                          mockUpdate.offerSig.set(appOffer);
                          mockUpdate.checkingSig.set(false);
                          mockUpdate.downloadingSig.set(true);
                          mockUpdate.readySig.set(false);
                          mockUpdate.progressSig.set(undefined);
                        }}
                      />
                      <Button
                        label="Client Download 62%"
                        onPress={() => {
                          mockUpdate.offerSig.set(appOffer);
                          mockUpdate.checkingSig.set(false);
                          mockUpdate.downloadingSig.set(true);
                          mockUpdate.readySig.set(false);
                          mockUpdate.progressSig.set({
                            received: 6_200_000,
                            total: 10_000_000,
                          });
                        }}
                      />
                      <Button
                        label="Client Ready"
                        onPress={() => {
                          mockUpdate.downloadingSig.set(false);
                          mockUpdate.readySig.set(true);
                        }}
                      />
                      <Button
                        label="Client Restarting"
                        onPress={() => mockUpdate.restartingSig.set(true)}
                      />
                      <Button
                        label="Client Clear"
                        onPress={() => {
                          mockUpdate.offerSig.set(undefined);
                          mockUpdate.checkingSig.set(false);
                          mockUpdate.downloadingSig.set(false);
                          mockUpdate.readySig.set(false);
                          mockUpdate.restartingSig.set(false);
                          mockUpdate.progressSig.set(undefined);
                        }}
                      />
                      <Button
                        label="Schedule Client Clear"
                        onPress={() => {
                          setTimeout(() => {
                            mockUpdate.offerSig.set(undefined);
                            mockUpdate.checkingSig.set(false);
                            mockUpdate.downloadingSig.set(false);
                            mockUpdate.readySig.set(false);
                            mockUpdate.restartingSig.set(false);
                            mockUpdate.progressSig.set(undefined);
                          }, 500);
                        }}
                      />
                      <Button
                        label="Toggle Compatibility"
                        onPress={() => compatibilityOpen.update((v) => !v)}
                      />
                      <Button
                        label="Toggle Settings Updates"
                        onPress={() => settingsUpdatesOpen.update((v) => !v)}
                      />
                    </View>

                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Button
                        label="Host Download 50%"
                        onPress={() => {
                          const s: UpgradeStatusView = {
                            id: "upg-1",
                            state: "running",
                            phase: "downloading",
                            from: "0.9.0",
                            to: "0.9.1",
                            startedAt: Date.now(),
                            download: {
                              received: 5_000_000,
                              total: 10_000_000,
                            },
                            log: [],
                          };
                          host.upgrade.set(s);
                        }}
                      />
                      <Button
                        label="Host Stopping"
                        onPress={() => {
                          host.upgradeUnreachable.set(true);
                          const s: UpgradeStatusView = {
                            id: "upg-1",
                            state: "running",
                            phase: "stopping",
                            from: "0.9.0",
                            to: "0.9.1",
                            startedAt: Date.now(),
                            log: [],
                          };
                          host.upgrade.set(s);
                        }}
                      />
                      <Button
                        label="Host Verifying"
                        onPress={() => {
                          const s: UpgradeStatusView = {
                            id: "upg-1",
                            state: "running",
                            phase: "verifying",
                            from: "0.9.0",
                            to: "0.9.1",
                            startedAt: Date.now(),
                            log: [],
                          };
                          host.upgrade.set(s);
                        }}
                      />
                      <Button
                        label="Host Rolled Back"
                        onPress={() => {
                          host.upgradeUnreachable.set(false);
                          const s: UpgradeStatusView = {
                            id: "upg-2",
                            state: "running",
                            phase: "restarting",
                            from: "0.9.0",
                            to: "0.9.2",
                            startedAt: Date.now(),
                            log: [],
                          };
                          host.upgrade.set(s);
                          setTimeout(() => {
                            host.upgrade.set({
                              ...s,
                              state: "rolled-back",
                              phase: "rolling-back",
                              error: "Healthcheck timed out",
                              finishedAt: Date.now(),
                            });
                          }, 0);
                        }}
                      />
                      <Button
                        label="Host Broken"
                        onPress={() => {
                          host.upgradeUnreachable.set(false);
                          const s: UpgradeStatusView = {
                            id: "upg-3",
                            state: "running",
                            phase: "restarting",
                            from: "0.9.0",
                            to: "0.9.3",
                            startedAt: Date.now(),
                            log: [],
                          };
                          host.upgrade.set(s);
                          setTimeout(() => {
                            host.upgrade.set({
                              ...s,
                              state: "broken",
                              phase: "rolling-back",
                              error: "Disk full during restore",
                              finishedAt: Date.now(),
                            });
                          }, 0);
                        }}
                      />
                      <Button
                        label="Host Clear"
                        onPress={() => {
                          host.upgradeUnreachable.set(false);
                          host.upgrade.set(undefined);
                        }}
                      />
                      <Button
                        label="Schedule Host Upgrade Sequence"
                        onPress={() => {
                          setTimeout(() => uiVersion.set("minimalist"), 1000);
                          setTimeout(() => uiVersion.set("colorful"), 2000);
                          setTimeout(() => {
                            host.upgradeUnreachable.set(false);
                            const s: UpgradeStatusView = {
                              id: "upg-1",
                              state: "done",
                              phase: "verifying",
                              from: "0.9.0",
                              to: "0.9.1",
                              startedAt: Date.now() - 360_000,
                              finishedAt: Date.now(),
                              log: [],
                            };
                            host.upgrade.set(s);
                          }, 6 * 60_000);
                        }}
                      />
                    </View>

                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Button
                        label="Open File Viewer"
                        onPress={() =>
                          localFiles.openPath({
                            path: "/workspace/src/app.ts",
                            line: 3,
                          })
                        }
                      />
                      <Button
                        label="Open Markdown Viewer"
                        onPress={() =>
                          localFiles.openPath({
                            path: "/workspace/src/README.md",
                          })
                        }
                      />
                      <Button
                        label="Open Directory Viewer"
                        onPress={() =>
                          localFiles.openPath({
                            path: "/workspace/src",
                          })
                        }
                      />
                      <Button
                        label="Open Lightbox Gallery"
                        onPress={() => galleryIndex.set(0)}
                      />
                      <Button
                        label="Skeleton Main"
                        onPress={() => skeletonMode.set("main")}
                      />
                      <Button
                        label="Skeleton Backdrop"
                        onPress={() => skeletonMode.set("backdrop")}
                      />
                      <Button
                        label="Skeleton Hide"
                        onPress={() => skeletonMode.set("none")}
                      />
                    </View>

                    <If when={settingsUpdatesOpen()}>
                      <UpdatesSection
                        onConnect={() => connectCount.update((n) => n + 1)}
                        clientUpdateState={mockUpdate}
                        clientUpdatable
                      />
                    </If>

                    <If when={skeletonMode() !== "none"}>
                      <View style={{ flex: 1, minHeight: 420 }}>
                        <If
                          when={nextUi()}
                          else={
                            <WorkspaceSkeleton
                              layout={layout()}
                              backdrop={skeletonMode() === "backdrop"}
                            />
                          }
                        >
                          <NextWorkspaceSkeleton
                            backdrop={skeletonMode() === "backdrop"}
                          />
                        </If>
                      </View>
                    </If>
                  </View>

                  <If when={outerModalOpen()}>
                    <Modal
                      testID="test-outer-modal"
                      title="Outer Next Modal"
                      onClose={() => {
                        outerModalOpen.set(false);
                        outerClosed.update((n) => n + 1);
                      }}
                    >
                      <View style={{ gap: space[8] }}>
                        <View
                          style={{ ...row, flexWrap: "wrap", gap: space[8] }}
                        >
                          <Button label="Modal Toast" onPress={triggerToast} />
                          <Button
                            label="Modal Progress"
                            onPress={triggerDeterminate}
                          />
                          <Button
                            label="Modal Host Error"
                            onPress={triggerHostError}
                          />
                          <Button
                            label="Open Nested Modal"
                            onPress={() => nestedModalOpen.set(true)}
                          />
                        </View>
                        <If when={nestedModalOpen()}>
                          <Modal
                            testID="test-nested-modal"
                            title="Nested Next Modal"
                            onClose={() => {
                              nestedModalOpen.set(false);
                              nestedClosed.update((n) => n + 1);
                            }}
                          >
                            <View
                              style={{
                                ...row,
                                flexWrap: "wrap",
                                gap: space[8],
                              }}
                            >
                              <Button
                                label="Nested Toast"
                                onPress={triggerToast}
                              />
                              <Button
                                label="Nested Progress"
                                onPress={triggerDeterminate}
                              />
                              <Button
                                label="Nested Host Error"
                                onPress={triggerHostError}
                              />
                            </View>
                          </Modal>
                        </If>
                      </View>
                    </Modal>
                  </If>

                  <If when={!forcedConnect()}>
                    <If
                      when={nextUi()}
                      else={
                        <HostRestartScreen
                          onConnect={() => connectCount.update((n) => n + 1)}
                        />
                      }
                    >
                      <NextHostRestartScreen
                        onConnect={() => connectCount.update((n) => n + 1)}
                      />
                    </If>
                  </If>

                  <If when={nextUi()} else={<ClientUpdateScreen />}>
                    <NextClientUpdateScreen update={mockUpdate} />
                  </If>

                  <If when={compatibilityOpen()}>
                    <If
                      when={nextUi()}
                      else={
                        <View testID="legacy-compatibility-notice">
                          <Label>Legacy compatibility warning</Label>
                        </View>
                      }
                    >
                      <NextDesktopCompatibilityNotice
                        applicationVersion="0.1.0"
                        onDismiss={() => compatibilityOpen.set(false)}
                      />
                    </If>
                  </If>

                  <If
                    when={nextUi()}
                    else={
                      <ClientUpdateNotice
                        update={
                          mockUpdate as unknown as ReturnType<
                            typeof createClientUpdate
                          >
                        }
                      />
                    }
                  >
                    <NextClientUpdateNotice
                      platformKind="desktop"
                      update={mockUpdate}
                    />
                  </If>
                </SafeArea>

                <If when={nextUi()} else={<NotificationHost />}>
                  <NextNotificationHost />
                </If>
                <If
                  when={nextUi()}
                  else={<LocalFileViewer layout={layout()} />}
                >
                  <NextLocalFileViewer />
                </If>
                <NextLightbox
                  pictures={() => galleryPictures}
                  index={galleryIndex}
                  onIndex={galleryIndex.set}
                />
              </Screen.Provider>
            </Fonts.Provider>
          </Palette.Provider>
        </LocalFiles.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(Fixture);
