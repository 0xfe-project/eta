import type {
  ComposioToolkit,
  MarketEntry,
  MarketPreview,
} from "@eta/client-contracts";
import { View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import {
  avatarFill,
  avatarInitial,
  composioAuthHelp,
  composioAuthLabel,
} from "../../../shared/plugins-logic";
import { colors, focusRing, isDarkCanvas, row } from "../../../shared/theme";
import {
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, Modal, NextText } from "../../ui";

// design-value: concept v73 MarketPreview modal is 600px wide with 38px logo
const previewModalWidth = 600;
const previewLogoSize = 38;

export type MarketPreviewTarget =
  | { kind: "composio"; toolkit: ComposioToolkit }
  | { kind: "git"; entry: MarketEntry };

export function MarketPreviewModal(props: {
  target: MarketPreviewTarget;
  preview?: MarketPreview;
  previewLoading: boolean;
  previewError: string;
  actionError: string;
  busy: boolean;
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
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const isComposio = () => props.target.kind === "composio";
  const name = () =>
    props.target.kind === "composio"
      ? props.target.toolkit.name
      : props.target.entry.name;
  const sourceName = () =>
    props.target.kind === "composio"
      ? props.target.toolkit.sourceName
      : props.target.entry.sourceName;
  const description = () =>
    props.target.kind === "composio"
      ? props.target.toolkit.description
      : props.target.entry.description;
  const pinnedSha = () => {
    if (props.target.kind !== "git") return "";
    const sha = props.preview?.sha ?? props.target.entry.rev ?? "";
    return sha ? sha.slice(0, 12) : "HEAD";
  };
  const subtitle = () =>
    props.target.kind === "composio"
      ? `Composio · ${props.target.toolkit.slug}`
      : `${props.target.entry.repo} @${pinnedSha()}`;

  const footerLabel = () =>
    isComposio() ? "Composio" : `pinned @${pinnedSha()}`;

  return (
    <Modal
      testID="next-market-preview-modal"
      title={name()}
      subtitle={subtitle()}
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
          <View style={{ ...row, gap: space[8] }}>
            <View
              role="button"
              focusable
              accessibilityLabel={uiText("close")}
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              focusVisibleStyle={focusRing(c())}
              style={{
                paddingVertical: space[4],
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                backgroundColor: c().canvas,
                boxShadow: [...shadowSet().btn],
                cursor: "pointer",
              }}
            >
              <NextText variant="small" weight={weight.medium}>
                {uiText("close")}
              </NextText>
            </View>

            <If when={props.target.kind === "composio"}>
              {() => {
                const tk = () =>
                  (
                    props.target as {
                      kind: "composio";
                      toolkit: ComposioToolkit;
                    }
                  ).toolkit;
                const isActive = () =>
                  props.composioConnected || props.composioAdded;
                return (
                  <If
                    when={isActive()}
                    else={
                      <View
                        testID="next-market-preview-primary-btn"
                        role="button"
                        focusable
                        accessibilityLabel={
                          tk().auth === "none"
                            ? isZh()
                              ? "添加"
                              : "Add"
                            : isZh()
                              ? "前往浏览器连接"
                              : "Connect in browser"
                        }
                        onPress={() => {
                          if (tk().auth === "none") props.onAddComposio(tk());
                          else props.onConnectComposio(tk());
                        }}
                        hoverStyle={{ opacity: opacity.muted }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          opacity: props.busy ? opacity.disabled : 1,
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="small"
                          tone="buttonInk"
                          weight={weight.strong}
                        >
                          {tk().auth === "none"
                            ? isZh()
                              ? "添加"
                              : "Add"
                            : isZh()
                              ? "前往浏览器连接"
                              : "Connect in browser"}
                        </NextText>
                      </View>
                    }
                  >
                    <View
                      testID="next-market-preview-danger-btn"
                      role="button"
                      focusable
                      accessibilityLabel={
                        tk().auth === "none"
                          ? isZh()
                            ? "移除"
                            : "Remove"
                          : isZh()
                            ? "断开连接"
                            : "Disconnect"
                      }
                      onPress={() => {
                        if (tk().auth === "none") props.onRemoveComposio(tk());
                        else props.onDisconnectComposio(tk());
                      }}
                      hoverStyle={{ backgroundColor: c().redFill }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        opacity: props.busy ? opacity.disabled : 1,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="red"
                        weight={weight.medium}
                      >
                        {tk().auth === "none"
                          ? isZh()
                            ? "移除"
                            : "Remove"
                          : isZh()
                            ? "断开连接"
                            : "Disconnect"}
                      </NextText>
                    </View>
                  </If>
                );
              }}
            </If>

            <If
              when={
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
                          accessibilityLabel={isZh() ? "安装" : "Install"}
                          onPress={() => props.onInstallGit(entry())}
                          hoverStyle={{ opacity: opacity.muted }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            ...row,
                            gap: space[4],
                            paddingVertical: space[4],
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            backgroundColor: c().button,
                            opacity: props.busy ? opacity.disabled : 1,
                            cursor: "pointer",
                          }}
                        >
                          <KubaiIcon name="plus" sm tone="buttonInk" />
                          <NextText
                            variant="small"
                            tone="buttonInk"
                            weight={weight.strong}
                          >
                            {isZh() ? "安装" : "Install"}
                          </NextText>
                        </View>
                      </If>
                    }
                  >
                    <View
                      testID="next-market-preview-open-btn"
                      role="button"
                      focusable
                      accessibilityLabel={isZh() ? "打开" : "Open"}
                      onPress={() => props.onOpenInstalled(entry().name)}
                      hoverStyle={{ opacity: opacity.muted }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {isZh() ? "打开" : "Open"}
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
        {/* Identity row + Source Pill */}
        <View style={{ ...row, gap: space[12] }}>
          <View
            style={{
              width: previewLogoSize,
              height: previewLogoSize,
              borderRadius: radius.lg,
              backgroundColor: c().surface,
              boxShadow: [...shadowSet().btn],
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <NextText
              variant="body"
              weight={weight.bold}
              mono
              style={{ color: avatarFill(name()) }}
            >
              {avatarInitial(name())}
            </NextText>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
            <View style={{ ...row, gap: space[8] }}>
              <View
                style={{
                  paddingHorizontal: space[8],
                  paddingVertical: space[1],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                }}
              >
                <NextText variant="caption" tone="mutedInk" mono>
                  {sourceName()}
                </NextText>
              </View>
            </View>
            <NextText variant="small" tone="mutedInk">
              {description()}
            </NextText>
          </View>
        </View>

        <If when={props.actionError}>
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.lg,
              backgroundColor: c().redFill,
            }}
          >
            <NextText variant="small" tone="red">
              {props.actionError}
            </NextText>
          </View>
        </If>

        {/* Composio Toolkit Detail */}
        <If when={props.target.kind === "composio"}>
          {() => {
            const tk = () =>
              (props.target as { kind: "composio"; toolkit: ComposioToolkit })
                .toolkit;
            return (
              <View style={{ gap: space[12] }}>
                <View
                  style={{
                    ...row,
                    backgroundColor: c().surface,
                    borderRadius: radius.lg,
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                    gap: space[20],
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText variant="caption" tone="muted">
                      {isZh() ? "认证方式" : "Authentication"}
                    </NextText>
                    <NextText variant="small" weight={weight.medium}>
                      {composioAuthLabel(tk().auth)}
                    </NextText>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText variant="caption" tone="muted">
                      {isZh() ? "分类" : "Categories"}
                    </NextText>
                    <NextText variant="small" lines={1}>
                      {tk().categories.length > 0
                        ? tk().categories.join(" · ")
                        : "—"}
                    </NextText>
                  </View>
                </View>
                <NextText variant="small" tone="muted">
                  {composioAuthHelp(tk().auth)}
                </NextText>
              </View>
            );
          }}
        </If>

        {/* Git MarketEntry & MarketPreview Detail */}
        <If when={props.target.kind === "git"}>
          {() => {
            const entry = () =>
              (props.target as { kind: "git"; entry: MarketEntry }).entry;
            return (
              <View style={{ gap: space[16] }}>
                <If when={entry().unsupported !== null}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="small" tone="red">
                      {`${isZh() ? "当前宿主不支持" : "Unsupported"} · ${entry().unsupported}`}
                    </NextText>
                  </View>
                </If>

                <If when={props.previewLoading}>
                  <NextText variant="small" tone="muted">
                    {isZh() ? "正在读取固定提交详情…" : "Loading preview…"}
                  </NextText>
                </If>

                <If when={props.previewError}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="small" tone="red">
                      {props.previewError}
                    </NextText>
                  </View>
                </If>

                <View
                  style={{
                    ...row,
                    backgroundColor: c().surface,
                    borderRadius: radius.lg,
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                    gap: space[20],
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText variant="caption" tone="muted">
                      {isZh() ? "包含内容" : "Contents"}
                    </NextText>
                    <NextText variant="small" weight={weight.medium}>
                      {props.preview
                        ? uiText("marketSummary", {
                            skills: props.preview.skills.length,
                            servers: props.preview.servers.length,
                          })
                        : entry().version || "—"}
                    </NextText>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText variant="caption" tone="muted">
                      {isZh() ? "作者与路径" : "Author & Path"}
                    </NextText>
                    <NextText variant="caption" mono lines={1}>
                      {`${entry().author || sourceName()} · ${entry().path || "/"}`}
                    </NextText>
                  </View>
                </View>

                {/* MCP Servers */}
                <If when={(props.preview?.servers.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {isZh()
                        ? `MCP 服务器（来自固定提交 @${pinnedSha()}）`
                        : `MCP Servers (pinned @${pinnedSha()})`}
                    </NextText>
                    <View
                      style={{
                        backgroundColor: c().surface,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each
                        of={props.preview?.servers ?? []}
                        key={(s) => s.name}
                      >
                        {(srv) => (
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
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
                                <NextText
                                  variant="caption"
                                  tone="mutedInk"
                                  mono
                                >
                                  {srv().transport}
                                </NextText>
                              </View>
                            </View>
                            <NextText variant="caption" tone="mutedInk" mono>
                              {srv().transport === "stdio"
                                ? (srv().command ?? []).join(" ")
                                : (srv().url ?? "")}
                            </NextText>
                            <If when={srv().env.length > 0}>
                              <NextText variant="caption" tone="warning" mono>
                                {`${isZh() ? "需要环境变量：" : "Env: "}${srv().env.join(", ")}`}
                              </NextText>
                            </If>
                            <If when={(srv().missingEnv?.length ?? 0) > 0}>
                              <NextText
                                variant="caption"
                                tone="warningInk"
                                mono
                              >
                                {`${uiText("marketMissingEnv")}: ${(srv().missingEnv ?? []).join(", ")}`}
                              </NextText>
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* Skills */}
                <If when={(props.preview?.skills.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {isZh() ? "包含技能" : "Skills"}
                    </NextText>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                      <Each
                        of={props.preview?.skills ?? []}
                        key={(s) => s.name}
                      >
                        {(skill) => (
                          <View
                            style={{
                              paddingHorizontal: space[8],
                              paddingVertical: space[2],
                              borderRadius: radius.sm,
                              backgroundColor: c().selected,
                            }}
                          >
                            <NextText variant="caption" tone="mutedInk" mono>
                              {skill().name}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* Bundled Agents */}
                <If when={(props.preview?.bundledAgents?.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {uiText("pluginBundledAgents")}
                    </NextText>
                    <View
                      style={{
                        backgroundColor: c().surface,
                        borderRadius: radius.lg,
                        padding: space[4],
                        gap: space[4],
                      }}
                    >
                      <Each
                        of={props.preview?.bundledAgents ?? []}
                        key={(a) => a.id}
                      >
                        {(ag) => (
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              borderRadius: radius.md,
                              backgroundColor: c().canvas,
                              boxShadow: [...shadowSet().btn],
                              gap: space[2],
                            }}
                          >
                            <NextText variant="small" weight={weight.strong}>
                              {ag().name}
                            </NextText>
                            <If when={ag().description}>
                              <NextText variant="caption" tone="muted">
                                {ag().description}
                              </NextText>
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* Config Fields */}
                <If when={(props.preview?.fields.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {isZh() ? "配置项" : "Config Fields"}
                    </NextText>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                      <Each
                        of={props.preview?.fields ?? []}
                        key={(f) => f.name}
                      >
                        {(f) => (
                          <View
                            style={{
                              paddingHorizontal: space[8],
                              paddingVertical: space[2],
                              borderRadius: radius.sm,
                              backgroundColor: c().selected,
                            }}
                          >
                            <NextText variant="caption" tone="mutedInk" mono>
                              {`${f().name}${f().secret ? " *" : ""}`}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>
              </View>
            );
          }}
        </If>
      </View>
    </Modal>
  );
}
