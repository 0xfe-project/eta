import type {
  AgentRuntimeAccount,
  AgentRuntimeInfo,
  BoardTaskView,
  ConversationSummary,
  MachineView,
  PrivateNetworkEntryReason,
  ProviderUsage,
  TaskBoardSettings,
} from "@eta/client-contracts";
import type { JSX, NotificationPermission } from "nsh";
import type { Message } from "../../../i18n";
import type {
  MacPermission,
  PermissionReading,
} from "../../../services/mac-permissions";
import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../../../shared/appearance-types";
import type { Flavor, PaletteId } from "../../../shared/palettes";
import {
  CROSS_GROUP_MODES,
  DEFAULT_TASK_ARCHIVE_DAYS,
  MAX_AUTO_WAKE_LIMIT,
  TASK_ARCHIVE_DAYS,
  TASK_DRAFT_TIMEOUT_ACTIONS,
  TASK_DRAFT_TIMEOUT_MINUTES,
} from "@eta/client-contracts";
import {
  cleanup,
  colorScheme,
  effect,
  platform,
  signal,
  untracked,
  View,
} from "nsh";
import { agentsApi } from "../../../api/domains/agents";
import { conversationsApi } from "../../../api/domains/conversations";
import { tasksApi } from "../../../api/domains/tasks";
import { useSubmit } from "../../../api/use-submit";
import {
  iconVariantPreference,
  setActiveIconVariant,
} from "../../../app/appearance-preferences";
import { useNextLineEnabled } from "../../../app/next-line";
import {
  desktopWindow,
  setWindowTransparency,
  transparentNavigation,
} from "../../../desktop/material";
import {
  formatLocale,
  languageChoices,
  LanguageSettings,
  uiText,
  useText,
} from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import {
  createPermissionReading,
  macPermissions,
  onMac,
  openPermissionSettings,
  openPrivacySettings,
  requestable,
  requestPermission,
} from "../../../services/mac-permissions";
import { pictureModes, PictureModes } from "../../../services/picture-mode";
import { logProblem, problemText } from "../../../services/problem-text";
import {
  processDetails,
  ProcessDetails,
} from "../../../services/process-detail";
import {
  askPermission,
  permission,
} from "../../../services/system-notifications";
import { askRuntimes, LOGIN_COMMANDS } from "../../../shared/agent-runtimes";
import {
  formatBrowserName,
  listInstalledBrowsers,
  preferredBrowser,
  setPreferredBrowser,
  SYSTEM_BROWSER_ID,
} from "../../../shared/browsers";
import { localTime, percentText } from "../../../shared/model-quota";
import {
  usePrivateNetworkSettings,
  useWebSearchSettings,
} from "../../../shared/network-settings";
import { flavors, paletteIds } from "../../../shared/palettes";
import {
  autoCollapseLongReplies,
  setAutoCollapseLongReplies,
} from "../../../shared/reply-collapse";
import {
  acpMachines,
  acpReachable,
  parsePrivateNetworkError,
} from "../../../shared/settings-builders";
import { useTaskSettings } from "../../../shared/task-settings";
import { Fonts, palette, row } from "../../../shared/theme";
import { border, radius, space } from "../../../shared/tokens";
import { WEB_SEARCH_PROVIDER_OPTIONS } from "../../../shared/web-search";
import { KubaiIcon, Modal, NextText, SegControl, TaskGlyph } from "../../ui";
import { NextFontPicker } from "./next-font-picker";
import {
  SetButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const minutesInputWidth = 68;
const confirmModalWidth = 440;
const useLang = () => () => (formatLocale().startsWith("zh") ? "zh" : "en");

const paletteLabels: Record<PaletteId, Message> = {
  default: "paletteDefault",
  catppuccin: "paletteCatppuccin",
  dracula: "paletteDracula",
  nord: "paletteNord",
  gruvbox: "paletteGruvbox",
  tokyoNight: "paletteTokyoNight",
  solarized: "paletteSolarized",
  rosePine: "paletteRosePine",
  one: "paletteOne",
};

const flavorNames: Record<Flavor, string> = {
  frappe: "Frappé",
  macchiato: "Macchiato",
  mocha: "Mocha",
};

const widthLabels: Record<ChatWidth, Message> = {
  "extra-narrow": "extraNarrow",
  compact: "narrow",
  standard: "standard",
  wide: "full",
};

const processDetailLabels = {
  brief: "processBrief",
  standard: "standard",
  detailed: "processDetailed",
} as const;

const privateNetErrorKey: Record<
  PrivateNetworkEntryReason,
  Parameters<typeof uiText>[0]
> = {
  syntax: "privateNetworkSyntax",
  url: "privateNetworkUrl",
  port: "privateNetworkPort",
  prefix: "privateNetworkPrefix",
  never: "privateNetworkNever",
  loopback: "privateNetworkLoopbackEntry",
};

export interface AppearanceSectionProps {
  theme: Theme;
  onTheme: (mode: Theme) => void;
  paletteId: PaletteId;
  onPalette: (id: PaletteId) => void;
  flavor: Flavor;
  onFlavor: (flavor: Flavor) => void;
  chatWidth: ChatWidth;
  onChatWidth: (width: ChatWidth) => void;
  chatRail: boolean;
  onChatRail: (on: boolean) => void;
  scrollableTiling?: boolean;
  onScrollableTiling?: (on: boolean) => void;
  onFonts: (fonts: { interface: string; mono: string }) => void;
  uiVersion: UiVersion;
  onUiVersion: (version: UiVersion) => void;
  iconVariant?: IconVariant;
  onIconVariant?: (variant: IconVariant) => void;
}

export function AppearanceSection(props: AppearanceSectionProps) {
  const text = useText();
  const nextLine = useNextLineEnabled();
  const lang = useLang();
  const language = LanguageSettings();
  const pictures = PictureModes();
  const process = ProcessDetails();
  const fonts = Fonts();
  const browsers = listInstalledBrowsers();
  const browserValue = () => {
    const current = preferredBrowser();
    if (
      current === SYSTEM_BROWSER_ID ||
      browsers.some((b) => b.id === current)
    ) {
      return current;
    }
    return SYSTEM_BROWSER_ID;
  };

  const ifaceInvalid = signal(false);
  const ifaceUnavailable = signal(false);
  const monoInvalid = signal(false);
  const monoUnavailable = signal(false);

  function updateFont(kind: "interface" | "mono", family: string) {
    if (family !== fonts()[kind]) {
      props.onFonts({ ...fonts(), [kind]: family });
    }
  }

  return (
    <View testID="next-settings-appearance" style={{ gap: space[24] }}>
      <SetSection title={lang() === "zh" ? "界面主题" : "Interface & Theme"}>
        <View>
          <SetRow
            searchRowId="appearance-theme"
            title={text("colorMode")}
            description={
              lang() === "zh"
                ? "跟随系统、浅色或深色主题"
                : "Follow system, light, or dark appearance"
            }
            trailing={
              <SegControl
                testID="next-settings-theme-seg"
                value={props.theme}
                options={[
                  { value: "system", label: text("system") },
                  { value: "light", label: text("light") },
                  { value: "dark", label: text("dark") },
                ]}
                onChange={props.onTheme}
              />
            }
          />
          <If when={desktopWindow}>
            <SetRow
              divider
              title={text("windowMaterial")}
              description={text(
                platform.os === "linux"
                  ? "linuxMaterialHint"
                  : "windowMaterialHint",
              )}
              trailing={
                <SetToggle
                  testID="settings-window-transparency"
                  label={text("windowMaterial")}
                  checked={transparentNavigation()}
                  onChange={setWindowTransparency}
                />
              }
            />
          </If>
          <SetRow
            divider
            searchRowId="appearance-ui-version"
            title={text("uiVersion")}
            description={text("uiVersionHint")}
            trailing={
              <SegControl
                testID="next-settings-ui-version-seg"
                value={props.uiVersion}
                options={[
                  { value: "colorful", label: text("uiVersionColorful") },
                  { value: "minimalist", label: text("uiVersionMinimalist") },
                ]}
                onChange={props.onUiVersion}
              />
            }
          />
          <SetRow
            divider
            searchRowId="appearance-icons"
            title={text("iconVariant")}
            description={text("iconVariantHint")}
            trailing={
              <SegControl
                testID="next-settings-icon-variant-seg"
                value={props.iconVariant ?? iconVariantPreference()}
                options={[
                  { value: "colorful", label: text("iconVariantColorful") },
                  { value: "duotone", label: text("iconVariantDuotone") },
                  { value: "mono", label: text("iconVariantMono") },
                ]}
                onChange={(next) =>
                  (props.onIconVariant ?? setActiveIconVariant)(next)
                }
              />
            }
          />
          <SetRow
            divider
            searchRowId="appearance-palette"
            title={text("palette")}
            description={
              lang() === "zh"
                ? "应用全局语义色板（默认 / Catppuccin / Nord 等）"
                : "Apply global semantic color palette"
            }
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <View style={{ ...row, gap: space[4] }}>
                  <Each
                    of={(() => {
                      const pal = palette(
                        colorScheme(),
                        props.paletteId,
                        props.flavor,
                      );
                      return [
                        pal.canvas,
                        pal.ink,
                        pal.blue,
                        pal.green,
                        pal.warning,
                        pal.red,
                      ] as const;
                    })()}
                  >
                    {(swatch) => (
                      <View
                        style={{
                          width: space[12],
                          height: space[12],
                          borderRadius: radius.sm,
                          borderWidth: border.hair,
                          borderColor: palette(
                            colorScheme(),
                            props.paletteId,
                            props.flavor,
                          ).strong,
                          backgroundColor: swatch(),
                        }}
                      />
                    )}
                  </Each>
                </View>
                <SetSelect
                  testID="next-settings-palette-select"
                  label={text("palette")}
                  value={props.paletteId}
                  options={paletteIds.map((id) => ({
                    value: id,
                    label: text(paletteLabels[id]),
                  }))}
                  onChange={props.onPalette}
                />
              </View>
            }
          />
          <If when={props.paletteId === "catppuccin"}>
            <SetRow
              divider
              title={text("flavor")}
              description={text("flavorHint")}
              trailing={
                <SetSelect
                  label={text("flavor")}
                  value={props.flavor}
                  options={flavors.map((f) => ({
                    value: f,
                    label: flavorNames[f],
                  }))}
                  onChange={props.onFlavor}
                />
              }
            />
          </If>
          <If when={language}>
            {(setting) => (
              <SetRow
                divider
                searchRowId="appearance-language"
                title={text("language")}
                description={
                  lang() === "zh"
                    ? "客户端界面显示语言"
                    : "Client interface display language"
                }
                trailing={
                  <SetSelect
                    testID="next-settings-language-select"
                    label={text("language")}
                    value={setting().preference()}
                    options={languageChoices.map((choice) => ({
                      value: choice,
                      label:
                        choice === "system"
                          ? text("languageSystem")
                          : choice === "zh"
                            ? "简体中文"
                            : "English",
                    }))}
                    onChange={setting().set}
                  />
                }
              />
            )}
          </If>
          <If when={browsers.length > 0}>
            <SetRow
              divider
              title={uiText("preferredBrowser")}
              description={uiText("preferredBrowserHint")}
              trailing={
                <SetSelect
                  testID="next-settings-browser-select"
                  label={uiText("preferredBrowser")}
                  value={browserValue()}
                  options={[
                    {
                      value: SYSTEM_BROWSER_ID,
                      label: uiText("browserSystemDefault"),
                    },
                    ...browsers.map((browser) => ({
                      value: browser.id,
                      label: formatBrowserName(browser, browsers),
                      ...(browser.isDefault
                        ? { badge: uiText("browserDefaultBadge") }
                        : {}),
                    })),
                  ]}
                  onChange={setPreferredBrowser}
                />
              }
            />
          </If>
        </View>
      </SetSection>

      <SetSection title={lang() === "zh" ? "对话与阅读" : "Chat & Reading"}>
        <SetRow
          title={text("chatWidth")}
          description={text("chatWidthHint")}
          trailing={
            <SetSelect
              label={text("chatWidth")}
              value={props.chatWidth}
              options={(
                ["extra-narrow", "compact", "standard", "wide"] as const
              ).map((w) => ({
                value: w,
                label: text(widthLabels[w]),
              }))}
              onChange={props.onChatWidth}
            />
          }
        />
        <SetRow
          divider
          title={text("conversationRail")}
          description={text("conversationRailHint")}
          trailing={
            <SetToggle
              testID="next-settings-chat-rail-toggle"
              label={text("conversationRail")}
              checked={props.chatRail}
              onChange={props.onChatRail}
            />
          }
        />
        <If when={props.onScrollableTiling}>
          {(onToggle) => (
            <SetRow
              divider
              searchRowId="appearance-scrollable-tiling"
              title={text("scrollableTiling")}
              description={text("scrollableTilingHint")}
              trailing={
                <SetToggle
                  testID="next-settings-scrollable-tiling-toggle"
                  label={text("scrollableTiling")}
                  checked={Boolean(props.scrollableTiling)}
                  onChange={onToggle()}
                />
              }
            />
          )}
        </If>
        <SetRow
          divider
          title={text("processDetail")}
          description={text("processDetailHint")}
          trailing={
            <SegControl
              testID="next-settings-process-detail-seg"
              value={process.detail()}
              options={processDetails.map((d) => ({
                value: d,
                label: text(processDetailLabels[d]),
              }))}
              onChange={process.set}
            />
          }
        />
        <SetRow
          divider
          title={text("picturesInMessages")}
          description={text("picturesInMessagesHint")}
          trailing={
            <SegControl
              value={pictures.mode()}
              options={pictureModes.map((m) => ({
                value: m,
                label: text(
                  m === "compact" ? "picturesCompact" : "picturesExpanded",
                ),
              }))}
              onChange={pictures.set}
            />
          }
        />
        <SetRow
          divider
          searchRowId="appearance-auto-collapse-long-replies"
          title={text("autoCollapseLongReplies")}
          description={text("autoCollapseLongRepliesHint")}
          trailing={
            <SetToggle
              label={text("autoCollapseLongReplies")}
              checked={autoCollapseLongReplies()}
              onChange={setAutoCollapseLongReplies}
            />
          }
        />
      </SetSection>

      <SetSection title={lang() === "zh" ? "字体" : "Typography"}>
        <SetRow
          title={text("interfaceFont")}
          description={
            ifaceInvalid()
              ? text("invalidFont")
              : ifaceUnavailable()
                ? text("fontListUnavailable")
                : text("interfaceFontHint")
          }
          trailing={
            <NextFontPicker
              kind="interface"
              value={fonts().interface}
              onChange={(family) => updateFont("interface", family)}
              onInvalidChange={(next) => ifaceInvalid.set(next)}
              onUnavailableChange={(next) => ifaceUnavailable.set(next)}
            />
          }
        />
        <SetRow
          divider
          title={text("monoFont")}
          description={
            monoInvalid()
              ? text("invalidFont")
              : monoUnavailable()
                ? text("fontListUnavailable")
                : text("monoFontHint")
          }
          trailing={
            <NextFontPicker
              kind="mono"
              value={fonts().mono}
              onChange={(family) => updateFont("mono", family)}
              onInvalidChange={(next) => monoInvalid.set(next)}
              onUnavailableChange={(next) => monoUnavailable.set(next)}
            />
          }
        />
      </SetSection>

      <SetSection title={uiText("nextLine")}>
        <SetRow
          searchRowId="appearance-next-line"
          title={uiText("nextLine")}
          description={uiText("nextLineHint")}
          trailing={
            <SetToggle
              testID="settings-next-line"
              label={uiText("nextLine")}
              checked={nextLine.enabled()}
              onChange={nextLine.setEnabled}
            />
          }
        />
      </SetSection>
    </View>
  );
}

export function TasksSection() {
  const host = useHost();
  const tasks = useTaskSettings();
  const { settings, saving, save, timeout, minutes, wakeLimit } = tasks;
  const reacting = () => settings()?.reactToResults === true;
  const autoAnswer = () => settings()?.autoAnswerAsks ?? false;

  return (
    <View testID="next-settings-tasks" style={{ gap: space[24] }}>
      <If
        when={host.can("tasks.setSettings")}
        else={
          <SetSection searchRowId="tasks-board" title={uiText("taskFollowUp")}>
            <SetRow
              title={uiText("taskSettingsUnsupported")}
              description={uiText("loadFailedUnsupported")}
            />
          </SetSection>
        }
      >
        <SetSection searchRowId="tasks-board" title={uiText("taskFollowUp")}>
          <SetRow
            title={uiText("reactToResults")}
            description={uiText("reactToResultsHint")}
            trailing={
              <SetToggle
                label={uiText("reactToResults")}
                checked={reacting()}
                disabled={saving()}
                onChange={(v) => save({ reactToResults: v })}
              />
            }
          />
          <If when={settings()?.captainAcceptance !== undefined}>
            <SetRow
              divider
              title={uiText("captainAcceptance")}
              description={uiText("captainAcceptanceHint")}
              trailing={
                <SetToggle
                  label={uiText("captainAcceptance")}
                  checked={settings()?.captainAcceptance === true}
                  disabled={saving()}
                  onChange={(v) => save({ captainAcceptance: v })}
                />
              }
            />
          </If>
          <SetRow
            divider
            title={uiText("taskAsksMakerFirst")}
            description={uiText("taskAsksHint")}
            trailing={
              <SetToggle
                label={uiText("taskAsksMakerFirst")}
                checked={autoAnswer()}
                disabled={saving()}
                onChange={(v) => save({ autoAnswerAsks: v })}
              />
            }
          />
          <SetRow
            divider
            title={uiText("crossGroupMode")}
            description={uiText("crossGroupModeHint")}
            trailing={
              <SetSelect
                testID="next-tasks-cross-group-mode-select"
                label={uiText("crossGroupMode")}
                value={tasks.crossGroupMode()}
                disabled={saving()}
                options={CROSS_GROUP_MODES.map((mode) => ({
                  value: mode,
                  label: uiText(
                    mode === "captain"
                      ? "crossGroupModeCaptain"
                      : "crossGroupModeSteward",
                  ),
                }))}
                onChange={tasks.setCrossGroupMode}
              />
            }
          />
        </SetSection>

        <SetSection title={uiText("taskDraftTimeout")}>
          <SetRow
            title={uiText("draftTimeoutEnabled")}
            description={uiText("draftTimeoutEnabledHint")}
            trailing={
              <SetToggle
                label={uiText("draftTimeoutEnabled")}
                checked={timeout().enabled}
                disabled={saving()}
                onChange={(v) => save({ draftTimeout: { enabled: v } })}
              />
            }
          />
          <SetRow
            divider
            title={uiText("draftTimeoutMinutes")}
            description={uiText(
              minutes.invalid()
                ? "draftTimeoutMinutesInvalid"
                : "draftTimeoutMinutesHint",
              {
                min: TASK_DRAFT_TIMEOUT_MINUTES.min,
                max: TASK_DRAFT_TIMEOUT_MINUTES.max,
              },
            )}
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  testID="next-tasks-timeout-minutes-input"
                  label={uiText("draftTimeoutMinutes")}
                  value={minutes.shown()}
                  mono
                  invalid={minutes.invalid()}
                  onChange={minutes.typed.set}
                  onBlur={minutes.commit}
                  onSubmit={minutes.commit}
                  style={{ width: minutesInputWidth }}
                />
                <NextText variant="small" tone="muted">
                  {uiText("draftTimeoutMinutesUnit")}
                </NextText>
              </View>
            }
          />
          <SetRow
            divider
            title={uiText("draftTimeoutAction")}
            description={uiText("draftTimeoutActionHint")}
            trailing={
              <SetSelect
                testID="next-tasks-timeout-action-select"
                label={uiText("draftTimeoutAction")}
                value={timeout().action}
                options={TASK_DRAFT_TIMEOUT_ACTIONS.map((a) => ({
                  value: a,
                  label: uiText(
                    a === "accept"
                      ? "draftTimeoutAccept"
                      : "draftTimeoutDiscard",
                  ),
                }))}
                onChange={tasks.setTimeoutAction}
              />
            }
          />
        </SetSection>

        <SetSection
          searchRowId="tasks-wake-budget"
          title={uiText("autoWakeBudgetSection")}
        >
          <SetRow
            title={uiText("maxAutoWakeLimit")}
            description={uiText(
              wakeLimit.invalid()
                ? "maxAutoWakeLimitInvalid"
                : "maxAutoWakeLimitHint",
              {
                min: MAX_AUTO_WAKE_LIMIT.min,
                max: MAX_AUTO_WAKE_LIMIT.max,
              },
            )}
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  testID="next-tasks-max-auto-wake-input"
                  label={uiText("maxAutoWakeLimit")}
                  value={wakeLimit.shown()}
                  mono
                  invalid={wakeLimit.invalid()}
                  onChange={wakeLimit.typed.set}
                  onBlur={wakeLimit.commit}
                  onSubmit={wakeLimit.commit}
                  style={{ width: minutesInputWidth }}
                />
                <NextText variant="small" tone="muted">
                  {uiText("maxAutoWakeLimitUnit")}
                </NextText>
              </View>
            }
          />
        </SetSection>
      </If>
    </View>
  );
}

const permissionLabels = {
  notifications: {
    name: "macPermissionNotifications",
    use: "macPermissionNotificationsUse",
    open: "macPermissionOpenNotifications",
    path: "macPermissionNotificationsPath",
  },
  desktop: {
    name: "macPermissionDesktop",
    use: "macPermissionDesktopUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDesktopPath",
  },
  documents: {
    name: "macPermissionDocuments",
    use: "macPermissionDocumentsUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDocumentsPath",
  },
  downloads: {
    name: "macPermissionDownloads",
    use: "macPermissionDownloadsUse",
    open: "macPermissionOpenFiles",
    path: "macPermissionDownloadsPath",
  },
  localNetwork: {
    name: "macPermissionLocalNetwork",
    use: "macPermissionLocalNetworkUse",
    open: "macPermissionOpenPrivacy",
    path: "macPermissionLocalNetworkPath",
  },
} as const;

export function NotificationsSection(props: {
  notifications?: {
    enabled: () => boolean;
    changeEnabled: (on: boolean) => void;
  };
}) {
  const lang = useLang();
  const permissions = onMac ? createPermissionReading() : undefined;
  const allowed = signal<NotificationPermission>("unavailable");
  effect(() => {
    void permissions?.reading("notifications");
    let active = true;
    void permission()
      .then((value) => {
        if (active) allowed.set(value);
      })
      .catch(() => {});
    cleanup(() => {
      active = false;
    });
  });

  async function ask() {
    try {
      allowed.set(await askPermission());
    } catch {
      allowed.set("unavailable");
    }
    await permissions?.check();
  }

  const hint = () => {
    const state = allowed();
    if (state === "unavailable") return uiText("notificationsUnavailable");
    if (state === "denied") return uiText("notificationsDenied");
    return uiText("notifyWhenWaitingHint");
  };

  return (
    <View testID="next-settings-notifications" style={{ gap: space[24] }}>
      <SetSection
        searchRowId="notifications-system"
        title={lang() === "zh" ? "桌面通知" : "Desktop Notifications"}
      >
        <SetRow
          title={uiText("notifyWhenWaiting")}
          description={hint()}
          trailing={
            <SetToggle
              label={uiText("notifyWhenWaiting")}
              checked={props.notifications?.enabled() ?? false}
              onChange={(checked) => {
                props.notifications?.changeEnabled(checked);
                if (checked && allowed() === "default") void ask();
              }}
            />
          }
        />
        <If when={!onMac && allowed() === "default"}>
          <SetRow
            divider
            title={uiText("allowNotifications")}
            description={uiText("allowNotificationsHint")}
            trailing={
              <SetButton
                label={uiText("allowNotifications")}
                icon="bell"
                onPress={() => void ask()}
              />
            }
          />
        </If>
      </SetSection>

      <If when={permissions}>
        {(perms) => <MacPermissionsSection perms={perms} />}
      </If>
    </View>
  );
}

/**
 * The macOS permission list, under progressive disclosure: one green summary line while every
 * permission is granted, opened on its own only; the full list shows at once while something
 * is missing, so what needs a person surfaces without a click.
 */
function MacPermissionsSection(props: {
  perms: () => NonNullable<ReturnType<typeof createPermissionReading>>;
}) {
  const lang = useLang();
  /** null follows the state of the list: open while a permission is missing, closed once all are granted. */
  const open = signal<boolean | null>(null);
  const grantedCount = () =>
    [...macPermissions].filter(
      (name) => props.perms().reading(name)?.state === "granted",
    ).length;
  const allGranted = () => grantedCount() === macPermissions.length;
  const openNow = () => open() ?? !allGranted();
  const summary = () =>
    allGranted()
      ? lang() === "zh"
        ? "所有 macOS 权限已授予"
        : "All macOS permissions granted"
      : lang() === "zh"
        ? `${macPermissions.length - grantedCount()} 项权限待授予`
        : `${macPermissions.length - grantedCount()} permissions need attention`;
  return (
    <SetSection
      title={uiText("macPermissions")}
      trailing={
        <SetButton
          label={lang() === "zh" ? "重新检查" : "Check again"}
          icon="refresh"
          onPress={() => void props.perms().check()}
        />
      }
    >
      <SetRow
        testID="next-mac-permissions-summary"
        title={summary()}
        description={
          openNow()
            ? undefined
            : lang() === "zh"
              ? "展开查看各项权限"
              : "Expand to see each permission"
        }
        accessibilityState={{ expanded: openNow() }}
        onPress={() => open.set(!openNow())}
        trailing={
          <View style={{ ...row, gap: space[8] }}>
            <SetPill
              label={
                allGranted()
                  ? uiText("macPermissionGranted")
                  : uiText("macPermissionNotAllowed")
              }
              tone={allGranted() ? "green" : "warning"}
            />
            <KubaiIcon name="down" sm rotateDeg={openNow() ? 180 : 0} />
          </View>
        }
      />
      <If when={openNow()}>
        <Each of={[...macPermissions]} key={(name) => name}>
          {(name) => (
            <MacPermissionRow
              name={name()}
              reading={() => props.perms().reading(name())}
              divider
              onRequest={async () => {
                await requestPermission(name());
                await props.perms().check();
              }}
            />
          )}
        </Each>
        <OpenPrivacyRow divider />
      </If>
    </SetSection>
  );
}

/** One macOS permission: what needs it, its state, and — once macOS said no — the page of
 *  System Settings its switch lives on, and a note when that page would not open. */
function MacPermissionRow(props: {
  name: MacPermission;
  reading: () => PermissionReading | undefined;
  divider: boolean;
  onRequest: () => Promise<void>;
}) {
  const text = permissionLabels[props.name];
  const state = () => props.reading()?.state ?? "unknown";
  const askable = () =>
    (state() === "notDetermined" || state() === "notUsed") &&
    requestable(props.name);
  const asking = signal(false);
  async function request() {
    asking.set(true);
    try {
      await props.onRequest();
    } catch (error) {
      logProblem(error);
    } finally {
      asking.set(false);
    }
  }
  /** The last press did not open System Settings. */
  const failed = signal(false);
  async function openSettings() {
    failed.set(false);
    try {
      if (await openPermissionSettings(props.name)) return;
    } catch (error) {
      logProblem(error);
    }
    failed.set(true);
  }
  return (
    <View
      testID={`next-mac-permission-${props.name}`}
      style={{ gap: space[4] }}
    >
      <SetRow
        divider={props.divider}
        title={uiText(text.name)}
        description={uiText(text.use)}
        trailing={
          <View style={{ ...row, gap: space[8] }}>
            <SetPill
              label={
                state() === "granted"
                  ? uiText("macPermissionGranted")
                  : state() === "denied"
                    ? uiText("macPermissionDenied")
                    : uiText("macPermissionNotAllowed")
              }
              tone={
                state() === "granted"
                  ? "green"
                  : state() === "denied"
                    ? "warning"
                    : "muted"
              }
            />
            <If when={askable()}>
              <SetButton
                label={uiText("macPermissionRequest")}
                busy={asking()}
                onPress={() => void request()}
              />
            </If>
            <If when={state() === "denied" || state() === "unknown"}>
              <SetButton
                testID={`next-mac-permission-open-${props.name}`}
                label={uiText(text.open)}
                icon="external"
                onPress={() => void openSettings()}
              />
            </If>
          </View>
        }
      />
      <If when={state() === "denied"}>
        <NextText
          variant="caption"
          tone="muted"
          style={{ paddingHorizontal: space[16] }}
        >
          {uiText(text.path)}
        </NextText>
      </If>
      <If when={failed()}>
        <NextText
          variant="caption"
          tone="red"
          style={{ paddingHorizontal: space[16] }}
        >
          {uiText("macPermissionSettingsDidNotOpen")}
        </NextText>
      </If>
    </View>
  );
}

/** The bottom row for a build macOS reports nothing to: Privacy & Security, with the same
 *  feedback when the pane would not open. */
function OpenPrivacyRow(props: { divider: boolean }) {
  const failed = signal(false);
  async function openPrivacy() {
    failed.set(false);
    try {
      if (await openPrivacySettings()) return;
    } catch (error) {
      logProblem(error);
    }
    failed.set(true);
  }
  return (
    <View testID="next-mac-permission-privacy" style={{ gap: space[4] }}>
      <SetRow
        divider={props.divider}
        title={uiText("macPermissionOpenSettings")}
        description={uiText("macPermissionUnreported")}
        trailing={
          <SetButton
            label={uiText("macPermissionOpenSettings")}
            icon="external"
            onPress={() => void openPrivacy()}
          />
        }
      />
      <If when={failed()}>
        <NextText
          variant="caption"
          tone="red"
          style={{ paddingHorizontal: space[16] }}
        >
          {uiText("macPermissionSettingsDidNotOpen")}
        </NextText>
      </If>
    </View>
  );
}

/** A runtime's account answer, asked once its row first opens. */
type RuntimeAccount =
  | { state: "loading" }
  | { state: "ready"; account: AgentRuntimeAccount }
  | { state: "error"; message: string };

/** A compact token count (`1.2k`), the same spelling the usage page uses. */
function compactTokens(count: number) {
  return new Intl.NumberFormat(formatLocale(), {
    notation: "compact",
    maximumFractionDigits: 1,
  })
    .format(count)
    .toLowerCase();
}

/** A captioned block inside an open runtime row. */
function RuntimePart(props: { title: string; children?: JSX.Element }) {
  return (
    <View style={{ gap: space[4] }}>
      <NextText variant="caption" tone="muted">
        {props.title}
      </NextText>
      {props.children}
    </View>
  );
}

/** Who the runtime is signed in as, and how much of its plan is used: each only where it says. */
function RuntimeAccountParts(props: {
  runtime: () => AgentRuntimeInfo;
  machine: MachineView;
  account: AgentRuntimeAccount;
}) {
  const auth = () => props.account.auth;
  const usage = () => props.account.usage;
  const command = () => LOGIN_COMMANDS[props.runtime().id];
  return (
    <>
      <If when={auth()}>
        {(value) => (
          <RuntimePart title={uiText("runtimeSignInTitle")}>
            <If
              when={value().kind === "logged_in"}
              else={
                <NextText
                  variant="caption"
                  tone={value().kind === "logged_out" ? "red" : "muted"}
                >
                  {[
                    value().kind === "logged_out"
                      ? uiText("runtimeSignedOut")
                      : uiText("runtimeAuthUnknown"),
                    (value() as { detail?: string }).detail,
                    command()
                      ? uiText("runtimeHowToSignIn", {
                          command: command()!,
                          machine: props.machine.name,
                        })
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                </NextText>
              }
            >
              <NextText variant="caption" tone="muted">
                {[
                  uiText("runtimeSignedIn"),
                  ...(value().kind === "logged_in"
                    ? [
                        (value() as { email?: string }).email,
                        (value() as { plan?: string }).plan,
                        (value() as { method?: string }).method,
                      ]
                    : []),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </NextText>
            </If>
          </RuntimePart>
        )}
      </If>
      <If when={usage()}>
        {(value) => (
          <RuntimePart title={uiText("runtimePlanUsage")}>
            <If
              when={value().kind === "available"}
              else={
                <NextText variant="caption" tone="muted">
                  {value().kind === "error"
                    ? (value() as { detail: string }).detail
                    : [
                        uiText(
                          value().kind === "reauth_required"
                            ? "runtimeReauthRequired"
                            : "runtimeUsageUnsupported",
                        ),
                        (value() as { reason?: string }).reason,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </NextText>
              }
            >
              <View style={{ gap: space[4] }}>
                <If
                  when={
                    value().kind === "available" &&
                    Boolean(
                      (value() as { plan?: string }).plan ||
                        (value() as { email?: string }).email ||
                        (value() as { rateLimited?: boolean }).rateLimited,
                    )
                  }
                >
                  <NextText variant="caption" tone="muted">
                    {[
                      (value() as { plan?: string }).plan,
                      (value() as { email?: string }).email,
                      (value() as { rateLimited?: boolean }).rateLimited
                        ? uiText("runtimeRateLimited")
                        : undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </NextText>
                </If>
                <If when={value().kind === "available"}>
                  <Each
                    of={
                      (
                        value() as {
                          windows: {
                            label: string;
                            usedRatio: number;
                            resetsAt?: string;
                          }[];
                        }
                      ).windows
                    }
                    key={(window) => window.label}
                  >
                    {(window) => (
                      <NextText variant="caption" tone="muted" tabular>
                        {[
                          window().label,
                          uiText("modelQuotaUsed", {
                            percent: percentText(window().usedRatio * 100),
                          }),
                          window().resetsAt
                            ? uiText("modelQuotaResetsAt", {
                                time: localTime(window().resetsAt),
                              })
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </NextText>
                    )}
                  </Each>
                </If>
              </View>
            </If>
          </RuntimePart>
        )}
      </If>
    </>
  );
}

/** What opens under a runtime's row: its account where it has one, the week's usage, its models. */
function RuntimeDetailPanel(props: {
  runtime: () => AgentRuntimeInfo;
  machine: MachineView;
  account: () => RuntimeAccount | undefined;
  weekTokens: () => number | undefined;
}) {
  // An external runtime has no account to ask about, and one that is not there has none either.
  const asksAccount = () =>
    !props.runtime().id.startsWith("acp.") &&
    props.runtime().status !== "missing";
  return (
    <View
      style={{
        gap: space[12],
        paddingLeft: space[32],
        paddingRight: space[16],
        paddingBottom: space[12],
      }}
    >
      <If when={asksAccount()}>
        <If
          when={props.account()?.state === "ready"}
          else={
            <NextText
              variant="caption"
              tone={props.account()?.state === "error" ? "red" : "muted"}
            >
              {props.account()?.state === "error"
                ? (props.account() as { message: string }).message
                : uiText("modelReadLoading")}
            </NextText>
          }
        >
          <RuntimeAccountParts
            runtime={props.runtime}
            machine={props.machine}
            account={
              (props.account() as { account: AgentRuntimeAccount }).account
            }
          />
        </If>
      </If>
      <If when={props.weekTokens()}>
        {(total) => (
          <RuntimePart title={uiText("runtimeModelUsage")}>
            <NextText variant="caption" tone="muted">
              {uiText("runtimeWeekUsage", { usage: compactTokens(total()) })}
            </NextText>
          </RuntimePart>
        )}
      </If>
      <RuntimePart title={uiText("runtimeModels")}>
        <If
          when={props.runtime().models.length}
          else={
            <NextText variant="caption" tone="muted">
              {uiText("runtimeNoModels")}
            </NextText>
          }
        >
          <Each of={props.runtime().models} key={(model) => model.id}>
            {(model) => (
              <NextText variant="caption" tone="muted">
                {[
                  model().name,
                  model().name === model().id ? undefined : model().id,
                  model().default ? uiText("runtimeDefaultModel") : undefined,
                  model().efforts.length
                    ? uiText("runtimeEfforts", {
                        levels: model().efforts.join(" / "),
                      })
                    : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </NextText>
            )}
          </Each>
        </If>
      </RuntimePart>
      <If when={props.runtime().detail}>
        {(detail) => (
          <RuntimePart title={uiText("runtimeDiagnostics")}>
            <NextText variant="caption" tone="muted">
              {detail()}
            </NextText>
          </RuntimePart>
        )}
      </If>
    </View>
  );
}

/** One machine runtime: its row, and the account, week usage and models that open under it. */
function NextRuntimeRow(props: {
  machine: MachineView;
  runtime: () => AgentRuntimeInfo;
  divider: boolean;
  account: () => RuntimeAccount | undefined;
  loadAccount: (machine: MachineView, runtime: string) => void;
  weekTokens: () => number | undefined;
}) {
  const lang = useLang();
  const rt = props.runtime;
  const open = signal(false);
  // An external runtime and a missing one have no account to ask about.
  const asksAccount = () =>
    !rt().id.startsWith("acp.") && rt().status !== "missing";
  function toggle() {
    const next = !open();
    open.set(next);
    if (next && asksAccount()) props.loadAccount(props.machine, rt().id);
  }
  return (
    <View>
      <SetRow
        divider={props.divider}
        title={rt().label || rt().id}
        description={[
          rt().version,
          rt().models?.length
            ? uiText("sourceModelCount", { count: rt().models.length })
            : undefined,
        ]
          .filter(Boolean)
          .join(" · ")}
        descriptionMono
        accessibilityState={{ expanded: open() }}
        onPress={() => toggle()}
        trailing={
          <View style={{ ...row, gap: space[8] }}>
            <SetPill
              label={
                rt().status === "available"
                  ? lang() === "zh"
                    ? "可用"
                    : "Available"
                  : rt().status === "unauthenticated"
                    ? lang() === "zh"
                      ? "未登录"
                      : "Sign in"
                    : rt().status === "missing"
                      ? lang() === "zh"
                        ? "未安装"
                        : "Missing"
                      : lang() === "zh"
                        ? "错误"
                        : "Error"
              }
              tone={
                rt().status === "available"
                  ? "green"
                  : rt().status === "unauthenticated"
                    ? "warning"
                    : rt().status === "error"
                      ? "red"
                      : "muted"
              }
            />
          </View>
        }
      />
      <If when={open()}>
        <RuntimeDetailPanel
          runtime={rt}
          machine={props.machine}
          account={props.account}
          weekTokens={props.weekTokens}
        />
      </If>
    </View>
  );
}

export function RuntimesSection() {
  const host = useHost();
  const text = useText();
  const lang = useLang();
  follow(() => "machines");
  follow(() => "usage");
  /** A runtime's account answer, asked once when its row first opens. */
  const accounts = signal<Record<string, RuntimeAccount>>({});
  // `accounts` already keeps a row from being asked twice.
  const account = useSubmit(agentsApi.mutations.runtimeAccount, {
    errorPolicy: "inline",
    lock: "open",
  });
  const lists = signal<Record<string, AgentRuntimeInfo[] | null>>({});
  const probing = signal<Record<string, boolean>>({});
  const machines = () => acpMachines(host.list<MachineView>("machines"));
  const asked = new Set<string>();
  const inFlight = new Set<string>();
  let alive = true;
  cleanup(() => {
    alive = false;
  });

  async function probe(machine: MachineView, fresh: boolean) {
    if (
      !untracked(() => host.can("agents.runtimes")) ||
      !acpReachable(machine) ||
      inFlight.has(machine.id)
    ) {
      return;
    }
    inFlight.add(machine.id);
    untracked(() =>
      probing.update((prev) => ({ ...prev, [machine.id]: true })),
    );
    try {
      const runtimes = await askRuntimes(
        host,
        machine.kind === "primary" ? undefined : machine.id,
        fresh,
      );
      if (alive) {
        lists.update((prev) => ({ ...prev, [machine.id]: runtimes }));
      }
    } catch {
      if (alive) {
        lists.update((prev) => ({ ...prev, [machine.id]: null }));
      }
    } finally {
      inFlight.delete(machine.id);
      if (alive) {
        probing.update((prev) => ({ ...prev, [machine.id]: false }));
      }
    }
  }

  effect(() => {
    if (!host.can("agents.runtimes")) return;
    for (const m of machines()) {
      if (!acpReachable(m)) {
        asked.delete(m.id);
        continue;
      }
      if (asked.has(m.id)) continue;
      asked.add(m.id);
      untracked(() => {
        void probe(m, false);
      });
    }
  });

  const accountKey = (machine: MachineView, runtime: string) =>
    `${machine.id}\n${runtime}`;
  /** A built-in runtime's sign-in and plan usage, asked the first time its row opens. */
  function loadAccount(machine: MachineView, runtime: string) {
    const key = accountKey(machine, runtime);
    if (accounts()[key]) return;
    accounts.update((prev) => ({ ...prev, [key]: { state: "loading" } }));
    const machineId = machine.kind === "primary" ? undefined : machine.id;
    void account.run(
      machineId === undefined ? { runtime } : { runtime, machineId },
      {
        onSuccess: (result) =>
          accounts.update((prev) => ({
            ...prev,
            [key]: { state: "ready", account: result.account },
          })),
        onError: (error) =>
          accounts.update((prev) => ({
            ...prev,
            [key]: { state: "error", message: problemText(error) },
          })),
      },
    );
  }

  /** The runtime's week of model usage, from the host's usage section (`claude`, ... by id). */
  function weekOf(runtimeId: string) {
    return host
      .section<readonly ProviderUsage[]>("usage", "providers")
      ?.find((entry) => entry.provider === runtimeId)?.windows["7d"].total;
  }

  return (
    <View testID="next-settings-runtimes" style={{ gap: space[24] }}>
      <If
        when={machines().length}
        else={
          <SetSection searchRowId="runtimes-list" title={text("runtimes")}>
            <SetRow
              title={
                lang() === "zh" ? "eta 内置运行时" : "eta built-in runtime"
              }
              description={uiText("runtimesHint")}
              trailing={
                <SetPill
                  label={lang() === "zh" ? "可用" : "Available"}
                  tone="green"
                />
              }
            />
          </SetSection>
        }
      >
        <Each of={machines()} key={(m) => m.id}>
          {(machine, idx) => {
            const items = () => lists()[machine().id];
            const emptyTitle = () => {
              if (!acpReachable(machine())) {
                return uiText("runtimesOffline", { name: machine().name });
              }
              const list = items();
              if (list === undefined) {
                return host.can("agents.runtimes")
                  ? uiText("loadingEllipsis")
                  : uiText("runtimesHostUnsupported");
              }
              if (list === null) {
                return lang() === "zh"
                  ? "无法读取运行时列表"
                  : "Could not read runtimes";
              }
              return uiText("runtimesNoneFound", { name: machine().name });
            };
            return (
              <SetSection
                searchRowId={idx() === 0 ? "runtimes-list" : undefined}
                title={`${machine().name}${machine().kind === "primary" ? (lang() === "zh" ? " · 主节点" : " · Primary") : ""}`}
                trailing={
                  <SetButton
                    testID={`next-runtimes-refresh-${machine().id}`}
                    label={lang() === "zh" ? "重新探测" : "Refresh"}
                    icon="refresh"
                    disabled={
                      probing()[machine().id] || !acpReachable(machine())
                    }
                    onPress={() => void probe(machine(), true)}
                  />
                }
              >
                <If
                  when={acpReachable(machine()) ? items()?.length : 0}
                  else={
                    <SetRow
                      title={emptyTitle()}
                      description={uiText("runtimesHint")}
                    />
                  }
                >
                  <Each of={items() ?? []} key={(r) => r.id}>
                    {(rt, idx) => (
                      <NextRuntimeRow
                        machine={machine()}
                        runtime={rt}
                        divider={idx() > 0}
                        account={() =>
                          accounts()[accountKey(machine(), rt().id)]
                        }
                        loadAccount={loadAccount}
                        weekTokens={() => weekOf(rt().id)}
                      />
                    )}
                  </Each>
                </If>
              </SetSection>
            );
          }}
        </Each>
      </If>
    </View>
  );
}

export function NetworkSection() {
  const lang = useLang();
  const search = useWebSearchSettings();
  const network = usePrivateNetworkSettings();
  const problem = () => {
    const error = network.failure();
    if (!error) return "";
    const reason = parsePrivateNetworkError(error);
    return reason ? uiText(privateNetErrorKey[reason]) : problemText(error);
  };

  return (
    <View testID="next-settings-network" style={{ gap: space[24] }}>
      <SetSection searchRowId="network-web-search" title={uiText("webSearch")}>
        <SetRow
          title={uiText("webSearchMode")}
          description={
            search.mode() === "off"
              ? uiText("webSearchModeOffHint")
              : search.mode() === "searxng"
                ? uiText("webSearchModeSearxngHint")
                : uiText("webSearchModeProviderHint")
          }
          trailing={
            <SegControl
              testID="next-web-search-mode"
              value={search.mode()}
              options={[
                { value: "off", label: uiText("webSearchModeOff") },
                { value: "searxng", label: uiText("webSearchModeSearxng") },
                { value: "provider", label: uiText("webSearchModeProvider") },
              ]}
              onChange={(mode) => {
                if (search.saving() || !search.editable()) return;
                search.save({
                  mode,
                  ...(mode === "provider"
                    ? { provider: search.provider() }
                    : search.saved()?.provider
                      ? { provider: search.saved()!.provider }
                      : {}),
                });
              }}
            />
          }
        />
        <If when={search.mode() === "provider"}>
          <SetRow
            divider
            title={uiText("webSearchProviderLabel")}
            trailing={
              <SetSelect
                testID="next-web-search-provider"
                label={uiText("webSearchProviderLabel")}
                value={search.provider()}
                options={WEB_SEARCH_PROVIDER_OPTIONS}
                disabled={search.saving() || !search.editable()}
                onChange={(provider) => {
                  search.keyDraft.set("");
                  search.save({
                    mode: "provider",
                    provider,
                  });
                }}
              />
            }
          />
          <SetRow divider>
            <View style={{ flex: 1, gap: space[4] }}>
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  testID="next-web-search-api-key"
                  label={uiText("webSearchApiKeyLabel")}
                  value={search.keyDraft()}
                  placeholder={
                    search.hasKey()
                      ? uiText("webSearchApiKeyPlaceholderSaved")
                      : uiText("webSearchApiKeyPlaceholderEmpty")
                  }
                  masked
                  readonly={search.saving() || !search.editable()}
                  onChange={search.editKey}
                  onSubmit={search.saveKey}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <SetButton
                  testID="next-web-search-save-key"
                  label={uiText("webSearchSaveKey")}
                  disabled={
                    search.saving() ||
                    !search.editable() ||
                    !search.keyDraft().trim()
                  }
                  onPress={search.saveKey}
                />
                <If when={search.hasKey()}>
                  <SetButton
                    testID="next-web-search-clear-key"
                    label={uiText("webSearchClearKey")}
                    tone="danger"
                    disabled={search.saving() || !search.editable()}
                    onPress={() =>
                      search.save({
                        mode: "provider",
                        provider: search.provider(),
                        apiKey: null,
                      })
                    }
                  />
                </If>
              </View>
              <NextText
                variant="caption"
                tone={search.hasKey() ? "muted" : "warning"}
              >
                {search.hasKey()
                  ? uiText("webSearchApiKeySaved")
                  : uiText("webSearchApiKeyMissing")}
              </NextText>
            </View>
          </SetRow>
        </If>
      </SetSection>

      <If when={!search.editable()}>
        <SetStatusBanner tone="warning" text={uiText("webSearchUnsupported")} />
      </If>

      <If when={search.problem()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <SetSection
        searchRowId="network-private-network"
        title={lang() === "zh" ? "私有网络访问控制" : uiText("privateNetwork")}
      >
        <SetRow
          title={uiText("privateNetworkLoopback")}
          description={uiText("privateNetworkLoopbackHint")}
          trailing={
            <SetToggle
              testID="next-network-loopback-toggle"
              label={uiText("privateNetworkLoopback")}
              checked={network.loopback()}
              disabled={network.saving() || !network.editable()}
              onChange={network.setLoopback}
            />
          }
        />
      </SetSection>

      <SetSection
        title={
          lang() === "zh"
            ? `允许的私有网段与主机（${network.allow().length}）`
            : `${uiText("privateNetworkAllowed")} (${network.allow().length})`
        }
      >
        <If
          when={network.allow().length}
          else={<SetRow description={uiText("privateNetworkNone")} />}
        >
          <Each of={network.allow()} key={(entry) => entry}>
            {(entry, idx) => (
              <SetRow
                divider={idx() > 0}
                title={entry()}
                description={
                  network.invalidReason(entry())
                    ? uiText("privateNetworkIgnored", {
                        reason: uiText(
                          privateNetErrorKey[network.invalidReason(entry())!],
                        ),
                      })
                    : undefined
                }
                descriptionMono
                trailing={
                  <SetButton
                    label={lang() === "zh" ? "移除" : "Remove"}
                    tone="danger"
                    disabled={network.saving() || !network.editable()}
                    onPress={() => network.remove(entry())}
                  />
                }
              />
            )}
          </Each>
        </If>
        <SetRow divider>
          <View style={{ ...row, gap: space[8], flex: 1 }}>
            <SetInput
              testID="next-network-entry-input"
              label={uiText("privateNetworkAllowed")}
              value={network.draft()}
              placeholder={uiText("privateNetworkPlaceholder")}
              mono
              invalid={Boolean(problem())}
              readonly={!network.editable()}
              onChange={network.editDraft}
              onSubmit={network.add}
              style={{ flex: 1, minWidth: 0 }}
            />
            <SetButton
              testID="next-network-add-btn"
              label={uiText("privateNetworkAdd")}
              disabled={
                network.saving() ||
                !network.editable() ||
                !network.draft().trim()
              }
              onPress={network.add}
            />
          </View>
        </SetRow>
      </SetSection>

      <If when={!network.editable()}>
        <SetStatusBanner
          tone="warning"
          text={uiText("privateNetworkUnsupported")}
        />
      </If>

      <If when={problem()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <NextText variant="caption" tone="muted">
        {`${uiText("privateNetworkNote")} ${uiText("privateNetworkApplies")}`}
      </NextText>
    </View>
  );
}

export function ArchivedSection() {
  const host = useHost();
  const lang = useLang();
  const saving = useSubmit(tasksApi.mutations.setSettings, {
    errorPolicy: "inline",
  });
  const deletion = useSubmit(tasksApi.mutations.remove, {
    errorPolicy: "inline",
  });
  const unarchiveTask = useSubmit(tasksApi.mutations.unarchive, {
    errorPolicy: "inline",
    lock: "open",
  });
  const unarchiveChat = useSubmit(conversationsApi.mutations.unarchive, {
    errorPolicy: "inline",
    lock: "open",
  });
  const restoredTasks = signal<string[]>([]);
  const restoredConversations = signal<string[]>([]);
  const deletingTask = signal<BoardTaskView | undefined>(undefined);
  const error = signal("");
  const fail = (cause: unknown) => error.set(problemText(cause));

  const days = () => {
    const stored = host.section<TaskBoardSettings>("tasks", "settings");
    return stored ? stored.archiveAfterDays : DEFAULT_TASK_ARCHIVE_DAYS;
  };
  const dayLabel = (value: number | null) => {
    const label =
      value === null
        ? uiText("autoArchiveNever")
        : uiText("autoArchiveDays", { count: value });
    return value === DEFAULT_TASK_ARCHIVE_DAYS
      ? uiText("autoArchiveDefault", { label })
      : label;
  };

  function setDays(value: TaskBoardSettings["archiveAfterDays"]) {
    if (saving.pending() || value === days()) return;
    error.set("");
    void saving.run({ archiveAfterDays: value }, { onError: fail });
  }

  const archivedTasks = () =>
    host
      .list<BoardTaskView>("tasks", "archived")
      .filter((item) => !restoredTasks().includes(item.id));
  const archivedConversations = () =>
    host
      .conversations()
      .filter(
        (item: ConversationSummary) =>
          item.archived && !restoredConversations().includes(item.id),
      );

  const archivedByLabel = (task: BoardTaskView) => {
    const who = task.archivedBy;
    if (who === "auto") return uiText("archivedByAuto");
    if (who === "user" || who == null) return uiText("archivedByUser");
    return host.agent(who)?.name ?? who;
  };

  function restoreTask(id: string) {
    error.set("");
    restoredTasks.update((all) => (all.includes(id) ? all : [...all, id]));
    void unarchiveTask.run(
      { taskId: id },
      {
        onError: (cause) => {
          restoredTasks.update((all) => all.filter((item) => item !== id));
          fail(cause);
        },
      },
    );
  }

  function confirmDeleteTask() {
    const task = deletingTask();
    if (!task || deletion.pending()) return;
    error.set("");
    void deletion.run(
      { taskId: task.id },
      { onSuccess: () => deletingTask.set(undefined), onError: fail },
    );
  }

  function restoreConversation(id: string) {
    error.set("");
    restoredConversations.update((all) =>
      all.includes(id) ? all : [...all, id],
    );
    void unarchiveChat.run(
      { conversationId: id },
      {
        onError: (cause) => {
          restoredConversations.update((all) =>
            all.filter((item) => item !== id),
          );
          fail(cause);
        },
      },
    );
  }

  return (
    <View testID="next-settings-archived" style={{ gap: space[24] }}>
      <If when={host.can("tasks.setSettings")}>
        <SetSection title={uiText("autoArchive")}>
          <SetRow
            title={uiText("archiveFinishedTasksAfterTheyAre")}
            description={uiText("autoArchiveHint")}
            trailing={
              <SetSelect
                label={uiText("autoArchiveQuietPeriod")}
                value={days() === null ? "never" : String(days())}
                options={[...TASK_ARCHIVE_DAYS, null].map((d) => ({
                  value: d === null ? "never" : String(d),
                  label: dayLabel(d),
                }))}
                onChange={(val) =>
                  setDays(
                    val === "never"
                      ? null
                      : (Number(val) as TaskBoardSettings["archiveAfterDays"]),
                  )
                }
              />
            }
          />
        </SetSection>
      </If>

      <SetSection
        searchRowId="archived-list"
        title={`${uiText("archivedTasks")} · ${archivedTasks().length}`}
      >
        <If
          when={archivedTasks().length}
          else={<SetRow description={uiText("archivedTasksEmpty")} />}
        >
          <Each of={archivedTasks()} key={(t) => t.id}>
            {(task, idx) => (
              <SetRow
                divider={idx() > 0}
                leading={<TaskGlyph status={task().status} />}
                title={`#${task().number} ${task().title}`}
                description={`${archivedByLabel(task())} · ${new Date(
                  task().archivedAt ?? task().updatedAt,
                ).toLocaleDateString(formatLocale(), {
                  month: "short",
                  day: "numeric",
                })}`}
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <SetButton
                      testID={`next-restore-task-${task().id}`}
                      label={uiText("restore")}
                      onPress={() => restoreTask(task().id)}
                    />
                    <If when={host.can("tasks.delete")}>
                      <SetButton
                        testID={`next-delete-archived-task-${task().id}`}
                        label={uiText("delete")}
                        tone="danger"
                        onPress={() => deletingTask.set(task())}
                      />
                    </If>
                  </View>
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

      <SetSection
        title={
          lang() === "zh"
            ? `已归档群聊 · ${archivedConversations().length}`
            : `Archived Chats · ${archivedConversations().length}`
        }
      >
        <If
          when={archivedConversations().length}
          else={<SetRow description={uiText("archivedConversationsEmpty")} />}
        >
          <Each of={archivedConversations()} key={(conv) => conv.id}>
            {(conv, idx) => (
              <SetRow
                divider={idx() > 0}
                title={conv().name}
                description={conv().preview || undefined}
                trailing={
                  <SetButton
                    label={uiText("restore")}
                    onPress={() => restoreConversation(conv().id)}
                  />
                }
              />
            )}
          </Each>
        </If>
      </SetSection>

      <If when={error()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={deletingTask()}>
        {(task) => (
          <Modal
            testID="next-delete-archived-task-modal"
            title={uiText("deleteArchivedTaskTitle", {
              name: `#${task().number} ${task().title}`,
            })}
            width={confirmModalWidth}
            dismissible={!deletion.pending()}
            onClose={() => deletingTask.set(undefined)}
            footer={
              <View
                style={{
                  ...row,
                  justifyContent: "flex-end",
                  flex: 1,
                  gap: space[8],
                }}
              >
                <SetButton
                  label={uiText("cancel")}
                  disabled={deletion.pending()}
                  onPress={() => deletingTask.set(undefined)}
                />
                <SetButton
                  testID="next-delete-archived-task-confirm"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={deletion.pending()}
                  onPress={confirmDeleteTask}
                />
              </View>
            }
          >
            <NextText variant="small" tone="muted">
              {uiText("deleteArchivedTaskBody")}
            </NextText>
          </Modal>
        )}
      </If>
    </View>
  );
}
