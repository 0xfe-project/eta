import { mount, signal, View } from "nsh";
import { MenuFrame, MenuRow } from "../../src/components/menu";
import { Screen } from "../../src/components/theme";
import {
  Modal as NextModal,
  NextBottomSheet,
  NextFullscreenOverlay,
  NextPopover,
  NextSelect,
  NextText,
} from "../../src/next/ui";
import {
  dispatchBackProgress,
  exitAppOnBack,
  isProgressListenerAttached,
  registerBackHandler,
} from "../../src/shared/back-handler";
import { palette, Palette } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";
import { Modal as LegacyModal } from "../../src/ui/dialog";
import { Popover as LegacyPopover } from "../../src/ui/popover";

function Fixture() {
  const exitCount = signal(0);
  const lastEvent = signal("idle");

  // Scenario 1: Next Modal + nested NextPopover/NextSelect + busy guard
  const nextModalOpen = signal(false);
  const nextModalBusy = signal(false);
  const nextPopoverOpen = signal(false);
  const nextSelectVal = signal("a");

  // Scenario 2: NextBottomSheet with docked step-back + busy guard
  const nextSheetOpen = signal(false);
  const nextSheetStep = signal(1);
  const nextSheetBusy = signal(false);
  const sheetPopoverOpen = signal(false);
  const sheetSelectVal = signal("a");

  // Scenario 3: NextFullscreenOverlay
  const fsOpen = signal(false);
  const fsDismissible = signal(false);

  // Scenario 4: Full priority chain mirroring NextWorkspace phone journey
  const chainActive = signal(false);
  const narrowSidebar = signal(false);
  const rightSheetDockedTask = signal("");
  const rightSheetOpen = signal(false);
  const phoneChatOpen = signal(false);
  const page = signal<"chat" | "more" | "tasks" | "settings">("chat");
  const settingsSectionOpen = signal(false);
  const taskDetailOpen = signal(false);

  registerBackHandler({
    priority: "detail",
    enabled: () => chainActive() && taskDetailOpen(),
    onBack: () => {
      taskDetailOpen.set(false);
      lastEvent.set("closed-task-detail");
      return true;
    },
  });
  registerBackHandler({
    priority: "detail",
    enabled: () =>
      chainActive() && page() === "settings" && settingsSectionOpen(),
    onBack: () => {
      settingsSectionOpen.set(false);
      lastEvent.set("closed-settings-section");
      return true;
    },
  });
  registerBackHandler({
    priority: "navigation",
    enabled: () =>
      chainActive() &&
      ((page() === "chat" && phoneChatOpen()) ||
        page() === "tasks" ||
        page() === "more" ||
        page() === "settings"),
    onBack: () => {
      if (page() === "settings") {
        page.set("chat");
        lastEvent.set("settings-to-chat");
        return true;
      }
      if (page() === "tasks") {
        page.set("more");
        lastEvent.set("tasks-to-more");
        return true;
      }
      phoneChatOpen.set(false);
      if (page() !== "chat") {
        page.set("chat");
        lastEvent.set("more-to-chat");
      } else {
        lastEvent.set("chat-to-list");
      }
      return true;
    },
  });
  registerBackHandler({
    priority: "root",
    onBack: () => {
      exitCount.update((n) => n + 1);
      lastEvent.set("exit-app");
      exitAppOnBack();
      return true;
    },
  });

  // Scenario 5: Legacy modalFocus Modal on tablet + nested Popover
  const legacyFocusModalOpen = signal(false);
  const legacyPopoverOpen = signal(false);

  // Scenario 6: Legacy MenuFrame sheet
  const legacyMenuOpen = signal(false);

  // Scenario 7: Legacy Onboard-style non-dismissible Modal with onBack
  const onboardOpen = signal(false);
  const onboardStep = signal(2);
  const onboardWorking = signal(false);

  // Scenario 8: Predictive Back scrub / cancel / end helpers
  const runScrubCancel = () => {
    dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" });
    dispatchBackProgress({ phase: "move", progress: 0.6, edge: "left" });
    dispatchBackProgress({ phase: "cancel", progress: 0.6, edge: "left" });
  };
  const runScrubHold = () => {
    dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" });
    dispatchBackProgress({ phase: "move", progress: 0.7, edge: "left" });
  };
  const runScrubEnd = () => {
    dispatchBackProgress({ phase: "start", progress: 0.1, edge: "left" });
    dispatchBackProgress({ phase: "move", progress: 0.85, edge: "left" });
    dispatchBackProgress({ phase: "end", progress: 0.85, edge: "left" });
  };
  const drawerProgressCount = signal(0);
  const lastDrawerPhase = signal("none");
  registerBackHandler({
    priority: "drawer",
    enabled: () => chainActive() && narrowSidebar(),
    onBack: () => {
      narrowSidebar.set(false);
      lastEvent.set("closed-narrow-sidebar");
      return true;
    },
    onProgress: (ev) => {
      drawerProgressCount.update((n) => n + 1);
      lastDrawerPhase.set(`${ev.phase}:${ev.progress.toFixed(1)}`);
    },
  });

  const btn = (id: string, label: string, onPress: () => void) => (
    <View
      testID={id}
      role="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ padding: space[8] }}
    >
      <NextText variant="small">{label}</NextText>
    </View>
  );

  return (
    <Palette.Provider value={() => palette("light")}>
      <Screen.Provider value={() => "phone"}>
        <View
          testID="root"
          style={{ flex: 1, padding: space[8], gap: space[4] }}
        >
          <NextText variant="caption">{`event:${lastEvent()}`}</NextText>
          <NextText variant="caption">{`exits:${exitCount()}`}</NextText>
          <NextText variant="caption">
            {`progressAttached:${isProgressListenerAttached()}`}
          </NextText>
          <NextText variant="caption">
            {`drawerProg:${drawerProgressCount()}|${lastDrawerPhase()}`}
          </NextText>
          <NextText variant="caption">
            {`page:${page()}|chat:${phoneChatOpen()}|task:${taskDetailOpen()}|sec:${settingsSectionOpen()}|sb:${narrowSidebar()}|rs:${rightSheetOpen()}|rt:${rightSheetDockedTask()}`}
          </NextText>

          {btn("open-next-modal", "Open Next Modal", () => {
            nextModalBusy.set(false);
            nextModalOpen.set(true);
          })}
          {btn("open-next-modal-busy", "Open Busy Next Modal", () => {
            nextModalBusy.set(true);
            nextModalOpen.set(true);
          })}
          {btn("open-next-sheet", "Open Next Sheet", () => {
            nextSheetStep.set(2);
            nextSheetBusy.set(false);
            nextSheetOpen.set(true);
          })}
          {btn("open-fs-locked", "Open Locked Overlay", () => {
            fsDismissible.set(false);
            fsOpen.set(true);
          })}
          {btn("open-fs-dismissible", "Open Dismissible Overlay", () => {
            fsDismissible.set(true);
            fsOpen.set(true);
          })}
          {btn("start-chain", "Start Phone Chain", () => {
            chainActive.set(true);
            narrowSidebar.set(true);
            rightSheetOpen.set(true);
            rightSheetDockedTask.set("t-1");
            phoneChatOpen.set(true);
            page.set("chat");
            taskDetailOpen.set(false);
            settingsSectionOpen.set(false);
          })}
          {btn("chain-go-tasks", "Chain Tasks Detail", () => {
            chainActive.set(true);
            page.set("tasks");
            taskDetailOpen.set(true);
          })}
          {btn("chain-go-settings", "Chain Settings Section", () => {
            chainActive.set(true);
            page.set("settings");
            settingsSectionOpen.set(true);
          })}
          {btn("open-legacy-focus-modal", "Open Legacy Focus Modal", () => {
            legacyFocusModalOpen.set(true);
          })}
          {btn("open-onboard", "Open Onboard", () => {
            onboardStep.set(2);
            onboardWorking.set(false);
            onboardOpen.set(true);
          })}
          {btn("open-legacy-menu", "Open Legacy Menu", () => {
            legacyMenuOpen.set(true);
          })}
          {btn("pb-scrub-hold", "PB Scrub Hold", runScrubHold)}
          {btn("open-drawer-only", "Open Drawer Only", () => {
            chainActive.set(true);
            narrowSidebar.set(true);
            rightSheetOpen.set(false);
            rightSheetDockedTask.set("");
            phoneChatOpen.set(false);
            page.set("chat");
          })}

          <MenuFrame
            open={legacyMenuOpen()}
            onOpenChange={legacyMenuOpen.set}
            popupStyle={{ padding: space[4] }}
            trigger={
              <View>
                <NextText variant="small">Legacy Menu Anchor</NextText>
              </View>
            }
          >
            <MenuRow
              label="Menu Option A"
              style={{ padding: space[8] }}
              onSelect={() => legacyMenuOpen.set(false)}
            >
              <NextText variant="small">Menu Option A</NextText>
            </MenuRow>
          </MenuFrame>

          <If when={nextModalOpen()}>
            <NextModal
              testID="test-next-modal"
              title="Next Modal"
              dismissible={!nextModalBusy()}
              onClose={() => nextModalOpen.set(false)}
            >
              <View style={{ gap: space[8] }}>
                {btn("toggle-modal-busy", "Unlock Modal", () => {
                  nextModalBusy.set(false);
                })}
                {btn("modal-pb-cancel", "Modal PB Cancel", runScrubCancel)}
                {btn("modal-pb-end", "Modal PB End", runScrubEnd)}
                <NextPopover
                  open={nextPopoverOpen()}
                  onOpenChange={nextPopoverOpen.set}
                  trigger={
                    <View testID="nested-popover-trigger" role="button">
                      <NextText variant="small">Open Nested Popover</NextText>
                    </View>
                  }
                >
                  <View testID="nested-popover-body">
                    <NextText variant="small">Nested Popover Content</NextText>
                  </View>
                </NextPopover>
                <NextSelect
                  testID="nested-select-trigger"
                  popupTestID="nested-select-popup"
                  label="Pick Option"
                  value={nextSelectVal()}
                  options={[
                    { value: "a", label: "Alpha" },
                    { value: "b", label: "Beta" },
                  ]}
                  onChange={nextSelectVal.set}
                />
              </View>
            </NextModal>
          </If>

          <If when={nextSheetOpen()}>
            <NextBottomSheet
              testID="test-next-sheet"
              dismissible={!nextSheetBusy()}
              onEscape={() => {
                if (nextSheetStep() > 1) {
                  nextSheetStep.set(1);
                  return true;
                }
                return false;
              }}
              onClose={() => nextSheetOpen.set(false)}
            >
              {() => (
                <View style={{ gap: space[8], padding: space[16] }}>
                  <NextText variant="small">
                    {`sheet-step:${nextSheetStep()}`}
                  </NextText>
                  {btn("sheet-lock", "Lock Sheet", () =>
                    nextSheetBusy.set(true),
                  )}
                  {btn("sheet-unlock", "Unlock Sheet", () =>
                    nextSheetBusy.set(false),
                  )}
                  {btn("sheet-pb-cancel", "Sheet PB Cancel", runScrubCancel)}
                  {btn("sheet-pb-end", "Sheet PB End", runScrubEnd)}
                  <NextPopover
                    open={sheetPopoverOpen()}
                    onOpenChange={sheetPopoverOpen.set}
                    trigger={
                      <View testID="sheet-popover-trigger" role="button">
                        <NextText variant="small">Open Sheet Popover</NextText>
                      </View>
                    }
                  >
                    <View testID="sheet-popover-body">
                      <NextText variant="small">Sheet Popover Content</NextText>
                    </View>
                  </NextPopover>
                  <NextSelect
                    testID="sheet-select-trigger"
                    popupTestID="sheet-select-popup"
                    label="Sheet Option"
                    value={sheetSelectVal()}
                    options={[
                      { value: "a", label: "Alpha" },
                      { value: "b", label: "Beta" },
                    ]}
                    onChange={sheetSelectVal.set}
                  />
                </View>
              )}
            </NextBottomSheet>
          </If>

          <If when={fsOpen()}>
            <NextFullscreenOverlay
              dismissible={fsDismissible()}
              onDismiss={() => fsOpen.set(false)}
            >
              <View testID="test-fs-overlay">
                <NextText variant="small">Fullscreen Overlay</NextText>
                {btn("fs-allow-dismiss", "Allow Dismiss", () =>
                  fsDismissible.set(true),
                )}
                {btn("fs-pb-cancel", "FS PB Cancel", runScrubCancel)}
                {btn("fs-pb-end", "FS PB End", runScrubEnd)}
              </View>
            </NextFullscreenOverlay>
          </If>

          <If when={chainActive() && rightSheetOpen()}>
            <NextBottomSheet
              testID="chain-right-sheet"
              onEscape={() => {
                if (rightSheetDockedTask()) {
                  rightSheetDockedTask.set("");
                  lastEvent.set("closed-sheet-docked-task");
                  return true;
                }
                return false;
              }}
              onClose={() => {
                rightSheetOpen.set(false);
                lastEvent.set("closed-right-sheet");
              }}
            >
              {() => (
                <View style={{ padding: space[16] }}>
                  <NextText variant="small">
                    {`right-task:${rightSheetDockedTask()}`}
                  </NextText>
                </View>
              )}
            </NextBottomSheet>
          </If>

          <If when={legacyFocusModalOpen()}>
            <LegacyModal
              title="Legacy Focus Modal"
              modalFocus
              onClose={() => legacyFocusModalOpen.set(false)}
            >
              <View style={{ padding: space[16], gap: space[8] }}>
                <View testID="legacy-focus-body">
                  <NextText variant="small">Legacy Tablet Modal Body</NextText>
                </View>
                <LegacyPopover
                  open={legacyPopoverOpen()}
                  onOpenChange={legacyPopoverOpen.set}
                  trigger={
                    <View testID="legacy-popover-trigger" role="button">
                      <NextText variant="small">Open Legacy Popover</NextText>
                    </View>
                  }
                >
                  <View testID="legacy-popover-body">
                    <NextText variant="small">Legacy Popover Content</NextText>
                  </View>
                </LegacyPopover>
              </View>
            </LegacyModal>
          </If>

          <If when={onboardOpen()}>
            <LegacyModal
              title="Setup"
              dismissible={false}
              onClose={() => onboardOpen.set(false)}
              onBack={() => {
                if (onboardWorking()) return true;
                if (onboardStep() > 1) {
                  onboardStep.update((s) => s - 1);
                  return true;
                }
                onboardOpen.set(false);
                return true;
              }}
            >
              <View style={{ padding: space[16], gap: space[8] }}>
                <View testID="onboard-step">
                  <NextText variant="small">
                    {`onboard-step:${onboardStep()}`}
                  </NextText>
                </View>
                {btn("onboard-busy", "Set Working", () =>
                  onboardWorking.set(true),
                )}
                {btn("onboard-idle", "Set Idle", () =>
                  onboardWorking.set(false),
                )}
              </View>
            </LegacyModal>
          </If>
        </View>
      </Screen.Provider>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
