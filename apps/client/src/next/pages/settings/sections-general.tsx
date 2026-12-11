import type {
  AgentRuntimeInfo,
  BoardTaskView,
  ConversationSummary,
  DiagnosticsStatus,
  MachineView,
  MarketSettings,
  PrivateNetworkEntryReason,
  ProvidersView,
  TaskBoardSettings,
  TaskDraftTimeout,
} from "@eta/client-contracts";
import type { NotificationPermission } from "nsh";
import type { Message } from "../../../i18n";
import type {
  ChatWidth,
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
  effect,
  platform,
  signal,
  untracked,
  View,
} from "nsh";
import {
  formatLocale,
  languageChoices,
  LanguageSettings,
  uiText,
  useText,
} from "../../../i18n";
import { clientUpdatable, clientUpdate } from "../../../services/client-update";
import { useHost } from "../../../services/host";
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
  validateFontName,
} from "../../../shared/settings-builders";
import { Fonts, row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { NextText, SegControl, TaskGlyph } from "../../ui";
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

const fontFieldWidth = 180;
const minutesInputWidth = 68;
const sourceNameWidth = 140;
const proxyFieldWidth = 200;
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

  const ifaceDraft = signal(fonts().interface);
  const ifaceInvalid = signal(false);
  const monoDraft = signal(fonts().mono);
  const monoInvalid = signal(false);

  effect(() => {
    ifaceDraft.set(fonts().interface);
    monoDraft.set(fonts().mono);
  });

  function commitFont(kind: "interface" | "mono") {
    const draft = kind === "interface" ? ifaceDraft : monoDraft;
    const invalid = kind === "interface" ? ifaceInvalid : monoInvalid;
    const value = draft().trim();
    if (!validateFontName(value)) {
      invalid.set(true);
      return;
    }
    invalid.set(false);
    draft.set(value);
    if (value !== fonts()[kind]) {
      props.onFonts({ ...fonts(), [kind]: value });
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
            title={text("palette")}
            description={
              lang() === "zh"
                ? "应用全局语义色板（默认 / Catppuccin / Nord 等）"
                : "Apply global semantic color palette"
            }
            trailing={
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
            ifaceInvalid() ? text("invalidFont") : text("interfaceFontHint")
          }
          trailing={
            <SetInput
              label={text("interfaceFont")}
              value={ifaceDraft()}
              placeholder="Geist Variable / Eta Sans"
              invalid={ifaceInvalid()}
              onChange={(v) => {
                ifaceDraft.set(v);
                ifaceInvalid.set(false);
              }}
              onBlur={() => commitFont("interface")}
              onSubmit={() => commitFont("interface")}
              style={{ width: fontFieldWidth }}
            />
          }
        />
        <SetRow
          divider
          title={text("monoFont")}
          description={
            monoInvalid() ? text("invalidFont") : text("monoFontHint")
          }
          trailing={
            <SetInput
              label={text("monoFont")}
              value={monoDraft()}
              placeholder={text("sameAsInterface")}
              mono
              invalid={monoInvalid()}
              onChange={(v) => {
                monoDraft.set(v);
                monoInvalid.set(false);
              }}
              onBlur={() => commitFont("mono")}
              onSubmit={() => commitFont("mono")}
              style={{ width: fontFieldWidth }}
            />
          }
        />
      </SetSection>
    </View>
  );
}

export function TasksSection() {
  const host = useHost();
  const lang = useLang();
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
          <If when={timeout().enabled}>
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
                  <SetSelect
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
                </View>
              }
            />
          </If>
        </SetSection>
      </If>
      <If when={lang() === "zh" && false}>
        <View />
      </If>
    </View>
  );
}

export function NotificationsSection(props: {
  notifications?: {
    enabled: () => boolean;
    changeEnabled: (on: boolean) => void;
  };
}) {
  const lang = useLang();
  const allowed = signal<NotificationPermission>("unavailable");
  effect(() => {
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
        <If when={allowed() === "default"}>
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

export function PermissionsSection() {
  const lang = useLang();
  const permissions = createPermissionReading();

  return (
    <View testID="next-settings-permissions" style={{ gap: space[24] }}>
      <If
        when={onMac}
        else={
          <SetSection
            title={lang() === "zh" ? "系统权限" : "System Permissions"}
          >
            <SetRow
              title={
                lang() === "zh"
                  ? "当前平台无需额外 macOS 权限"
                  : "No extra macOS permissions required"
              }
              description={
                lang() === "zh"
                  ? `当前运行平台：${platform.os}`
                  : `Current platform: ${platform.os}`
              }
              trailing={
                <SetPill label={lang() === "zh" ? "正常" : "OK"} tone="green" />
              }
            />
          </SetSection>
        }
      >
        <SetSection
          title={uiText("macPermissions")}
          trailing={
            <SetButton
              label={lang() === "zh" ? "重新检查" : "Check again"}
              icon="refresh"
              onPress={() => void permissions.check()}
            />
          }
        >
          <Each of={[...macPermissions]} key={(name) => name}>
            {(name, idx) => {
              const reading = () => permissions.reading(name());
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
                              permissions.check(),
                            );
                          }}
                        />
                      </If>
                      <If when={state() === "denied" || state() === "unknown"}>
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
      </If>
    </View>
  );
}

export function DiagnosticsSection() {
  const host = useHost();
  const lang = useLang();
  const status = () => host.section<DiagnosticsStatus>("diagnostics", "status");
  const notice = signal<{ tone: "green" | "red"; text: string } | undefined>(
    undefined,
  );
  const busy = signal(false);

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
      await Clipboard.writeText(bundle.text);
      notice.set({
        tone: "green",
        text:
          lang() === "zh"
            ? `已生成诊断包 ${bundle.name} 并复制到剪贴板`
            : `Generated diagnostics bundle ${bundle.name} and copied to clipboard`,
      });
    } catch (error) {
      notice.set({ tone: "red", text: problemText(error) });
    } finally {
      busy.set(false);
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
              disabled={busy() || !host.can("diagnostics.logs")}
              onPress={() => void exportBundle()}
            />
          }
        />
      </SetSection>
      <If when={notice()}>
        {(msg) => <SetStatusBanner tone={msg().tone} text={msg().text} />}
      </If>
    </View>
  );
}

export function UpdatesSection() {
  const host = useHost();
  const lang = useLang();
  const checking = signal(false);
  const check = () => host.upgradeCheck();
  const appVersion = appInfo().version ?? "dev";

  async function checkUpdates() {
    if (checking()) return;
    checking.set(true);
    try {
      if (host.can("upgrade.check")) await host.checkUpgrade();
      if (clientUpdatable) await clientUpdate.check();
    } finally {
      checking.set(false);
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
                      c().available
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
              <SetButton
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
          description={appVersion}
          descriptionMono
          trailing={
            <SetPill
              label={
                clientUpdate.ready()
                  ? lang() === "zh"
                    ? "准备就绪"
                    : "Ready"
                  : lang() === "zh"
                    ? "已是最新"
                    : "Up to date"
              }
              tone="green"
            />
          }
        />
      </SetSection>
    </View>
  );
}

export function PluginsSettingsSection(props: {
  onNavigatePlugins?: () => void;
}) {
  const host = useHost();
  const lang = useLang();
  const settings = signal<MarketSettings | undefined>(undefined);
  const name = signal("");
  const url = signal("");
  const proxy = signal("");
  const busy = signal(false);
  const error = signal("");

  async function callMarket(method: string, args: Record<string, unknown>) {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      const result = await host.call<MarketSettings>("plugins", method, args);
      settings.set(result);
      proxy.set(result.proxy);
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      busy.set(false);
    }
  }

  effect(() => {
    host.subscriptionWire();
    untracked(() => {
      if (host.state().status === "open") {
        void callMarket("marketSettings", {});
      }
    });
  });

  const sources = () => settings()?.sources ?? [];

  async function addSource() {
    const clean = url().trim();
    if (!clean) return;
    await callMarket("marketAddSource", { url: clean, name: name().trim() });
    name.set("");
    url.set("");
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
            <SetRow
              title={uiText("pluginsNoSources")}
              description={uiText("pluginsSourcesHint")}
            />
          }
        >
          <Each of={sources()} key={(s) => s.url}>
            {(item, idx) => (
              <SetRow
                divider={idx() > 0}
                title={item().name || item().url}
                description={item().url}
                descriptionMono
                trailing={
                  <View style={{ ...row, gap: space[8] }}>
                    <SetToggle
                      label={item().name || item().url}
                      checked={item().enabled}
                      disabled={busy()}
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
              onChange={url.set}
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
                onChange={proxy.set}
                onSubmit={() =>
                  void callMarket("marketSetProxy", { proxy: proxy().trim() })
                }
                style={{ width: proxyFieldWidth }}
              />
              <SetButton
                label={uiText("pluginsProxySave")}
                disabled={busy()}
                onPress={() =>
                  void callMarket("marketSetProxy", { proxy: proxy().trim() })
                }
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
  const lists = signal<Record<string, AgentRuntimeInfo[] | null>>({});
  const probing = signal<Record<string, boolean>>({});
  const machines = () => acpMachines(host.list<MachineView>("machines"));

  async function probe(machine: MachineView, fresh: boolean) {
    if (!host.can("agents.runtimes") || !acpReachable(machine)) return;
    probing.set({ ...probing(), [machine.id]: true });
    try {
      const res = await host.call<{ runtimes: AgentRuntimeInfo[] }>(
        "agents",
        "runtimes",
        {
          ...(machine.kind === "primary" ? {} : { machineId: machine.id }),
          ...(fresh ? { fresh: true } : {}),
        },
        { timeoutMs: 30_000 },
      );
      lists.set({ ...lists(), [machine.id]: res.runtimes });
    } catch {
      lists.set({ ...lists(), [machine.id]: null });
    } finally {
      probing.set({ ...probing(), [machine.id]: false });
    }
  }

  effect(() => {
    for (const m of machines()) {
      if (acpReachable(m) && !(m.id in lists())) {
        void probe(m, false);
      }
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
            return (
              <SetSection
                title={`${machine().name}${machine().kind === "primary" ? (lang() === "zh" ? " · 主节点" : " · Primary") : ""}`}
                trailing={
                  <SetButton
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
                  when={items()?.length}
                  else={
                    <SetRow
                      title={
                        items() === undefined
                          ? uiText("loadingEllipsis")
                          : lang() === "zh"
                            ? "无法读取运行时列表"
                            : "Could not read runtimes"
                      }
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

  const config = () => host.section<ProvidersView>("providers", "config");
  const current = () => config()?.privateNetwork;
  const allow = () => current()?.allow ?? [];
  const loopback = () => current()?.loopback ?? false;
  const invalidReason = (entry: string) =>
    current()?.invalid.find((item) => item.entry === entry)?.reason;
  const editable = () => host.can("providers.setPrivateNetwork");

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
      <SetSection
        title={
          lang() === "zh"
            ? "web_fetch 私有网络访问控制"
            : uiText("privateNetwork")
        }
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

      <If when={problem()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>
    </View>
  );
}

export function ArchivedSection() {
  const host = useHost();
  const lang = useLang();
  const saving = signal(false);
  const restoredTasks = signal<string[]>([]);
  const restoredConversations = signal<string[]>([]);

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
    await host.action(() =>
      host.call("tasks", "setSettings", { archiveAfterDays: value }),
    );
    saving.set(false);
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

  function restoreTask(id: string) {
    restoredTasks.update((all) => (all.includes(id) ? all : [...all, id]));
    void host
      .optimistic(id, { archivedAt: null }, () =>
        host.call("tasks", "unarchive", { taskId: id }),
      )
      .catch(() => {
        restoredTasks.update((all) => all.filter((item) => item !== id));
      });
  }

  function restoreConversation(id: string) {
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
      .catch(() => {
        restoredConversations.update((all) =>
          all.filter((item) => item !== id),
        );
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
                description={new Date(
                  task().archivedAt ?? task().updatedAt,
                ).toLocaleDateString(formatLocale(), {
                  month: "short",
                  day: "numeric",
                })}
                trailing={
                  <SetButton
                    testID={`next-restore-task-${task().id}`}
                    label={uiText("restore")}
                    onPress={() => restoreTask(task().id)}
                  />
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
    </View>
  );
}
