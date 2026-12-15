import type {
  ComposioToolkit,
  MarketEntry,
  MarketPreview,
} from "@eta/client-contracts";
import {
  COMPOSIO_AUTH_CONFIGS_URL,
  composioNeedsOwnConfig,
} from "@eta/client-contracts";
import { openUrl, View } from "nsh";
import { uiText } from "../../../i18n";
import {
  avatarFill,
  avatarInitial,
  composioAuthHelp,
  composioAuthLabel,
  marketEntryMarker,
} from "../../../shared/plugins-logic";
import { colors, nextElevation, row } from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { Modal, NextButton, NextText } from "../../ui";

// design-value: concept v73 MarketPreview modal is 600px wide with 38px logo
const previewModalWidth = 600;
const previewLogoSize = 38;
const metaColMinWidth = 140; // design-value: metadata column minimum width before wrapping in 600px modal
const metaCountMinWidth = 80; // design-value: compact tools count column width in 600px modal
const gitMetaColMinWidth = 160; // design-value: git metadata column minimum width before wrapping in 600px modal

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
  const el = () => nextElevation(c());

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
          <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
            <NextButton
              tone="secondary"
              label={uiText("close")}
              onPress={props.onClose}
            />

            <If when={props.target.kind === "composio"}>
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
                          <NextButton
                            testID="next-market-preview-primary-btn"
                            tone="primary"
                            label={uiText("composioAdd")}
                            busy={props.busy}
                            onPress={() => props.onAddComposio(tk())}
                          />
                        }
                      >
                        <NextButton
                          testID="next-market-preview-danger-btn"
                          tone="danger"
                          label={uiText("composioRemove")}
                          disabled={props.busy}
                          onPress={() => props.onRemoveComposio(tk())}
                        />
                      </If>
                    </If>

                    <If when={tk().auth !== "none"}>
                      <If when={composioNeedsOwnConfig(tk())}>
                        <NextButton
                          testID="next-market-preview-dashboard-btn"
                          tone="secondary"
                          label={uiText("composioOpenDashboard")}
                          onPress={() =>
                            void openUrl(COMPOSIO_AUTH_CONFIGS_URL)
                          }
                        />
                      </If>

                      <If when={props.composioConnected}>
                        <NextButton
                          testID="next-market-preview-danger-btn"
                          tone="danger"
                          label={uiText("composioDisconnect")}
                          disabled={props.busy}
                          onPress={() => props.onDisconnectComposio(tk())}
                        />
                      </If>

                      <NextButton
                        testID="next-market-preview-primary-btn"
                        tone="primary"
                        label={
                          props.composioConnected
                            ? uiText("composioReconnect")
                            : uiText("composioConnect")
                        }
                        busy={props.busy}
                        onPress={() => props.onConnectComposio(tk())}
                      />
                    </If>
                  </>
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
                      <If
                        when={entry().installed === "no"}
                        else={
                          <NextText variant="small" tone="muted">
                            {marketEntryMarker(entry())}
                          </NextText>
                        }
                      >
                        <NextButton
                          testID="next-market-preview-install-btn"
                          tone="primary"
                          icon="plus"
                          label={uiText("marketInstall")}
                          busy={props.busy}
                          onPress={() => props.onInstallGit(entry())}
                        />
                      </If>
                    }
                  >
                    <NextButton
                      testID="next-market-preview-open-btn"
                      tone="primary"
                      label={uiText("nextMarketOpen")}
                      onPress={() => props.onOpenInstalled(entry().name)}
                    />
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
              ...nextElevation(c()).cardStyle,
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
            <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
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
              <If
                when={props.target.kind === "git" && props.target.entry.version}
              >
                <NextText variant="caption" tone="faint" mono>
                  {`v${(props.target as { kind: "git"; entry: MarketEntry }).entry.version}`}
                </NextText>
              </If>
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
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                    gap: space[16],
                    flexWrap: "wrap",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: metaColMinWidth,
                      gap: space[2],
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("composioAuth")}
                    </NextText>
                    <NextText variant="small" weight={weight.medium}>
                      {composioAuthLabel(tk().auth)}
                    </NextText>
                  </View>
                  <View
                    style={{
                      flex: 1,
                      minWidth: metaColMinWidth,
                      gap: space[2],
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("composioCategories")}
                    </NextText>
                    <NextText variant="small" lines={1}>
                      {tk().categories.length > 0
                        ? tk().categories.join(" · ")
                        : "—"}
                    </NextText>
                  </View>
                  <If when={tk().toolsCount !== null}>
                    <View
                      style={{ minWidth: metaCountMinWidth, gap: space[2] }}
                    >
                      <NextText variant="caption" tone="muted">
                        {uiText("composioTools")}
                      </NextText>
                      <NextText variant="small" weight={weight.medium} mono>
                        {String(tk().toolsCount)}
                      </NextText>
                    </View>
                  </If>
                </View>

                <If when={tk().appUrl}>
                  <NextText variant="caption" tone="muted" mono lines={1}>
                    {`${uiText("composioHomepage")}: ${tk().appUrl}`}
                  </NextText>
                </If>

                <NextText variant="small" tone="muted">
                  {composioAuthHelp(tk().auth)}
                </NextText>

                <If
                  when={
                    !tk().managed &&
                    tk().auth !== "none" &&
                    !composioNeedsOwnConfig(tk())
                  }
                >
                  <NextText variant="small" tone="muted">
                    {uiText("composioNotManaged")}
                  </NextText>
                </If>

                <If when={composioNeedsOwnConfig(tk())}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().warningFill,
                    }}
                  >
                    <NextText variant="small" tone="warningInk">
                      {uiText("composioNoManagedLogin")}
                    </NextText>
                  </View>
                </If>

                <If when={tk().auth !== "none"}>
                  <NextText variant="caption" tone="faint">
                    {uiText("composioConnectNote")}
                  </NextText>
                </If>
              </View>
            );
          }}
        </If>

        {/* Git MarketEntry & MarketPreview Detail */}
        <If when={props.target.kind === "git"}>
          {() => {
            const entry = () =>
              (props.target as { kind: "git"; entry: MarketEntry }).entry;
            const requiresList = () =>
              props.preview?.requires ?? entry().requires;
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
                      {`${uiText("marketUnsupported")} · ${entry().unsupported}`}
                    </NextText>
                  </View>
                </If>

                <If when={props.previewLoading}>
                  <NextText variant="small" tone="muted">
                    {uiText("marketReading")}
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
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                    gap: space[20],
                    flexWrap: "wrap",
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: gitMetaColMinWidth,
                      gap: space[2],
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("nextMarketContents")}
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
                  <View
                    style={{
                      flex: 1,
                      minWidth: gitMetaColMinWidth,
                      gap: space[2],
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {uiText("nextMarketAuthorAndPath")}
                    </NextText>
                    <NextText variant="caption" mono lines={1}>
                      {`${entry().author || sourceName()} · ${props.preview?.path || entry().path || "/"}`}
                    </NextText>
                  </View>
                  <If when={requiresList().length > 0}>
                    <View
                      style={{
                        flex: 1,
                        minWidth: gitMetaColMinWidth,
                        gap: space[2],
                      }}
                    >
                      <NextText variant="caption" tone="muted">
                        {uiText("marketRequires")}
                      </NextText>
                      <NextText variant="caption" mono lines={1}>
                        {requiresList().join(", ")}
                      </NextText>
                    </View>
                  </If>
                </View>

                <If when={entry().homepage}>
                  <NextText variant="caption" tone="muted" mono lines={1}>
                    {`${uiText("marketHomepage")}: ${entry().homepage}`}
                  </NextText>
                </If>

                <If
                  when={
                    props.preview?.manifestName &&
                    props.preview.manifestName !== props.preview.name
                  }
                >
                  <NextText variant="caption" tone="muted" mono>
                    {`${uiText("marketManifestName")}: ${props.preview?.manifestName}`}
                  </NextText>
                </If>

                {/* MCP Servers */}
                <If when={(props.preview?.servers.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {uiText("nextMarketPinnedServers", { sha: pinnedSha() })}
                    </NextText>
                    <View
                      style={{
                        ...el().surfaceStyle,
                        borderRadius: radius.lg,
                        overflow: "hidden",
                      }}
                    >
                      <Each
                        of={props.preview?.servers ?? []}
                        key={(s) => s.name}
                      >
                        {(srv, idx) => (
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              gap: space[4],
                              ...(idx() > 0
                                ? {
                                    borderTopWidth: border.hair,
                                    borderColor: el().railBorder,
                                  }
                                : {}),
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
                              <NextText variant="caption" tone="warning" mono>
                                {`${uiText("marketEnv")}: ${srv().env.join(", ")}`}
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

                {/* Skills */}
                <If when={(props.preview?.skills.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.strong}
                    >
                      {uiText("nextMarketSkillsLabel")}
                    </NextText>
                    <View
                      style={{
                        ...el().surfaceStyle,
                        borderRadius: radius.lg,
                        overflow: "hidden",
                      }}
                    >
                      <Each
                        of={props.preview?.skills ?? []}
                        key={(s) => s.name}
                      >
                        {(skill, idx) => (
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              gap: space[2],
                              ...(idx() > 0
                                ? {
                                    borderTopWidth: border.hair,
                                    borderColor: el().railBorder,
                                  }
                                : {}),
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="ink"
                              weight={weight.strong}
                              mono
                            >
                              {skill().name}
                            </NextText>
                            <If when={skill().description}>
                              <NextText
                                variant="caption"
                                tone="muted"
                                lines={2}
                              >
                                {skill().description}
                              </NextText>
                            </If>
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
                        ...el().surfaceStyle,
                        borderRadius: radius.lg,
                        overflow: "hidden",
                      }}
                    >
                      <Each
                        of={props.preview?.bundledAgents ?? []}
                        key={(a) => a.id}
                      >
                        {(ag, idx) => (
                          <View
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              gap: space[2],
                              ...(idx() > 0
                                ? {
                                    borderTopWidth: border.hair,
                                    borderColor: el().railBorder,
                                  }
                                : {}),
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
                      {uiText("marketFields")}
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

                {/* Advisory Reports */}
                <If when={(props.preview?.reports.length ?? 0) > 0}>
                  <NextText variant="caption" tone="muted">
                    {`${uiText("marketReports")}: ${(props.preview?.reports ?? []).join("; ")}`}
                  </NextText>
                </If>
              </View>
            );
          }}
        </If>
      </View>
    </Modal>
  );
}
