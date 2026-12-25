import type {
  ComposioToolkit,
  MarketEntry,
  MarketPreview,
} from "@eta/client-contracts";
import {
  COMPOSIO_AUTH_CONFIGS_URL,
  composioNeedsOwnConfig,
} from "@eta/client-contracts";
import { Clipboard, openUrl, signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import {
  composioAuthHelp,
  composioAuthLabel,
  marketEntryMarker,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  nextElevation,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextSpinner,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { NextPluginLogo } from "./plugin-logo";

// design-value: prototype v2 calm preview modal is 480px wide with 40px logo
const previewModalWidth = 480;
const previewLogoSize = 40;
const factLabelWidth = 104;
const disclosureTriggerHeight = 36; // design-value: prototype v2 36px progressive disclosure trigger row

export type MarketPreviewTarget =
  | { kind: "composio"; toolkit: ComposioToolkit }
  | { kind: "git"; entry: MarketEntry };

/**
 * Shared flat hairline `<dl>` trust summary & capability inventory used by both
 * `MarketPreviewModal` and `AddPluginModal` (Step 2). Zero nested card-in-surface frames.
 */
export function PluginTrustPreviewBody(props: {
  name: string;
  version?: string | null;
  sourceLabel?: string;
  description: string;
  repo: string;
  path: string;
  homepage?: string | null;
  author?: string;
  requires?: string[];
  preview?: MarketPreview;
  loading: boolean;
  error: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const isZh = () => formatLocale().startsWith("zh");
  const copiedSha = signal(false);
  const technicalOpen = signal(false);

  const pinnedSha = () => props.preview?.sha ?? "";
  const shortSha = () => (pinnedSha() ? pinnedSha().slice(0, 7) : "HEAD");
  const requiresList = () => props.preview?.requires ?? props.requires ?? [];

  const metaParts = () => {
    const parts: string[] = [];
    if (props.sourceLabel) {
      parts.push(
        isZh() ? `来源：${props.sourceLabel}` : `Source: ${props.sourceLabel}`,
      );
    }
    if (props.author) {
      parts.push(isZh() ? `作者：${props.author}` : `By ${props.author}`);
    }
    const ver = props.preview?.version || props.version;
    if (ver) {
      parts.push(`v${ver.replace(/^v/, "")}`);
    }
    if (props.preview) {
      const serverCount = props.preview.servers.length;
      const skillCount = props.preview.skills.length;
      if (serverCount > 0) parts.push(`${serverCount} MCP`);
      if (skillCount > 0) {
        parts.push(
          isZh()
            ? `${skillCount} 技能`
            : `${skillCount} skill${skillCount === 1 ? "" : "s"}`,
        );
      }
    }
    return parts;
  };

  const executionSummary = () => {
    const servers = props.preview?.servers ?? [];
    if (servers.length === 0) {
      return isZh() ? "仅技能/提示词" : "Skills / prompts only";
    }
    const stdioCount = servers.filter((s) => s.transport === "stdio").length;
    const remoteCount = servers.length - stdioCount;
    const parts: string[] = [];
    if (stdioCount > 0) {
      parts.push(isZh() ? `${stdioCount} stdio` : `${stdioCount} stdio`);
    }
    if (remoteCount > 0) {
      parts.push(isZh() ? `${remoteCount} HTTP` : `${remoteCount} HTTP`);
    }
    return parts.join(" · ");
  };

  const hostServers = () =>
    (props.preview?.servers ?? []).filter((s) => s.transport === "stdio");

  const hasTechnicalDetails = () =>
    Boolean(props.repo) ||
    requiresList().length > 0 ||
    Boolean(props.preview?.layout) ||
    (props.preview?.servers.length ?? 0) > 0 ||
    (props.preview?.reports.length ?? 0) > 0;

  function copySha() {
    const sha = pinnedSha();
    if (!sha) return;
    void Clipboard.writeText(sha);
    copiedSha.set(true);
    setTimeout(() => copiedSha.set(false), 1600);
  }

  return (
    <View style={{ gap: space[12] }}>
      {/* Hero */}
      <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
        <NextPluginLogo
          name={props.name}
          size={previewLogoSize}
          homepage={props.homepage ?? null}
          repo={
            props.repo
              ? {
                  repo: props.repo,
                  ref: pinnedSha() || "HEAD",
                  path: props.path,
                }
              : null
          }
        />
        <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
          <NextText variant="subtitle" weight={weight.strong} lines={1}>
            {props.preview?.manifestName || props.name}
          </NextText>
          <If when={props.preview?.description || props.description}>
            <NextText variant="small" tone="mutedInk" lines={3}>
              {props.preview?.description || props.description}
            </NextText>
          </If>
        </View>
      </View>

      {/* Concise mono metadata strip */}
      <If when={metaParts().length > 0}>
        <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
          <Each of={metaParts()} key={(part) => part}>
            {(part) => (
              <NextText variant="caption" tone="faint" mono tabular>
                {part()}
              </NextText>
            )}
          </Each>
        </View>
      </If>

      <If when={props.loading}>
        <View style={{ ...row, gap: space[8], paddingVertical: space[8] }}>
          <NextSpinner size={icon.sm} />
          <NextText variant="small" tone="muted">
            {isZh()
              ? "正在解析提交并检查插件清单…"
              : "Resolving commit & inspecting manifest…"}
          </NextText>
        </View>
      </If>

      <If when={props.error}>
        <NextStatusBanner
          tone="danger"
          role="alert"
          compact
          message={props.error}
        />
      </If>

      {/* Up-front commands the plugin starts on the host, with the variables it sets itself */}
      <If when={hostServers().length > 0}>
        <NextStatusBanner
          testID="next-preview-host-commands"
          tone="warning"
          compact
          title={uiText("marketHostCommands")}
        >
          <View style={{ gap: space[8] }}>
            <Each of={hostServers()} key={(s) => s.name}>
              {(srv) => (
                <NextText variant="caption" tone="ink" mono>
                  {[
                    ...Object.entries(srv().fixedEnv).map(
                      ([name, value]) => `${name}=${value}`,
                    ),
                    ...(srv().command ?? []),
                  ].join(" ")}
                </NextText>
              )}
            </Each>
          </View>
        </NextStatusBanner>
      </If>

      {/* Up-front Credentials / Config field tags (explicit secret / required tags) */}
      <If when={(props.preview?.fields.length ?? 0) > 0}>
        <View style={{ gap: space[8] }}>
          <NextText variant="caption" tone="muted" weight={weight.strong}>
            {isZh() ? "所需凭据与配置" : "Credentials & configuration"}
          </NextText>
          <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
            <Each of={props.preview?.fields ?? []} key={(f) => f.name}>
              {(f) => {
                const tags = () => {
                  const list: string[] = [];
                  if (f().secret) list.push(isZh() ? "密钥" : "secret");
                  list.push(
                    f().required
                      ? isZh()
                        ? "必填"
                        : "required"
                      : isZh()
                        ? "可选"
                        : "optional",
                  );
                  return list.join(" · ");
                };
                return (
                  <View
                    style={{
                      ...row,
                      gap: space[4],
                      paddingHorizontal: space[8],
                      paddingVertical: space[2],
                      borderRadius: radius.sm,
                      backgroundColor: f().required
                        ? c().warningFill
                        : c().selected,
                    }}
                  >
                    <NextText variant="caption" tone="ink" mono>
                      {f().name}
                    </NextText>
                    <NextText
                      variant="caption"
                      tone={f().required ? "warningInk" : "muted"}
                    >
                      {tags()}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>

      {/* Up-front Skills */}
      <If when={(props.preview?.skills.length ?? 0) > 0}>
        <View style={{ gap: space[4] }}>
          <NextText
            variant="caption"
            tone="muted"
            weight={weight.strong}
            tabular
          >
            {isZh()
              ? `包含技能 (${props.preview?.skills.length ?? 0})`
              : `Skills (${props.preview?.skills.length ?? 0})`}
          </NextText>
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
            }}
          >
            <Each of={props.preview?.skills ?? []} key={(s) => s.name}>
              {(skill) => (
                <View
                  style={{
                    paddingVertical: space[8],
                    borderBottomWidth: border.hair,
                    borderColor: c().border,
                    gap: space[2],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="ink"
                    weight={weight.strong}
                    mono
                  >
                    {`/${skill().name}`}
                  </NextText>
                  <If when={skill().description}>
                    <NextText variant="caption" tone="muted" lines={2}>
                      {skill().description}
                    </NextText>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      {/* Up-front Bundled Agents */}
      <If when={(props.preview?.bundledAgents?.length ?? 0) > 0}>
        <View style={{ gap: space[4] }}>
          <NextText
            variant="caption"
            tone="muted"
            weight={weight.strong}
            tabular
          >
            {`${uiText("pluginBundledAgents")} (${props.preview?.bundledAgents?.length ?? 0})`}
          </NextText>
          <View
            style={{
              borderTopWidth: border.hair,
              borderColor: c().border,
            }}
          >
            <Each of={props.preview?.bundledAgents ?? []} key={(a) => a.id}>
              {(ag) => (
                <View
                  style={{
                    paddingVertical: space[8],
                    borderBottomWidth: border.hair,
                    borderColor: c().border,
                    gap: space[2],
                  }}
                >
                  <NextText variant="small" weight={weight.strong}>
                    {ag().name}
                  </NextText>
                  <If when={ag().description}>
                    <NextText variant="caption" tone="muted" lines={2}>
                      {ag().description}
                    </NextText>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      {/* Progressive Disclosure: Technical manifest, pinned commit & MCP server details */}
      <If when={hasTechnicalDetails()}>
        <View
          style={{
            borderRadius: radius.lg,
            backgroundColor: technicalOpen() ? el().recessed : "transparent",
            overflow: "hidden",
          }}
        >
          <View
            testID="next-preview-technical-toggle"
            role="button"
            focusable
            accessibilityLabel={
              isZh() ? "技术清单与服务详情" : "Technical manifest & servers"
            }
            accessibilityState={{ expanded: technicalOpen() }}
            onPress={() => technicalOpen.update((v) => !v)}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              height: disclosureTriggerHeight,
              paddingHorizontal: space[8],
              borderRadius: radius.lg,
              gap: space[8],
              cursor: "pointer",
            }}
          >
            <KubaiIcon
              name={technicalOpen() ? "down" : "right"}
              sm
              tone="muted"
            />
            <NextText variant="small" weight={weight.medium}>
              {isZh() ? "技术清单与服务详情" : "Technical manifest & servers"}
            </NextText>
            <NextText
              variant="caption"
              tone="faint"
              mono
              lines={1}
              style={{ marginLeft: "auto", flexShrink: 1, minWidth: 0 }}
            >
              {props.preview
                ? `@${shortSha()} · ${executionSummary()}`
                : `@${shortSha()}`}
            </NextText>
          </View>

          <If when={technicalOpen()}>
            <View
              style={{
                paddingHorizontal: space[12],
                paddingBottom: space[12],
                gap: space[12],
              }}
            >
              <View
                style={{
                  borderTopWidth: border.hair,
                  borderColor: c().border,
                }}
              >
                <If when={props.repo}>
                  <View
                    style={{
                      ...row,
                      alignItems: "flex-start",
                      gap: space[12],
                      paddingVertical: space[8],
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      style={{ width: factLabelWidth, flexShrink: 0 }}
                    >
                      {isZh() ? "固定提交" : "Pinned commit"}
                    </NextText>
                    <View
                      style={{
                        ...row,
                        flex: 1,
                        minWidth: 0,
                        flexWrap: "wrap",
                        gap: space[8],
                      }}
                    >
                      <NextText variant="caption" mono lines={1}>
                        {`${props.repo.replace(/^https?:\/\//, "").replace(/\.git$/, "")}${props.path && props.path !== "." ? ` / ${props.path}` : ""}`}
                      </NextText>
                      <If when={pinnedSha()}>
                        <View
                          testID="next-preview-copy-sha"
                          role="button"
                          focusable
                          accessibilityLabel={
                            isZh() ? "复制提交哈希" : "Copy commit SHA"
                          }
                          onPress={copySha}
                          hoverStyle={{ backgroundColor: c().selected }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingHorizontal: space[4],
                            paddingVertical: space[1],
                            borderRadius: radius.sm,
                            backgroundColor: c().selectedSoft,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" tone="ink" mono>
                            {copiedSha()
                              ? isZh()
                                ? "已复制"
                                : "Copied"
                              : `@${pinnedSha().slice(0, 12)}`}
                          </NextText>
                          <KubaiIcon name="copy" sm tone="muted" />
                        </View>
                      </If>
                      <If when={props.preview?.proxy}>
                        <View
                          style={{
                            paddingHorizontal: space[4],
                            paddingVertical: space[1],
                            borderRadius: radius.sm,
                            backgroundColor: c().blueFill,
                          }}
                        >
                          <NextText variant="caption" tone="blue" mono>
                            {isZh() ? "代理读取" : "via proxy"}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  </View>
                </If>

                <If when={requiresList().length > 0}>
                  <View
                    style={{
                      ...row,
                      alignItems: "flex-start",
                      gap: space[12],
                      paddingVertical: space[8],
                      borderTopWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      style={{ width: factLabelWidth, flexShrink: 0 }}
                    >
                      {uiText("marketRequires")}
                    </NextText>
                    <View
                      style={{
                        ...row,
                        flex: 1,
                        flexWrap: "wrap",
                        gap: space[4],
                      }}
                    >
                      <Each of={requiresList()} key={(bin) => bin}>
                        {(bin) => (
                          <View
                            style={{
                              paddingHorizontal: space[4],
                              paddingVertical: space[1],
                              borderRadius: radius.sm,
                              backgroundColor: c().selected,
                            }}
                          >
                            <NextText variant="caption" tone="mutedInk" mono>
                              {bin()}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                <If when={props.preview?.layout}>
                  <View
                    style={{
                      ...row,
                      alignItems: "flex-start",
                      gap: space[12],
                      paddingVertical: space[8],
                      borderTopWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      style={{ width: factLabelWidth, flexShrink: 0 }}
                    >
                      {isZh() ? "清单格式" : "Manifest"}
                    </NextText>
                    <NextText variant="caption" tone="mutedInk" mono>
                      {props.preview?.layout}
                    </NextText>
                  </View>
                </If>
              </View>

              <If when={(props.preview?.servers.length ?? 0) > 0}>
                <View style={{ gap: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.strong}
                    tabular
                  >
                    {isZh()
                      ? `MCP 服务器 (${props.preview?.servers.length ?? 0})`
                      : `MCP Servers (${props.preview?.servers.length ?? 0})`}
                  </NextText>
                  <View
                    style={{
                      borderTopWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <Each of={props.preview?.servers ?? []} key={(s) => s.name}>
                      {(srv) => (
                        <View
                          style={{
                            paddingVertical: space[8],
                            borderBottomWidth: border.hair,
                            borderColor: c().border,
                            gap: space[4],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              gap: space[8],
                            }}
                          >
                            <NextText variant="small" weight={weight.strong}>
                              {srv().name}
                            </NextText>
                            <View
                              style={{
                                paddingHorizontal: space[4],
                                paddingVertical: space[1],
                                borderRadius: radius.sm,
                                backgroundColor: c().selected,
                              }}
                            >
                              <NextText variant="caption" tone="mutedInk" mono>
                                {srv().transport}
                              </NextText>
                            </View>
                          </View>
                          <NextText variant="caption" tone="mutedInk" mono>
                            {srv().transport === "stdio"
                              ? (srv().command ?? []).join(" ")
                              : (srv().url ?? "")}
                          </NextText>
                          <If when={Object.keys(srv().fixedEnv).length > 0}>
                            <NextText variant="caption" tone="muted" mono>
                              {`${uiText("marketFixedEnv")}: ${Object.entries(
                                srv().fixedEnv,
                              )
                                .map(([k, v]) => `${k}=${v}`)
                                .join(" ")}`}
                            </NextText>
                          </If>
                          <If when={srv().env.length > 0}>
                            <NextText variant="caption" tone="warningInk" mono>
                              {`${uiText("marketEnv")}: ${srv().env.join(", ")}`}
                            </NextText>
                          </If>
                          <If when={(srv().missingEnv?.length ?? 0) > 0}>
                            <NextText variant="caption" tone="warningInk" mono>
                              {`${uiText("marketMissingEnv")}: ${(srv().missingEnv ?? []).join(", ")}`}
                            </NextText>
                          </If>
                          <If when={srv().headers.length > 0}>
                            <NextText variant="caption" tone="muted" mono>
                              {`${uiText("marketHeaders")}: ${srv().headers.join(", ")}`}
                            </NextText>
                          </If>
                        </View>
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              <If when={(props.preview?.reports.length ?? 0) > 0}>
                <NextText variant="caption" tone="muted">
                  {`${uiText("marketReports")}: ${(props.preview?.reports ?? []).join("; ")}`}
                </NextText>
              </If>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}

export function MarketPreviewModal(props: {
  target: MarketPreviewTarget;
  preview?: MarketPreview;
  previewLoading: boolean;
  previewError: string;
  actionError: string;
  busy: boolean;
  installedName?: string;
  composioConnected: boolean;
  composioAdded: boolean;
  onClose: () => void;
  onConnectComposio: (toolkit: ComposioToolkit) => void;
  onDisconnectComposio: (toolkit: ComposioToolkit) => void;
  onAddComposio: (toolkit: ComposioToolkit) => void;
  onRemoveComposio: (toolkit: ComposioToolkit) => void;
  onInstallGit: (entry: MarketEntry) => void;
  onOpenInstalled: (name: string) => void;
}) {
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());

  const isComposio = () => props.target.kind === "composio";
  const name = () =>
    props.target.kind === "composio"
      ? props.target.toolkit.name
      : props.target.entry.name;
  const sourceName = () =>
    props.target.kind === "composio"
      ? props.target.toolkit.sourceName
      : props.target.entry.sourceName;
  const pinnedSha = () => {
    if (props.target.kind !== "git") return "";
    const sha = props.preview?.sha ?? props.target.entry.rev ?? "";
    return sha ? sha.slice(0, 7) : "";
  };
  const subtitle = () =>
    props.target.kind === "composio"
      ? `Composio · ${props.target.toolkit.slug}`
      : `${props.target.entry.repo.replace(/^https?:\/\//, "").replace(/\.git$/, "")}${pinnedSha() ? ` @${pinnedSha()}` : ""}`;

  const footerLabel = () =>
    isComposio()
      ? "Composio"
      : pinnedSha()
        ? `pinned @${pinnedSha()}`
        : isZh()
          ? "待解析提交"
          : "commit pending";

  return (
    <Modal
      testID="next-market-preview-modal"
      title={name()}
      subtitle={subtitle()}
      subtitleMono
      width={previewModalWidth}
      onClose={props.onClose}
      footer={
        <View
          style={{
            ...row,
            flex: 1,
            justifyContent: "space-between",
            gap: space[12],
          }}
        >
          <NextText variant="caption" tone="faint" mono>
            {footerLabel()}
          </NextText>
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <View
              testID="next-market-preview-close-btn"
              role="button"
              focusable
              accessibilityLabel={uiText("close")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextText variant="small" weight={weight.medium}>
                {uiText("close")}
              </NextText>
            </View>

            <If when={props.installedName}>
              {(installed) => (
                <View
                  testID="next-market-preview-configure-btn"
                  role="button"
                  focusable
                  accessibilityLabel={isZh() ? "立即配置" : "Configure now"}
                  onPress={() => props.onOpenInstalled(installed())}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().button,
                    gap: space[4],
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {isZh() ? "立即配置 →" : "Configure now →"}
                  </NextText>
                </View>
              )}
            </If>

            <If when={!props.installedName && props.target.kind === "composio"}>
              {() => {
                const tk = () =>
                  (
                    props.target as {
                      kind: "composio";
                      toolkit: ComposioToolkit;
                    }
                  ).toolkit;
                return (
                  <>
                    <If when={tk().auth === "none"}>
                      <If
                        when={props.composioAdded}
                        else={
                          <View
                            testID="next-market-preview-primary-btn"
                            role="button"
                            focusable
                            accessibilityLabel={uiText("composioAdd")}
                            onPress={() => props.onAddComposio(tk())}
                            hoverStyle={{ opacity: opacity.muted }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: control.md,
                              paddingHorizontal: space[12],
                              borderRadius: radius.md,
                              backgroundColor: c().button,
                              opacity: props.busy ? opacity.disabled : 1,
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <NextText
                              variant="small"
                              tone="buttonInk"
                              weight={weight.strong}
                            >
                              {uiText("composioAdd")}
                            </NextText>
                          </View>
                        }
                      >
                        <View
                          testID="next-market-preview-danger-btn"
                          role="button"
                          focusable
                          accessibilityLabel={uiText("composioRemove")}
                          onPress={() => props.onRemoveComposio(tk())}
                          hoverStyle={{ backgroundColor: c().redFill }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            opacity: props.busy ? opacity.disabled : 1,
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="red"
                            weight={weight.medium}
                          >
                            {uiText("composioRemove")}
                          </NextText>
                        </View>
                      </If>
                    </If>

                    <If when={tk().auth !== "none"}>
                      <If when={composioNeedsOwnConfig(tk())}>
                        <View
                          testID="next-market-preview-dashboard-btn"
                          role="button"
                          focusable
                          accessibilityLabel={uiText("composioOpenDashboard")}
                          onPress={() =>
                            void openUrl(COMPOSIO_AUTH_CONFIGS_URL)
                          }
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="small" weight={weight.medium}>
                            {uiText("composioOpenDashboard")}
                          </NextText>
                        </View>
                      </If>

                      <If when={props.composioConnected}>
                        <View
                          testID="next-market-preview-danger-btn"
                          role="button"
                          focusable
                          accessibilityLabel={uiText("composioDisconnect")}
                          onPress={() => props.onDisconnectComposio(tk())}
                          hoverStyle={{ backgroundColor: c().redFill }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            opacity: props.busy ? opacity.disabled : 1,
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="red"
                            weight={weight.medium}
                          >
                            {uiText("composioDisconnect")}
                          </NextText>
                        </View>
                      </If>

                      <View
                        testID="next-market-preview-primary-btn"
                        role="button"
                        focusable
                        accessibilityLabel={
                          props.composioConnected
                            ? uiText("composioReconnect")
                            : uiText("composioConnect")
                        }
                        onPress={() => props.onConnectComposio(tk())}
                        hoverStyle={{ opacity: opacity.muted }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          opacity: props.busy ? opacity.disabled : 1,
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {props.composioConnected
                            ? uiText("composioReconnect")
                            : uiText("composioConnect")}
                        </NextText>
                      </View>
                    </If>
                  </>
                );
              }}
            </If>

            <If
              when={
                !props.installedName &&
                props.target.kind === "git" &&
                props.target.entry.unsupported === null
              }
            >
              {() => {
                const entry = () =>
                  (props.target as { kind: "git"; entry: MarketEntry }).entry;
                return (
                  <If
                    when={entry().installed === "this"}
                    else={
                      <If when={entry().installed === "no"}>
                        <View
                          testID="next-market-preview-install-btn"
                          role="button"
                          focusable
                          accessibilityLabel={uiText("marketInstall")}
                          onPress={() => props.onInstallGit(entry())}
                          hoverStyle={{ opacity: opacity.muted }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.md,
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().button,
                            opacity:
                              props.busy || props.previewLoading
                                ? opacity.disabled
                                : 1,
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="buttonInk"
                            weight={weight.strong}
                          >
                            {pinnedSha()
                              ? `${uiText("marketInstall")} @ ${pinnedSha()}`
                              : uiText("marketInstall")}
                          </NextText>
                        </View>
                      </If>
                    }
                  >
                    <View
                      testID="next-market-preview-open-btn"
                      role="button"
                      focusable
                      accessibilityLabel={
                        isZh() ? "打开已安装" : "Open installed"
                      }
                      onPress={() => props.onOpenInstalled(entry().name)}
                      hoverStyle={{ opacity: opacity.muted }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {isZh() ? "打开已安装" : "Open installed"}
                      </NextText>
                    </View>
                  </If>
                );
              }}
            </If>
          </View>
        </View>
      }
    >
      <View style={{ gap: space[16] }}>
        <If when={props.installedName}>
          <NextStatusBanner
            testID="next-market-preview-installed-banner"
            tone="success"
            compact
            message={
              isZh()
                ? `已安装 ${props.installedName}。如需要填写密钥或环境变量，请前往配置。`
                : `Installed ${props.installedName}. Continue to configure required credentials or server env.`
            }
          />
        </If>

        <If when={props.actionError}>
          <NextStatusBanner
            tone="danger"
            role="alert"
            compact
            message={props.actionError}
          />
        </If>

        {/* Composio Toolkit Details */}
        <If when={props.target.kind === "composio"}>
          {() => {
            const tk = () =>
              (props.target as { kind: "composio"; toolkit: ComposioToolkit })
                .toolkit;
            return (
              <View style={{ gap: space[16] }}>
                <View
                  style={{ ...row, gap: space[12], alignItems: "flex-start" }}
                >
                  <NextPluginLogo
                    name={tk().name}
                    size={previewLogoSize}
                    composio={tk().slug}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <NextText
                        variant="subtitle"
                        weight={weight.bold}
                        lines={1}
                      >
                        {tk().name}
                      </NextText>
                      <View
                        style={{
                          paddingHorizontal: space[4],
                          paddingVertical: space[1],
                          borderRadius: radius.sm,
                          backgroundColor: c().selected,
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono>
                          {sourceName()}
                        </NextText>
                      </View>
                    </View>
                    <If when={tk().description}>
                      <NextText variant="small" tone="mutedInk">
                        {tk().description}
                      </NextText>
                    </If>
                  </View>
                </View>

                <View
                  style={{
                    borderTopWidth: border.hair,
                    borderBottomWidth: border.hair,
                    borderColor: c().border,
                  }}
                >
                  <View
                    style={{
                      ...row,
                      gap: space[12],
                      paddingVertical: space[8],
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      style={{ width: factLabelWidth, flexShrink: 0 }}
                    >
                      {isZh() ? "认证方式" : "Authentication"}
                    </NextText>
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <NextText variant="small" weight={weight.medium}>
                        {composioAuthLabel(tk().auth)}
                      </NextText>
                      <NextText variant="caption" tone="muted">
                        {composioAuthHelp(tk().auth)}
                      </NextText>
                    </View>
                  </View>

                  <If when={tk().toolsCount != null}>
                    <View
                      style={{
                        ...row,
                        gap: space[12],
                        paddingVertical: space[8],
                        borderTopWidth: border.hair,
                        borderColor: c().border,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="muted"
                        style={{ width: factLabelWidth, flexShrink: 0 }}
                      >
                        {isZh() ? "提供工具" : "Tools"}
                      </NextText>
                      <NextText variant="small" mono tabular>
                        {String(tk().toolsCount)}
                      </NextText>
                    </View>
                  </If>

                  <If when={tk().categories.length > 0}>
                    <View
                      style={{
                        ...row,
                        gap: space[12],
                        paddingVertical: space[8],
                        borderTopWidth: border.hair,
                        borderColor: c().border,
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="muted"
                        style={{ width: factLabelWidth, flexShrink: 0 }}
                      >
                        {isZh() ? "分类" : "Categories"}
                      </NextText>
                      <View
                        style={{
                          ...row,
                          flex: 1,
                          flexWrap: "wrap",
                          gap: space[4],
                        }}
                      >
                        <Each of={tk().categories} key={(cat) => cat}>
                          {(cat) => (
                            <View
                              style={{
                                paddingHorizontal: space[4],
                                paddingVertical: space[1],
                                borderRadius: radius.sm,
                                backgroundColor: c().selected,
                              }}
                            >
                              <NextText variant="caption" tone="mutedInk">
                                {cat()}
                              </NextText>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  </If>
                </View>

                <If when={composioNeedsOwnConfig(tk())}>
                  <NextStatusBanner
                    tone="warning"
                    compact
                    message={
                      isZh()
                        ? "此工具包需要在 Composio 控制台自行配置 OAuth 认证。"
                        : "This toolkit requires creating your own auth config in the Composio dashboard."
                    }
                  />
                </If>
              </View>
            );
          }}
        </If>

        {/* Git MarketEntry Details */}
        <If when={props.target.kind === "git"}>
          {() => {
            const entry = () =>
              (props.target as { kind: "git"; entry: MarketEntry }).entry;
            const marker = () => marketEntryMarker(entry());
            return (
              <View style={{ gap: space[12] }}>
                <If when={entry().unsupported}>
                  <NextStatusBanner
                    tone="warning"
                    compact
                    message={`${uiText("marketUnsupported")}: ${entry().unsupported}`}
                  />
                </If>
                <If
                  when={
                    !entry().unsupported &&
                    marker() &&
                    entry().installed === "other"
                  }
                >
                  <NextStatusBanner tone="warning" compact message={marker()} />
                </If>
                <PluginTrustPreviewBody
                  name={entry().name}
                  version={entry().version}
                  sourceLabel={entry().sourceName}
                  description={entry().description}
                  repo={entry().repo}
                  path={entry().path}
                  homepage={entry().homepage}
                  author={entry().author}
                  requires={entry().requires}
                  preview={props.preview}
                  loading={props.previewLoading}
                  error={props.previewError}
                />
              </View>
            );
          }}
        </If>
      </View>
    </Modal>
  );
}
