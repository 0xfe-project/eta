import type {
  AgentRuntimeInfo,
  BoardTaskView,
  ConversationSummary,
  DiagnosticsSettings,
  DiagnosticsStatus,
  ExportTest,
  MachineView,
  MarketSettings,
  PrivateNetworkEntryReason,
  ProvidersView,
  TaskBoardSettings,
  TaskDraftTimeout,
  WebSearchMode,
  WebSearchProviderId,
} from "@eta/client-contracts";
import type { NotificationPermission } from "nsh";
import type { Message } from "../../../i18n";
import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../../../shared/appearance-types";
import type { Flavor, PaletteId } from "../../../shared/palettes";
import {
  DEFAULT_TASK_ARCHIVE_DAYS,
  TASK_ARCHIVE_DAYS,
  TASK_DRAFT_TIMEOUT_ACTIONS,
  TASK_DRAFT_TIMEOUT_MINUTES,
} from "@eta/client-contracts";
import {
  appInfo,
  cleanup,
  Clipboard,
  colorScheme,
  effect,
  signal,
  untracked,
  View,
} from "nsh";
import {
  iconVariantPreference,
  setActiveIconVariant,
} from "../../../app/appearance-preferences";
import {
  formatLocale,
  languageChoices,
  LanguageSettings,
  uiText,
  useText,
} from "../../../i18n";
import { clientUpdatable, clientUpdate } from "../../../services/client-update";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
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
import { problemText } from "../../../services/problem-text";
import {
  processDetails,
  ProcessDetails,
} from "../../../services/process-detail";
import {
  askPermission,
  permission,
} from "../../../services/system-notifications";
import { askRuntimes } from "../../../shared/agent-runtimes";
import {
  formatBrowserName,
  listInstalledBrowsers,
  preferredBrowser,
  setPreferredBrowser,
  SYSTEM_BROWSER_ID,
} from "../../../shared/browsers";
import { flavors, paletteIds } from "../../../shared/palettes";
import {
  acpMachines,
  acpReachable,
  parsePrivateNetworkError,
  validateMarketProxyUrl,
  validateMarketSourceUrl,
} from "../../../shared/settings-builders";
import { Fonts, palette, row } from "../../../shared/theme";
import { border, radius, space } from "../../../shared/tokens";
import {
  WEB_SEARCH_PROVIDER_OPTIONS,
  webSearchHasKeyFor,
  webSearchModeOf,
  webSearchProviderOf,
} from "../../../shared/web-search";
import {
  Modal,
  NextEmptyState,
  NextListSkeleton,
  NextText,
  SegControl,
  TaskGlyph,
} from "../../ui";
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
const sourceNameWidth = 140;
const proxyFieldWidth = 200;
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
  onFonts: (fonts: { interface: string; mono: string }) => void;
  uiVersion: UiVersion;
  onUiVersion: (version: UiVersion) => void;
  iconVariant?: IconVariant;
  onIconVariant?: (variant: IconVariant) => void;
}

export function AppearanceSection(props: AppearanceSectionProps) {
  const text = useText();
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
          <SetRow
            divider
            title={text("uiVersion")}
            description={text("uiVersionHint")}
            trailing={
              <SegControl
                testID="next-settings-ui-version-seg"
                value={props.uiVersion}
                options={[
                  { value: "next", label: text("uiVersionNext") },
                  { value: "legacy", label: text("uiVersionLegacy") },
                ]}
                onChange={props.onUiVersion}
              />
            }
          />
          <SetRow
            divider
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
    </View>
  );
}

export function TasksSection() {
  const host = useHost();
  const saving = signal(false);
  const typedMinutes = signal<string | undefined>(undefined);
  const minutesInvalid = signal(false);

  const settings = () => host.section<TaskBoardSettings>("tasks", "settings");
  const reacting = () => settings()?.reactToResults === true;
  const autoAnswer = () => settings()?.autoAnswerAsks ?? false;
  const timeout = (): TaskDraftTimeout =>
    settings()?.draftTimeout ?? {
      enabled: false,
      minutes: TASK_DRAFT_TIMEOUT_MINUTES.default,
      action: "discard",
    };

  async function savePatch(patch: Record<string, unknown>) {
    if (saving()) return;
    saving.set(true);
    await host.action(() => host.call("tasks", "setSettings", patch));
    saving.set(false);
  }

  async function commitMinutes() {
    const raw = (typedMinutes() ?? "").trim();
    typedMinutes.set(undefined);
    if (!raw) {
      minutesInvalid.set(false);
      return;
    }
    const n = Number(raw);
    if (
      !Number.isInteger(n) ||
      n < TASK_DRAFT_TIMEOUT_MINUTES.min ||
      n > TASK_DRAFT_TIMEOUT_MINUTES.max
    ) {
      minutesInvalid.set(true);
      return;
    }
    minutesInvalid.set(false);
    if (n !== timeout().minutes) {
      await savePatch({ draftTimeout: { minutes: n } });
    }
  }

  return (
    <View testID="next-settings-tasks" style={{ gap: space[24] }}>
      <If
        when={host.can("tasks.setSettings")}
        else={
          <SetSection title={uiText("taskFollowUp")}>
            <SetRow
              title={uiText("taskSettingsUnsupported")}
              description={uiText("loadFailedUnsupported")}
            />
          </SetSection>
        }
      >
        <SetSection title={uiText("taskFollowUp")}>
          <SetRow
            title={uiText("reactToResults")}
            description={uiText("reactToResultsHint")}
            trailing={
              <SetToggle
                label={uiText("reactToResults")}
                checked={reacting()}
                disabled={saving()}
                onChange={(v) => void savePatch({ reactToResults: v })}
              />
            }
          />
          <SetRow
            divider
            title={uiText("taskAsksMakerFirst")}
            description={uiText("taskAsksHint")}
            trailing={
              <SetToggle
                label={uiText("taskAsksMakerFirst")}
                checked={autoAnswer()}
                disabled={saving()}
                onChange={(v) => void savePatch({ autoAnswerAsks: v })}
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
                onChange={(v) =>
                  void savePatch({ draftTimeout: { enabled: v } })
                }
              />
            }
          />
          <SetRow
            divider
            title={uiText("draftTimeoutMinutes")}
            description={uiText(
              minutesInvalid()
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
                  value={typedMinutes() ?? String(timeout().minutes)}
                  mono
                  invalid={minutesInvalid()}
                  onChange={typedMinutes.set}
                  onBlur={() => void commitMinutes()}
                  onSubmit={() => void commitMinutes()}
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
                onChange={(action) => {
                  if (action !== timeout().action) {
                    void savePatch({ draftTimeout: { action } });
                  }
                }}
              />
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
  },
  desktop: {
    name: "macPermissionDesktop",
    use: "macPermissionDesktopUse",
  },
  documents: {
    name: "macPermissionDocuments",
    use: "macPermissionDocumentsUse",
  },
  downloads: {
    name: "macPermissionDownloads",
    use: "macPermissionDownloadsUse",
  },
  localNetwork: {
    name: "macPermissionLocalNetwork",
    use: "macPermissionLocalNetworkUse",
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
        {(perms) => (
          <SetSection
            title={uiText("macPermissions")}
            trailing={
              <SetButton
                label={lang() === "zh" ? "重新检查" : "Check again"}
                icon="refresh"
                onPress={() => void perms().check()}
              />
            }
          >
            <Each of={[...macPermissions]} key={(name) => name}>
              {(name, idx) => {
                const reading = () => perms().reading(name());
                const state = () => reading()?.state ?? "unknown";
                const askable = () =>
                  (state() === "notDetermined" || state() === "notUsed") &&
                  requestable(name());
                return (
                  <SetRow
                    divider={idx() > 0}
                    title={uiText(permissionLabels[name()].name)}
                    description={uiText(permissionLabels[name()].use)}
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
                            onPress={() => {
                              void requestPermission(name()).then(() =>
                                perms().check(),
                              );
                            }}
                          />
                        </If>
                        <If
                          when={state() === "denied" || state() === "unknown"}
                        >
                          <SetButton
                            label={uiText("macPermissionOpenSettings")}
                            onPress={() => void openPermissionSettings(name())}
                          />
                        </If>
                      </View>
                    }
                  />
                );
              }}
            </Each>
            <SetRow
              divider
              title={uiText("macPermissionOpenSettings")}
              description={uiText("macPermissionUnreported")}
              trailing={
                <SetButton
                  label={uiText("macPermissionOpenSettings")}
                  icon="external"
                  onPress={() => void openPrivacySettings()}
                />
              }
            />
          </SetSection>
        )}
      </If>
    </View>
  );
}

export function DiagnosticsSection() {
  const host = useHost();
  const lang = useLang();
  const status = () => host.section<DiagnosticsStatus>("diagnostics", "status");
  const diagSettings = () =>
    host.section<DiagnosticsSettings>("diagnostics", "settings");
  const notice = signal<{ tone: "green" | "red"; text: string } | undefined>(
    undefined,
  );
  const busy = signal(false);
  const confirmClear = signal(false);
  const endpointDraft = signal<string | undefined>(undefined);
  const testingExport = signal(false);

  const exportEndpoint = () =>
    endpointDraft() ?? diagSettings()?.export.endpoint ?? "";

  async function copyReport() {
    if (busy()) return;
    busy.set(true);
    notice.set(undefined);
    try {
      const report = await host.call<{ text: string }>(
        "diagnostics",
        "report",
        {},
      );
      await Clipboard.writeText(report.text);
      notice.set({ tone: "green", text: uiText("diagnosticsReportCopied") });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
    }
  }

  async function exportBundle() {
    if (busy()) return;
    busy.set(true);
    notice.set(undefined);
    try {
      const bundle = await host.call<{ name: string; text: string }>(
        "diagnostics",
        "bundle",
        {},
      );
      let downloaded = false;
      const browser = globalThis as {
        document?: {
          createElement: (tag: string) => {
            href: string;
            download: string;
            click: () => void;
          };
        };
      };
      if (browser.document && typeof URL !== "undefined") {
        try {
          const blob = new Blob([bundle.text], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = browser.document.createElement("a");
          a.href = url;
          a.download = bundle.name;
          a.click();
          URL.revokeObjectURL(url);
          downloaded = true;
        } catch {
          downloaded = false;
        }
      }
      if (!downloaded) {
        await Clipboard.writeText(bundle.text);
      }
      notice.set({
        tone: "green",
        text: downloaded
          ? lang() === "zh"
            ? `已导出诊断包 ${bundle.name}`
            : `Exported diagnostics bundle ${bundle.name}`
          : lang() === "zh"
            ? `已生成诊断包 ${bundle.name} 并复制到剪贴板`
            : `Generated diagnostics bundle ${bundle.name} and copied to clipboard`,
      });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
    }
  }

  async function clearDiagnostics() {
    if (busy()) return;
    busy.set(true);
    notice.set(undefined);
    try {
      await host.call("diagnostics", "clear", {});
      confirmClear.set(false);
      notice.set({
        tone: "green",
        text: lang() === "zh" ? "诊断日志已清空" : "Diagnostics logs cleared",
      });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
    }
  }

  async function saveExportEndpoint() {
    if (busy()) return;
    const endpoint = exportEndpoint().trim();
    busy.set(true);
    notice.set(undefined);
    try {
      await host.call(
        "diagnostics",
        "setExport",
        endpoint === "" ? { endpoint, enabled: false } : { endpoint },
      );
      endpointDraft.set(undefined);
      notice.set({
        tone: "green",
        text:
          lang() === "zh" ? "遥测导出端点已保存" : "Telemetry endpoint saved",
      });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
    }
  }

  async function toggleExportEnabled(enabled: boolean) {
    if (busy()) return;
    busy.set(true);
    notice.set(undefined);
    try {
      await host.call("diagnostics", "setExport", { enabled });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
    }
  }

  async function testTelemetryExport() {
    if (testingExport() || busy()) return;
    testingExport.set(true);
    notice.set(undefined);
    try {
      const res = await host.call<ExportTest>("diagnostics", "testExport", {});
      notice.set({
        tone: res.ok ? "green" : "red",
        text: res.ok ? uiText("diagnosticsTestOk") : res.error,
      });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      testingExport.set(false);
    }
  }

  return (
    <View testID="next-settings-diagnostics" style={{ gap: space[24] }}>
      <SetSection title={lang() === "zh" ? "日志与排查" : "Logs & Diagnostics"}>
        <SetRow
          title={lang() === "zh" ? "诊断状态" : "Diagnostics Status"}
          description={
            host.can("diagnostics.logs")
              ? lang() === "zh"
                ? `错误数：${status()?.errors ?? 0} · 最新日志 #${status()?.lastLogId ?? 0}`
                : `Errors: ${status()?.errors ?? 0} · Latest log #${status()?.lastLogId ?? 0}`
              : uiText("diagnosticsUnsupported")
          }
          descriptionMono
          trailing={
            <SetPill
              label={
                (status()?.errors ?? 0) > 0
                  ? `${status()?.errors ?? 0} errors`
                  : lang() === "zh"
                    ? "正常"
                    : "Healthy"
              }
              tone={(status()?.errors ?? 0) > 0 ? "warning" : "green"}
            />
          }
        />
        <SetRow
          divider
          title={lang() === "zh" ? "复制诊断报告" : "Copy Diagnostics Report"}
          description={
            lang() === "zh"
              ? "复制脱敏后的运行摘要与环境信息到剪贴板"
              : "Copy redacted runtime summary and environment info"
          }
          trailing={
            <SetButton
              label={lang() === "zh" ? "复制报告" : "Copy Report"}
              disabled={busy() || !host.can("diagnostics.logs")}
              onPress={() => void copyReport()}
            />
          }
        />
        <SetRow
          divider
          title={lang() === "zh" ? "导出诊断包" : "Export Diagnostics Bundle"}
          description={
            lang() === "zh"
              ? "打包脱敏后的宿主日志、会话状态与环境信息，便于提 Issue"
              : "Bundle redacted host logs, session state, and environment info"
          }
          trailing={
            <SetButton
              label={lang() === "zh" ? "导出诊断包" : "Export Bundle"}
              disabled={busy() || !host.can("diagnostics.bundle")}
              onPress={() => void exportBundle()}
            />
          }
        />
        <If when={host.can("diagnostics.clear")}>
          <SetRow
            divider
            title={uiText("diagnosticsClearTitle")}
            description={uiText("diagnosticsClearBody")}
            trailing={
              <SetButton
                testID="next-diagnostics-clear-btn"
                label={uiText("diagnosticsClearConfirm")}
                tone="danger"
                disabled={busy()}
                onPress={() => confirmClear.set(true)}
              />
            }
          />
        </If>
      </SetSection>

      <If when={diagSettings() && host.can("diagnostics.setExport")}>
        <SetSection title={uiText("diagnosticsTelemetry")}>
          <SetRow
            title={uiText("diagnosticsEndpoint")}
            description={uiText("diagnosticsEndpointHint")}
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  label={uiText("diagnosticsEndpoint")}
                  placeholder="http://localhost:4318"
                  value={exportEndpoint()}
                  mono
                  onChange={endpointDraft.set}
                  onSubmit={() => void saveExportEndpoint()}
                  style={{ width: proxyFieldWidth }}
                />
                <SetButton
                  label={uiText("save")}
                  disabled={busy()}
                  onPress={() => void saveExportEndpoint()}
                />
              </View>
            }
          />
          <SetRow
            divider
            title={uiText("diagnosticsEnabled")}
            description={
              diagSettings()?.export.endpoint
                ? uiText("diagnosticsTestHint")
                : uiText("diagnosticsEnabledHint")
            }
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <If
                  when={
                    diagSettings()?.export.endpoint &&
                    host.can("diagnostics.testExport")
                  }
                >
                  <SetButton
                    label={uiText("diagnosticsTest")}
                    disabled={testingExport() || busy()}
                    onPress={() => void testTelemetryExport()}
                  />
                </If>
                <SetToggle
                  label={uiText("diagnosticsEnabled")}
                  checked={diagSettings()?.export.enabled ?? false}
                  disabled={busy() || !diagSettings()?.export.endpoint}
                  onChange={(on) => void toggleExportEnabled(on)}
                />
              </View>
            }
          />
        </SetSection>
      </If>

      <If when={notice()}>
        {(msg) => <SetStatusBanner tone={msg().tone} text={msg().text} />}
      </If>

      <If when={confirmClear()}>
        <Modal
          testID="next-diagnostics-clear-modal"
          title={uiText("diagnosticsClearTitle")}
          width={confirmModalWidth}
          dismissible={!busy()}
          onClose={() => confirmClear.set(false)}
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
                disabled={busy()}
                onPress={() => confirmClear.set(false)}
              />
              <SetButton
                testID="next-diagnostics-clear-confirm"
                label={uiText("diagnosticsClearConfirm")}
                tone="danger"
                disabled={busy()}
                onPress={() => void clearDiagnostics()}
              />
            </View>
          }
        >
          <NextText variant="small" tone="muted">
            {uiText("diagnosticsClearBody")}
          </NextText>
        </Modal>
      </If>
    </View>
  );
}

export function UpdatesSection() {
  const host = useHost();
  const lang = useLang();
  const checking = signal(false);
  const busy = signal(false);
  const notice = signal<{ tone: "green" | "red"; text: string } | undefined>(
    undefined,
  );
  const check = () => host.upgradeCheck();
  const status = () => host.upgrade();
  const appVersion = appInfo().version ?? "dev";

  async function checkUpdates() {
    if (checking()) return;
    checking.set(true);
    notice.set(undefined);
    try {
      if (host.can("upgrade.check")) await host.checkUpgrade();
      if (clientUpdatable) await clientUpdate.check();
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    } finally {
      checking.set(false);
    }
  }

  async function startHostUpgrade() {
    const latest = check()?.latest;
    if (busy() || !latest || !host.can("upgrade.start")) return;
    busy.set(true);
    notice.set(undefined);
    try {
      await host.call("upgrade", "start", { target: latest });
      notice.set({
        tone: "green",
        text:
          lang() === "zh"
            ? `已启动宿主更新至 ${latest}`
            : `Started host upgrade to ${latest}`,
      });
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    } finally {
      busy.set(false);
    }
  }

  async function setPrerelease(prerelease: boolean) {
    if (busy() || !host.can("upgrade.setPrerelease")) return;
    busy.set(true);
    notice.set(undefined);
    try {
      await host.call("upgrade", "setPrerelease", { prerelease });
      await host.checkUpgrade();
    } catch (cause) {
      notice.set({ tone: "red", text: problemText(cause) });
    } finally {
      busy.set(false);
    }
  }

  return (
    <View testID="next-settings-updates" style={{ gap: space[24] }}>
      <SetSection title={lang() === "zh" ? "版本信息" : "Version & Updates"}>
        <SetRow
          title={lang() === "zh" ? "宿主版本" : "Host Version"}
          description={
            check()
              ? `${check()!.version}${check()!.latest ? ` → ${check()!.latest}` : ""}`
              : host.state().build || "—"
          }
          descriptionMono
          trailing={
            <View style={{ ...row, gap: space[8] }}>
              <If when={check()}>
                {(c) => (
                  <SetPill
                    label={
                      status()?.state === "running"
                        ? lang() === "zh"
                          ? "更新中…"
                          : "Updating…"
                        : c().available
                          ? lang() === "zh"
                            ? "有新版本"
                            : "Update available"
                          : lang() === "zh"
                            ? "已是最新"
                            : "Up to date"
                    }
                    tone={c().available ? "warning" : "green"}
                  />
                )}
              </If>
              <If
                when={
                  check()?.available &&
                  check()?.latest &&
                  host.can("upgrade.start") &&
                  status()?.state !== "running"
                }
              >
                <SetButton
                  testID="next-updates-install-host-btn"
                  label={lang() === "zh" ? "立即更新" : "Update Host"}
                  tone="primary"
                  disabled={busy()}
                  onPress={() => void startHostUpgrade()}
                />
              </If>
              <SetButton
                testID="next-updates-check-btn"
                label={uiText("checkForUpdates")}
                icon="refresh"
                disabled={checking() || !host.can("upgrade.check")}
                onPress={() => void checkUpdates()}
              />
            </View>
          }
        />
        <SetRow
          divider
          title={lang() === "zh" ? "桌面端版本" : "Client Version"}
          description={
            clientUpdate.offer()
              ? `${appVersion} → ${clientUpdate.offer()!.version}`
              : appVersion
          }
          descriptionMono
          trailing={
            <View style={{ ...row, gap: space[8] }}>
              <SetPill
                label={
                  clientUpdate.ready()
                    ? lang() === "zh"
                      ? "准备就绪"
                      : "Ready"
                    : clientUpdate.offer()
                      ? lang() === "zh"
                        ? "有新版本"
                        : "Update available"
                      : lang() === "zh"
                        ? "已是最新"
                        : "Up to date"
                }
                tone={
                  clientUpdate.offer() && !clientUpdate.ready()
                    ? "warning"
                    : "green"
                }
              />
              <If when={clientUpdatable && clientUpdate.offer()}>
                <SetButton
                  label={
                    clientUpdate.ready()
                      ? uiText("restartToUpdate")
                      : uiText("downloadUpdate")
                  }
                  tone="primary"
                  disabled={clientUpdate.busy()}
                  onPress={() => {
                    if (clientUpdate.ready()) void clientUpdate.restart();
                    else void clientUpdate.download();
                  }}
                />
              </If>
            </View>
          }
        />
        <If when={check() && host.can("upgrade.setPrerelease")}>
          <SetRow
            divider
            title={
              lang() === "zh"
                ? "预发布版本（Prerelease）"
                : "Prerelease Channel"
            }
            description={
              lang() === "zh"
                ? "开启后将接收测试版宿主发布"
                : "Receive prerelease host builds when checking for updates"
            }
            trailing={
              <SetToggle
                label="Prerelease"
                checked={check()?.prerelease ?? false}
                disabled={busy() || status()?.state === "running"}
                onChange={(on) => void setPrerelease(on)}
              />
            }
          />
        </If>
      </SetSection>

      <If when={notice()}>
        {(msg) => <SetStatusBanner tone={msg().tone} text={msg().text} />}
      </If>
    </View>
  );
}

export function PluginsSettingsSection(props: {
  onNavigatePlugins?: () => void;
}) {
  const host = useHost();
  const pluginsLoad = useLoadState({ targets: () => ["plugins"] });
  const lang = useLang();
  const settings = signal<MarketSettings | undefined>(undefined);
  const name = signal("");
  const url = signal("");
  const proxy = signal("");
  const busy = signal(false);
  const error = signal("");
  const hasKey = signal<boolean | undefined>(undefined);
  const typedKey = signal("");

  const sources = () => settings()?.sources ?? [];
  const hasComposio = () => sources().some((s) => s.kind === "composio");

  async function callMarket(
    method: string,
    args: Record<string, unknown>,
  ): Promise<boolean> {
    if (busy()) return false;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<MarketSettings>("plugins", method, args);
      settings.set(result);
      proxy.set(result.proxy);
      return true;
    } catch (cause) {
      error.set(problemText(cause));
      return false;
    } finally {
      busy.set(false);
    }
  }

  async function readComposioKey() {
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioStatus",
        {},
      );
      if (hasKey() === undefined) hasKey.set(res.hasKey);
    } catch {
      // Optional on hosts without composioStatus
    }
  }

  async function saveComposioKey() {
    const clean = typedKey().trim();
    if (!clean) {
      error.set(uiText("composioKeyEmpty"));
      return;
    }
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioSetKey",
        { key: clean },
      );
      hasKey.set(res.hasKey);
      typedKey.set("");
      busy.set(false);
      await callMarket("marketSettings", {});
    } catch (cause) {
      error.set(problemText(cause));
      busy.set(false);
    }
  }

  async function clearComposioKey() {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const res = await host.call<{ hasKey: boolean }>(
        "plugins",
        "composioClearKey",
        {},
      );
      hasKey.set(res.hasKey);
      typedKey.set("");
      busy.set(false);
      await callMarket("marketSettings", {});
    } catch (cause) {
      error.set(problemText(cause));
      busy.set(false);
    }
  }

  effect(() => {
    host.subscriptionWire();
    untracked(() => {
      if (host.state().status === "open") {
        void callMarket("marketSettings", {}).then((ok) => {
          if (ok && hasComposio()) void readComposioKey();
        });
      }
    });
  });

  async function addSource() {
    const clean = url().trim();
    if (!clean) return;
    const problem = validateMarketSourceUrl(
      clean,
      sources().map((s) => s.url),
    );
    if (problem === "invalid") {
      error.set(uiText("pluginsSourceInvalid"));
      return;
    }
    if (problem === "duplicate") {
      error.set(uiText("pluginsSourceDuplicate"));
      return;
    }
    if (
      await callMarket("marketAddSource", { url: clean, name: name().trim() })
    ) {
      name.set("");
      url.set("");
    }
  }

  async function saveProxy() {
    const clean = proxy().trim();
    if (!validateMarketProxyUrl(clean)) {
      error.set(uiText("pluginsProxyInvalid"));
      return;
    }
    await callMarket("marketSetProxy", { proxy: clean });
  }

  return (
    <View testID="next-settings-plugins" style={{ gap: space[24] }}>
      <SetSection
        title={uiText("pluginsSourcesTitle")}
        trailing={
          props.onNavigatePlugins ? (
            <SetButton
              label={lang() === "zh" ? "打开插件页" : "Open Plugins"}
              onPress={props.onNavigatePlugins}
            />
          ) : undefined
        }
      >
        <If
          when={sources().length}
          else={
            <NextEmptyState
              testID="next-settings-plugins-empty"
              size="card"
              load={pluginsLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingPluginSources")}
                  compact
                  rows={2}
                />
              }
              empty={{
                title: uiText("pluginsNoSources"),
                description: uiText("pluginsSourcesHint"),
              }}
            />
          }
        >
          <Each of={sources()} key={(s) => s.url}>
            {(item, idx) => (
              <SetRow
                divider={idx() > 0}
                title={item().name || item().url}
                description={
                  item().kind === "composio" && hasKey() === false
                    ? uiText("composioSourceNeedsKey")
                    : item().url
                }
                descriptionMono={item().kind !== "composio"}
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <SetToggle
                      label={item().name || item().url}
                      checked={item().enabled}
                      disabled={
                        busy() ||
                        (item().kind === "composio" && hasKey() === false)
                      }
                      onChange={(enabled) =>
                        void callMarket("marketSetSourceEnabled", {
                          url: item().url,
                          enabled,
                        })
                      }
                    />
                    <If when={item().kind !== "composio"}>
                      <SetButton
                        label={uiText("pluginsRemove")}
                        tone="quiet"
                        disabled={busy()}
                        onPress={() =>
                          void callMarket("marketRemoveSource", {
                            url: item().url,
                          })
                        }
                      />
                    </If>
                  </View>
                }
              />
            )}
          </Each>
        </If>
        <SetRow divider>
          <View style={{ ...row, gap: space[8], flex: 1 }}>
            <SetInput
              label={uiText("pluginsSourceName")}
              value={name()}
              placeholder={uiText("pluginsSourceName")}
              onChange={name.set}
              style={{ width: sourceNameWidth }}
            />
            <SetInput
              label={uiText("pluginsSourceUrl")}
              value={url()}
              placeholder="https://…"
              mono
              onChange={(v) => {
                url.set(v);
                error.set("");
              }}
              onSubmit={() => void addSource()}
              style={{ flex: 1, minWidth: 0 }}
            />
            <SetButton
              label={uiText("pluginsAddSource")}
              disabled={busy() || !url().trim()}
              onPress={() => void addSource()}
            />
          </View>
        </SetRow>
      </SetSection>

      <If when={hasComposio()}>
        <SetSection title={uiText("composioKeyTitle")}>
          <SetRow
            title={
              hasKey() ? uiText("composioKeySet") : uiText("composioKeyNone")
            }
            trailing={
              <View style={{ ...row, gap: space[8] }}>
                <SetInput
                  label={uiText("composioKeyField")}
                  placeholder={uiText("composioKeyField")}
                  value={typedKey()}
                  masked
                  mono
                  onChange={typedKey.set}
                  onSubmit={() => void saveComposioKey()}
                  style={{ width: proxyFieldWidth }}
                />
                <If when={hasKey()}>
                  <SetButton
                    label={uiText("composioKeyClear")}
                    tone="quiet"
                    disabled={busy()}
                    onPress={() => void clearComposioKey()}
                  />
                </If>
                <SetButton
                  label={
                    hasKey()
                      ? uiText("composioKeyReplace")
                      : uiText("composioKeySave")
                  }
                  tone="primary"
                  disabled={busy()}
                  onPress={() => void saveComposioKey()}
                />
              </View>
            }
          />
        </SetSection>
      </If>

      <SetSection title={uiText("pluginsProxyTitle")}>
        <SetRow
          title={uiText("pluginsProxy")}
          description={uiText("pluginsProxyHint")}
          trailing={
            <View style={{ ...row, gap: space[8] }}>
              <SetInput
                label={uiText("pluginsProxy")}
                value={proxy()}
                placeholder="https://mirror.example.com"
                mono
                onChange={(v) => {
                  proxy.set(v);
                  error.set("");
                }}
                onSubmit={() => void saveProxy()}
                style={{ width: proxyFieldWidth }}
              />
              <SetButton
                label={uiText("pluginsProxySave")}
                disabled={busy()}
                onPress={() => void saveProxy()}
              />
            </View>
          }
        />
      </SetSection>

      <If when={error()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>
    </View>
  );
}

export function RuntimesSection() {
  const host = useHost();
  const text = useText();
  const lang = useLang();
  follow(() => "machines");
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

  return (
    <View testID="next-settings-runtimes" style={{ gap: space[24] }}>
      <If
        when={machines().length}
        else={
          <SetSection title={text("runtimes")}>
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
          {(machine) => {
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
                      <SetRow
                        divider={idx() > 0}
                        title={rt().label || rt().id}
                        description={[
                          rt().version,
                          rt().detail,
                          rt().models?.length
                            ? `${rt().models.length} models`
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        descriptionMono
                        trailing={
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
                        }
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
  const host = useHost();
  const lang = useLang();
  const draft = signal("");
  const problem = signal("");
  const saving = signal(false);
  const searchKeyDraft = signal("");
  const searchProblem = signal("");
  const searchSaving = signal(false);

  const config = () => host.section<ProvidersView>("providers", "config");
  const webSearch = () => config()?.webSearch;
  const searchMode = () => webSearchModeOf(webSearch());
  const searchProvider = () => webSearchProviderOf(webSearch());
  const searchHasKey = () => webSearchHasKeyFor(webSearch(), searchProvider());
  const searchEditable = () => host.can("providers.setWebSearch");
  const current = () => config()?.privateNetwork;
  const allow = () => current()?.allow ?? [];
  const loopback = () => current()?.loopback ?? false;
  const invalidReason = (entry: string) =>
    current()?.invalid.find((item) => item.entry === entry)?.reason;
  const editable = () => host.can("providers.setPrivateNetwork");

  async function saveWebSearch(next: {
    mode: WebSearchMode;
    provider?: WebSearchProviderId;
    apiKey?: string | null;
  }) {
    const state = config();
    if (!state || searchSaving()) return false;
    searchSaving.set(true);
    searchProblem.set("");
    try {
      await host.call("providers", "setWebSearch", {
        revision: state.revision,
        ...next,
      });
      return true;
    } catch (error) {
      searchProblem.set(problemText(error));
      return false;
    } finally {
      searchSaving.set(false);
    }
  }

  async function saveSearchKey() {
    const trimmed = searchKeyDraft().trim();
    if (!trimmed) return;
    if (
      await saveWebSearch({
        mode: searchMode(),
        provider: searchProvider(),
        apiKey: trimmed,
      })
    ) {
      searchKeyDraft.set("");
    }
  }

  async function save(next: { allow: string[]; loopback: boolean }) {
    const state = config();
    if (!state || saving()) return false;
    saving.set(true);
    problem.set("");
    try {
      await host.call("providers", "setPrivateNetwork", {
        revision: state.revision,
        ...next,
      });
      return true;
    } catch (error) {
      const reason = parsePrivateNetworkError(error);
      problem.set(
        reason ? uiText(privateNetErrorKey[reason]) : problemText(error),
      );
      return false;
    } finally {
      saving.set(false);
    }
  }

  async function addEntry() {
    const entry = draft().trim();
    if (!entry) return;
    if (allow().includes(entry)) {
      draft.set("");
      return;
    }
    if (await save({ allow: [...allow(), entry], loopback: loopback() })) {
      draft.set("");
    }
  }

  return (
    <View testID="next-settings-network" style={{ gap: space[24] }}>
      <SetSection title={uiText("webSearch")}>
        <SetRow
          title={uiText("webSearchMode")}
          description={
            searchMode() === "off"
              ? uiText("webSearchModeOffHint")
              : searchMode() === "searxng"
                ? uiText("webSearchModeSearxngHint")
                : uiText("webSearchModeProviderHint")
          }
          trailing={
            <SegControl
              testID="next-web-search-mode"
              value={searchMode()}
              options={[
                { value: "off", label: uiText("webSearchModeOff") },
                { value: "searxng", label: uiText("webSearchModeSearxng") },
                { value: "provider", label: uiText("webSearchModeProvider") },
              ]}
              onChange={(mode) => {
                if (searchSaving() || !searchEditable()) return;
                void saveWebSearch({
                  mode,
                  ...(mode === "provider"
                    ? { provider: searchProvider() }
                    : webSearch()?.provider
                      ? { provider: webSearch()!.provider }
                      : {}),
                });
              }}
            />
          }
        />
        <If when={searchMode() === "provider"}>
          <SetRow
            divider
            title={uiText("webSearchProviderLabel")}
            trailing={
              <SetSelect
                testID="next-web-search-provider"
                label={uiText("webSearchProviderLabel")}
                value={searchProvider()}
                options={WEB_SEARCH_PROVIDER_OPTIONS}
                disabled={searchSaving() || !searchEditable()}
                onChange={(provider) => {
                  searchKeyDraft.set("");
                  void saveWebSearch({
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
                  value={searchKeyDraft()}
                  placeholder={
                    searchHasKey()
                      ? uiText("webSearchApiKeyPlaceholderSaved")
                      : uiText("webSearchApiKeyPlaceholderEmpty")
                  }
                  masked
                  readonly={searchSaving() || !searchEditable()}
                  onChange={(v) => {
                    searchKeyDraft.set(v);
                    searchProblem.set("");
                  }}
                  onSubmit={() => void saveSearchKey()}
                  style={{ flex: 1, minWidth: 0 }}
                />
                <SetButton
                  testID="next-web-search-save-key"
                  label={uiText("webSearchSaveKey")}
                  disabled={
                    searchSaving() ||
                    !searchEditable() ||
                    !searchKeyDraft().trim()
                  }
                  onPress={() => void saveSearchKey()}
                />
                <If when={searchHasKey()}>
                  <SetButton
                    testID="next-web-search-clear-key"
                    label={uiText("webSearchClearKey")}
                    tone="danger"
                    disabled={searchSaving() || !searchEditable()}
                    onPress={() =>
                      void saveWebSearch({
                        mode: "provider",
                        provider: searchProvider(),
                        apiKey: null,
                      })
                    }
                  />
                </If>
              </View>
              <NextText
                variant="caption"
                tone={searchHasKey() ? "muted" : "warning"}
              >
                {searchHasKey()
                  ? uiText("webSearchApiKeySaved")
                  : uiText("webSearchApiKeyMissing")}
              </NextText>
            </View>
          </SetRow>
        </If>
      </SetSection>

      <If when={!searchEditable()}>
        <SetStatusBanner tone="warning" text={uiText("webSearchUnsupported")} />
      </If>

      <If when={searchProblem()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <SetSection
        title={lang() === "zh" ? "私有网络访问控制" : uiText("privateNetwork")}
      >
        <SetRow
          title={uiText("privateNetworkLoopback")}
          description={uiText("privateNetworkLoopbackHint")}
          trailing={
            <SetToggle
              testID="next-network-loopback-toggle"
              label={uiText("privateNetworkLoopback")}
              checked={loopback()}
              disabled={saving() || !editable()}
              onChange={(checked) =>
                void save({ allow: allow(), loopback: checked })
              }
            />
          }
        />
      </SetSection>

      <SetSection
        title={
          lang() === "zh"
            ? `允许的私有网段与主机（${allow().length}）`
            : `${uiText("privateNetworkAllowed")} (${allow().length})`
        }
      >
        <If
          when={allow().length}
          else={<SetRow description={uiText("privateNetworkNone")} />}
        >
          <Each of={allow()} key={(entry) => entry}>
            {(entry, idx) => (
              <SetRow
                divider={idx() > 0}
                title={entry()}
                description={
                  invalidReason(entry())
                    ? uiText("privateNetworkIgnored", {
                        reason: uiText(
                          privateNetErrorKey[invalidReason(entry())!],
                        ),
                      })
                    : undefined
                }
                descriptionMono
                trailing={
                  <SetButton
                    label={lang() === "zh" ? "移除" : "Remove"}
                    tone="danger"
                    disabled={saving() || !editable()}
                    onPress={() =>
                      void save({
                        allow: allow().filter((item) => item !== entry()),
                        loopback: loopback(),
                      })
                    }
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
              value={draft()}
              placeholder={uiText("privateNetworkPlaceholder")}
              mono
              invalid={Boolean(problem())}
              readonly={!editable()}
              onChange={(v) => {
                draft.set(v);
                problem.set("");
              }}
              onSubmit={() => void addEntry()}
              style={{ flex: 1, minWidth: 0 }}
            />
            <SetButton
              testID="next-network-add-btn"
              label={uiText("privateNetworkAdd")}
              disabled={saving() || !editable() || !draft().trim()}
              onPress={() => void addEntry()}
            />
          </View>
        </SetRow>
      </SetSection>

      <If when={!editable()}>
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
  const saving = signal(false);
  const restoredTasks = signal<string[]>([]);
  const restoredConversations = signal<string[]>([]);
  const deletingTask = signal<BoardTaskView | undefined>(undefined);
  const deleteBusy = signal(false);
  const error = signal("");

  const days = () => {
    const stored = host.section<TaskBoardSettings>("tasks", "settings");
    return stored ? stored.archiveAfterDays : DEFAULT_TASK_ARCHIVE_DAYS;
  };
  const dayLabel = (value: number | null) => {
    const label = value === null ? "Never" : `${value} days`;
    return value === DEFAULT_TASK_ARCHIVE_DAYS
      ? uiText("autoArchiveDefault", { label })
      : label;
  };

  async function setDays(value: TaskBoardSettings["archiveAfterDays"]) {
    if (saving() || value === days()) return;
    saving.set(true);
    error.set("");
    try {
      await host.call("tasks", "setSettings", { archiveAfterDays: value });
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      saving.set(false);
    }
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
    void host
      .optimistic(id, { archivedAt: null }, () =>
        host.call("tasks", "unarchive", { taskId: id }),
      )
      .catch((cause) => {
        restoredTasks.update((all) => all.filter((item) => item !== id));
        error.set(problemText(cause));
      });
  }

  async function confirmDeleteTask() {
    const task = deletingTask();
    if (!task || deleteBusy()) return;
    deleteBusy.set(true);
    error.set("");
    try {
      await host.call("tasks", "delete", { taskId: task.id });
      deletingTask.set(undefined);
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      deleteBusy.set(false);
    }
  }

  function restoreConversation(id: string) {
    error.set("");
    restoredConversations.update((all) =>
      all.includes(id) ? all : [...all, id],
    );
    void host
      .optimistic(id, { archived: false }, () =>
        host.call("conversations", "update", {
          conversationId: id,
          archived: false,
        }),
      )
      .catch((cause) => {
        restoredConversations.update((all) =>
          all.filter((item) => item !== id),
        );
        error.set(problemText(cause));
      });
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
                  void setDays(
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
            dismissible={!deleteBusy()}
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
                  disabled={deleteBusy()}
                  onPress={() => deletingTask.set(undefined)}
                />
                <SetButton
                  testID="next-delete-archived-task-confirm"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={deleteBusy()}
                  onPress={() => void confirmDeleteTask()}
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
