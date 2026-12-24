import type {
  MachineView,
  McpDraft,
  McpDraftProblems,
  McpFileScope,
  McpFileServer,
  McpServerView,
} from "@eta/client-contracts";
import {
  checkMcpDraft,
  emptyMcpDraft,
  mcpDraftOf,
  mcpNameTaken,
} from "@eta/client-contracts";
import { cleanup, Clipboard, effect, signal, View } from "nsh";
import { useMutation, useQuery } from "tanstack-query-nsh";
import { mcpApi } from "../../../api/domains/mcp";
import { useTransport } from "../../../api/transport";
import { useSubscription } from "../../../api/use-subscription";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import {
  mcpServerKey,
  serverStatus,
  statusTone,
  toolsDescription,
  transportDescription,
} from "../../../shared/mcp-presentation";
import { primaryWritableProjects } from "../../../shared/settings-builders";
import { colors, focusRing, row } from "../../../shared/theme";
import { space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextEmptyState,
  NextListSkeleton,
  NextText,
  SegControl,
} from "../../ui";
import {
  SetButton,
  SetFormField,
  SetIconButton,
  SetInput,
  SetPill,
  SetRow,
  SetSection,
  SetSectionIntro,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

const modalWidth = 540;
const oauthModalWidth = 480;
const confirmModalWidth = 420;
const COPY_FEEDBACK_MS = 1600;

const mcpProblemMessages: Record<string, Parameters<typeof uiText>[0]> = {
  "errors.nameRequired": "mcpErrorNameRequired",
  "errors.urlRequired": "mcpErrorUrlRequired",
  "errors.urlInvalid": "mcpErrorUrlInvalid",
  "errors.commandRequired": "acpErrorCommandRequired",
  "errors.env.noEquals": "acpErrorEnvNoEquals",
  "errors.env.emptyKey": "acpErrorEnvEmptyKey",
  "errors.env.duplicate": "acpErrorEnvDuplicate",
};

export function McpServersSection() {
  const host = useHost();
  const transport = useTransport();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const c = colors();

  const mcpSub = useSubscription(() => mcpApi.subscriptions.servers());
  const liveServers = () => mcpSub.data() ?? [];
  const projects = () =>
    primaryWritableProjects(
      host.list<MachineView>("machines"),
      host.projects(),
    );
  const canEdit = () =>
    host.can("mcp.saveServer") && host.can("mcp.deleteServer");

  const selectedScopeKey = signal("global");
  const error = signal("");
  const listError = signal("");
  /** Each agent group of live connections: collapsed until it is opened (or holds an error). */
  const openGroups = signal<Record<string, boolean>>({});

  const modalOpen = signal(false);
  const editingName = signal<string | undefined>(undefined);
  const editingServer = signal<McpFileServer | undefined>(undefined);
  const modalScopeKey = signal("global");
  const draft = signal<McpDraft>(emptyMcpDraft);
  const problems = signal<McpDraftProblems>({});

  // OAuth & connection lifecycle state
  const detailKey = signal<string | undefined>(undefined);
  const oauthTarget = signal<McpServerView | undefined>(undefined);
  const oauthCallback = signal("");
  const logoutTarget = signal<McpServerView | undefined>(undefined);
  const busyServerKey = signal<string | undefined>(undefined);
  const busyKind = signal<"" | "login" | "complete" | "logout" | "reconnect">(
    "",
  );
  const actionBanner = signal<
    { tone: "green" | "red"; text: string } | undefined
  >(undefined);
  const linkCopied = signal(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(copyTimer));

  const scopeFromKey = (key: string): McpFileScope =>
    key === "global" ? { kind: "global" } : { kind: "project", projectId: key };

  const scopeLabel = (key: string) => {
    if (key === "global")
      return lang() === "zh"
        ? "全局 (~/.eta/mcp.json)"
        : "Global (~/.eta/mcp.json)";
    const proj = projects().find((p) => p.id === key);
    return `${proj?.display ?? key} (.mcp.json)`;
  };

  const fileQuery = useQuery(() =>
    mcpApi.queries.servers(transport, scopeFromKey(selectedScopeKey()), {
      enabled: host.can("mcp.servers"),
    }),
  );
  const saveMutation = useMutation(() =>
    mcpApi.mutations.saveServer(transport, "inline"),
  );
  const deleteMutation = useMutation(() =>
    mcpApi.mutations.deleteServer(transport, "inline"),
  );
  const loginMutation = useMutation(() => mcpApi.mutations.login(transport));
  const oauthPending = () => oauthTarget() && loginMutation.data();
  const completeLoginMutation = useMutation(() =>
    mcpApi.mutations.completeLogin(transport, "inline"),
  );
  const reconnectMutation = useMutation(() =>
    mcpApi.mutations.reconnect(transport),
  );
  const logoutMutation = useMutation(() => mcpApi.mutations.logout(transport));
  // Disabled `skipToken` queries keep `isPending() === true` in query-core v5.
  const reading = () => host.can("mcp.servers") && fileQuery.isPending();
  const busy = () => saveMutation.isPending() || deleteMutation.isPending();

  function openModal(server?: McpFileServer) {
    problems.set({});
    error.set("");
    modalScopeKey.set(selectedScopeKey());
    if (server) {
      editingName.set(server.name);
      editingServer.set(server);
      draft.set(mcpDraftOf(server));
    } else {
      editingName.set(undefined);
      editingServer.set(undefined);
      draft.set(emptyMcpDraft);
    }
    modalOpen.set(true);
  }

  const operating = (s: McpServerView) =>
    !s.overriddenBy && s.state !== "disabled";

  const isActionBusy = (
    s: McpServerView,
    kind: "login" | "complete" | "logout" | "reconnect",
  ) => busyServerKey() === mcpServerKey(s) && busyKind() === kind;

  async function startLogin(srv: McpServerView) {
    if (busyKind()) return;
    const key = mcpServerKey(srv);
    busyServerKey.set(key);
    busyKind.set("login");
    actionBanner.set(undefined);
    try {
      const origin = host.address()?.origin;
      const result = await loginMutation.mutateAsync({
        agentId: srv.agentId,
        server: srv.server,
        ...(origin ? { redirectOrigin: origin } : {}),
      });
      oauthTarget.set(srv);
      oauthCallback.set("");
      linkCopied.set(false);
      void openExternalLink(result.authorizationUrl).catch(() => {});
    } catch (cause) {
      actionBanner.set({ tone: "red", text: problemText(cause) });
    } finally {
      busyKind.set("");
      busyServerKey.set(undefined);
    }
  }

  function closeLogin() {
    oauthTarget.set(undefined);
    loginMutation.reset();
    oauthCallback.set("");
  }

  function loginSucceeded(target: McpServerView) {
    closeLogin();
    actionBanner.set({
      tone: "green",
      text: `${target.server} · ${uiText("mcpSignedIn")}`,
    });
  }

  // The browser callback can consume the pending login without a manual submission.
  effect(() => {
    const target = oauthTarget();
    if (!target || !oauthPending()) return;
    const key = mcpServerKey(target);
    if (
      liveServers().some(
        (s) => s.auth === "signed_in" && mcpServerKey(s) === key,
      )
    )
      loginSucceeded(target);
  });

  async function finishLogin() {
    const target = oauthTarget();
    const pending = oauthPending();
    const callbackUrl = oauthCallback().trim();
    if (!target || !pending || !callbackUrl || busyKind()) return;
    const key = mcpServerKey(target);
    busyServerKey.set(key);
    busyKind.set("complete");
    actionBanner.set(undefined);
    try {
      await completeLoginMutation.mutateAsync({
        pendingId: pending.pendingId,
        callbackUrl,
      });
      if (oauthPending() === pending) loginSucceeded(target);
    } catch (cause) {
      if (oauthPending() === pending)
        actionBanner.set({ tone: "red", text: problemText(cause) });
    } finally {
      busyKind.set("");
      busyServerKey.set(undefined);
    }
  }

  async function reconnectServer(srv: McpServerView) {
    if (busyKind()) return;
    const key = mcpServerKey(srv);
    busyServerKey.set(key);
    busyKind.set("reconnect");
    actionBanner.set(undefined);
    try {
      const result = await reconnectMutation.mutateAsync({
        agentId: srv.agentId,
        server: srv.server,
      });
      if (result.ok) {
        actionBanner.set({
          tone: "green",
          text: `${srv.server} · ${uiText("mcpConnected")}`,
        });
      } else {
        actionBanner.set({
          tone: "red",
          text:
            result.message ?? uiText("mcpReloadFailed", { server: srv.server }),
        });
      }
    } catch (cause) {
      actionBanner.set({ tone: "red", text: problemText(cause) });
    } finally {
      busyKind.set("");
      busyServerKey.set(undefined);
    }
  }

  async function confirmSignOut() {
    const target = logoutTarget();
    if (!target || busyKind()) return;
    const key = mcpServerKey(target);
    busyServerKey.set(key);
    busyKind.set("logout");
    actionBanner.set(undefined);
    try {
      await logoutMutation.mutateAsync({
        agentId: target.agentId,
        server: target.server,
      });
      logoutTarget.set(undefined);
      actionBanner.set({
        tone: "green",
        text: `${target.server} · ${uiText("mcpNotSignedIn")}`,
      });
    } catch (cause) {
      actionBanner.set({ tone: "red", text: problemText(cause) });
    } finally {
      busyKind.set("");
      busyServerKey.set(undefined);
    }
  }

  async function copyAuthLink(url: string) {
    try {
      await Clipboard.writeText(url);
      linkCopied.set(true);
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => linkCopied.set(false), COPY_FEEDBACK_MS);
    } catch {
      // Headless environments may lack clipboard access
    }
  }

  function change(key: keyof McpDraft, value: string | boolean) {
    draft.update((cur) => ({ ...cur, [key]: value }));
    problems.update((cur) => {
      const rest = { ...cur };
      delete rest[key as keyof McpDraftProblems];
      return rest;
    });
    error.set("");
  }

  function fieldError(field: keyof McpDraftProblems): string | undefined {
    const p = problems()[field];
    if (!p) return undefined;
    const key = mcpProblemMessages[p.key];
    return key ? uiText(key, { line: p.line ?? "" }) : p.key;
  }

  const configuredServers = () => fileQuery.data()?.servers ?? [];

  async function saveServer() {
    if (busy()) return;
    const checked = checkMcpDraft(draft());
    if (!checked.ok) {
      problems.set(checked.problems);
      return;
    }
    const existingNames =
      modalScopeKey() === selectedScopeKey()
        ? configuredServers()
            .map((s) => s.name)
            .filter((n) => n !== editingName())
        : [];
    if (mcpNameTaken(checked.server.name, existingNames)) {
      error.set(
        lang() === "zh"
          ? `已存在名为 "${checked.server.name}" 的 MCP 服务器`
          : `An MCP server named "${checked.server.name}" already exists`,
      );
      return;
    }
    problems.set({});
    error.set("");
    try {
      await saveMutation.mutateAsync({
        scope: scopeFromKey(modalScopeKey()),
        server: checked.server,
        ...(editingName() ? { previousName: editingName() } : {}),
      });
      modalOpen.set(false);
    } catch (cause) {
      error.set(problemText(cause));
    }
  }

  async function toggleServer(server: McpFileServer, enabled: boolean) {
    if (busy()) return;
    listError.set("");
    try {
      const checked = checkMcpDraft({
        ...mcpDraftOf(server),
        disabled: !enabled,
      });
      if (checked.ok) {
        await saveMutation.mutateAsync({
          scope: scopeFromKey(selectedScopeKey()),
          server: checked.server,
          previousName: server.name,
        });
      }
    } catch (cause) {
      listError.set(problemText(cause));
    }
  }

  async function deleteServer(name: string) {
    if (busy()) return;
    listError.set("");
    try {
      await deleteMutation.mutateAsync({
        scope: scopeFromKey(selectedScopeKey()),
        name,
      });
      if (editingName() === name) modalOpen.set(false);
    } catch (cause) {
      const msg = problemText(cause);
      if (modalOpen()) error.set(msg);
      else listError.set(msg);
    }
  }

  const scopeOptions = () => [
    {
      value: "global",
      label:
        lang() === "zh" ? "全局 (~/.eta/mcp.json)" : "Global (~/.eta/mcp.json)",
    },
    ...projects().map((p) => ({
      value: p.id,
      label: `${p.display} (.mcp.json)`,
    })),
  ];

  const liveMatch = (name: string) =>
    liveServers().find((s) => s.server === name);

  /** The live connections grouped by the agent that owns each, first seen first. */
  const liveGroups = () => {
    const byAgent = new Map<string, McpServerView[]>();
    for (const item of liveServers()) {
      const items = byAgent.get(item.agentId) ?? [];
      items.push(item);
      byAgent.set(item.agentId, items);
    }
    return [...byAgent.entries()].map(([agentId, servers]) => ({
      agentId,
      agentName: servers[0]?.agentName || agentId,
      servers,
    }));
  };

  // A group needing a person (an error, or a sign-in waiting) opens without a click, and
  // stays open until they close it themselves: a sign-in finishing mid-visit must not slam
  // the list shut in front of them.
  effect(() => {
    for (const group of liveGroups()) {
      if (!group.servers.some((s) => s.error || s.auth === "needs_login"))
        continue;
      if (openGroups()[group.agentId] !== undefined) continue;
      openGroups.update((prev) => ({ ...prev, [group.agentId]: true }));
    }
  });

  return (
    <View testID="next-settings-mcp" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "管理全局 (~/.eta/mcp.json) 或项目级 .mcp.json 中配置的 MCP 服务器"
            : "Manage MCP servers configured in global ~/.eta/mcp.json or per-project .mcp.json"
        }
        action={
          <SetButton
            testID="next-mcp-add-btn"
            label={uiText("mcpAddServer")}
            tone="primary"
            icon="plus"
            disabled={!canEdit()}
            onPress={() => openModal()}
          />
        }
      />

      <SetSection
        searchRowId="mcp-servers"
        title={
          fileQuery.data()
            ? `${scopeLabel(selectedScopeKey())} · ${configuredServers().length}`
            : scopeLabel(selectedScopeKey())
        }
        trailing={
          <SetSelect
            testID="next-mcp-scope-select"
            label={lang() === "zh" ? "作用域" : "Scope"}
            value={selectedScopeKey()}
            options={scopeOptions()}
            onChange={(key) => selectedScopeKey.set(key)}
          />
        }
      >
        <If
          when={configuredServers().length}
          else={
            <NextEmptyState
              testID="next-settings-mcp-empty"
              size="card"
              load={mcpSub}
              status={
                fileQuery.isError()
                  ? "error"
                  : reading()
                    ? "loading"
                    : mcpSub.shown()
              }
              error={
                fileQuery.isError()
                  ? {
                      title: uiText("mcpDidNotLoad"),
                      description: problemText(fileQuery.error()),
                      retry: () => void fileQuery.refetch(),
                      retrying: fileQuery.isFetching(),
                    }
                  : undefined
              }
              loading={
                <NextListSkeleton
                  label={uiText("loadingEllipsis")}
                  compact
                  rows={3}
                />
              }
              empty={{
                title:
                  lang() === "zh"
                    ? "该作用域暂无已配置的 MCP 服务器"
                    : "No MCP servers configured in this scope",
              }}
            />
          }
        >
          <Each of={configuredServers()} key={(srv) => srv.name}>
            {(srv, idx) => {
              const live = () => liveMatch(srv().name);
              const enabled = () => !srv().disabled;
              const isStdio = () => srv().command !== undefined;
              const target = () =>
                isStdio()
                  ? [srv().command, ...(srv().args ?? [])].join(" ")
                  : (srv().url ?? "");
              return (
                <SetRow
                  testID={`next-mcp-row-${srv().name}`}
                  divider={idx() > 0}
                  title={srv().name}
                  titleBadge={
                    <View style={{ ...row, gap: space[4], flexWrap: "wrap" }}>
                      <SetPill label={isStdio() ? "stdio" : "http"} mono />
                      <If when={live()}>
                        {(item) => (
                          <>
                            <SetPill
                              label={serverStatus(item())}
                              tone={statusTone(item())}
                            />
                            <If when={item().auth === "signed_in"}>
                              <SetPill
                                label={uiText("mcpSignedIn")}
                                tone="blue"
                              />
                            </If>
                          </>
                        )}
                      </If>
                    </View>
                  }
                  description={target()}
                  descriptionMono
                  trailing={
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        flexWrap: "wrap",
                        justifyContent: "flex-end",
                      }}
                    >
                      <If
                        when={live() && operating(live()!) ? live() : undefined}
                      >
                        {(item) => (
                          <>
                            <If
                              when={
                                item().auth === "needs_login" &&
                                host.can("mcp.login")
                              }
                            >
                              <SetButton
                                testID={`next-mcp-cfg-login-btn-${srv().name}`}
                                label={uiText("signIn")}
                                tone="primary"
                                busy={isActionBusy(item(), "login")}
                                disabled={Boolean(busyKind())}
                                onPress={() => void startLogin(item())}
                              />
                            </If>
                            <If
                              when={
                                item().auth === "signed_in" &&
                                host.can("mcp.logout")
                              }
                            >
                              <SetButton
                                testID={`next-mcp-cfg-logout-btn-${srv().name}`}
                                label={uiText("signOut")}
                                tone="quiet"
                                disabled={Boolean(busyKind())}
                                onPress={() => logoutTarget.set(item())}
                              />
                            </If>
                            <If when={host.can("mcp.reconnect")}>
                              <SetButton
                                testID={`next-mcp-cfg-reconnect-btn-${srv().name}`}
                                label={uiText("mcpReload")}
                                tone="quiet"
                                busy={isActionBusy(item(), "reconnect")}
                                disabled={Boolean(busyKind())}
                                onPress={() => void reconnectServer(item())}
                              />
                            </If>
                          </>
                        )}
                      </If>
                      <SetToggle
                        testID={`next-mcp-toggle-${srv().name}`}
                        label={srv().name}
                        checked={enabled()}
                        disabled={busy()}
                        onChange={(next) => void toggleServer(srv(), next)}
                      />
                      <SetIconButton
                        testID={`next-mcp-edit-${srv().name}`}
                        icon="pencil"
                        label={uiText("edit")}
                        onPress={() => openModal(srv())}
                      />
                      <SetIconButton
                        testID={`next-mcp-delete-${srv().name}`}
                        icon="close"
                        label={uiText("delete")}
                        onPress={() => void deleteServer(srv().name)}
                      />
                    </View>
                  }
                />
              );
            }}
          </Each>
        </If>
      </SetSection>

      <If when={liveServers().length}>
        <SetSection
          searchRowId="mcp-oauth"
          title={
            lang() === "zh"
              ? `运行中的 MCP 连接 · ${liveServers().length}`
              : `Active MCP Connections · ${liveServers().length}`
          }
        >
          {/* Grouped by the agent each connection belongs to, the way the classic list is:
              each group is a collapsed summary until opened — a group needing a person
              (an error, or a sign-in waiting) opened itself and stays open. */}
          <Each of={liveGroups()} key={(group) => group.agentId}>
            {(group) => {
              const openNow = () => openGroups()[group().agentId] ?? false;
              const toggle = () =>
                openGroups.update((prev) => ({
                  ...prev,
                  [group().agentId]: !openNow(),
                }));
              return (
                <View
                  testID={`next-mcp-agent-group:${group().agentId}`}
                  style={{
                    gap: space[8],
                    paddingHorizontal: space[12],
                    paddingVertical: space[8],
                  }}
                >
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={group().agentName}
                    accessibilityState={{ expanded: openNow() }}
                    onPress={toggle}
                    focusVisibleStyle={focusRing(c())}
                    hoverStyle={{ backgroundColor: c().selected }}
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      alignItems: "center",
                      cursor: "pointer",
                    }}
                  >
                    <NextChromeText>
                      <View
                        style={{
                          ...row,
                          gap: space[8],
                          alignItems: "center",
                          minWidth: 0,
                        }}
                      >
                        <NextText
                          variant="caption"
                          weight={weight.strong}
                          tone="mutedInk"
                          lines={1}
                        >
                          {group().agentName}
                        </NextText>
                        <NextText variant="caption" tone="faint" mono tabular>
                          {group().servers.length}
                        </NextText>
                      </View>
                      <KubaiIcon
                        name="down"
                        sm
                        rotateDeg={openNow() ? 180 : 0}
                      />
                    </NextChromeText>
                  </View>
                  <If when={openNow()}>
                    <Each of={group().servers} key={(s) => mcpServerKey(s)}>
                      {(srv, idx) => {
                        const toolsLabel = () =>
                          srv().auth === "needs_login"
                            ? uiText("externalAgentUnauthenticated")
                            : toolsDescription(srv().toolCount);
                        const detailText = () =>
                          [
                            srv().source,
                            transportDescription(srv()),
                            toolsLabel(),
                            ...(srv().error ? [problemText(srv().error!)] : []),
                          ].join(" · ");
                        return (
                          <SetRow
                            divider={idx() > 0}
                            testID={`next-mcp-active-row-${srv().server}`}
                            title={srv().server}
                            onPress={() => detailKey.set(mcpServerKey(srv()))}
                            titleBadge={
                              <View
                                style={{
                                  ...row,
                                  gap: space[4],
                                  flexWrap: "wrap",
                                }}
                              >
                                <SetPill
                                  testID={`next-mcp-status-pill-${srv().server}`}
                                  label={serverStatus(srv())}
                                  tone={statusTone(srv())}
                                />
                                <If when={srv().auth === "signed_in"}>
                                  <SetPill
                                    testID={`next-mcp-signedin-pill-${srv().server}`}
                                    label={uiText("mcpSignedIn")}
                                    tone="blue"
                                  />
                                </If>
                                <If when={srv().overriddenBy}>
                                  {(ovr) => (
                                    <SetPill
                                      label={`${uiText("mcpOverriddenBy")}: ${ovr().source}`}
                                      tone="muted"
                                    />
                                  )}
                                </If>
                              </View>
                            }
                            description={detailText()}
                            descriptionMono
                            trailing={
                              <If when={operating(srv())}>
                                <View
                                  style={{
                                    ...row,
                                    gap: space[8],
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <If
                                    when={
                                      srv().auth === "needs_login" &&
                                      host.can("mcp.login")
                                    }
                                  >
                                    <SetButton
                                      testID={`next-mcp-login-btn-${srv().server}`}
                                      label={uiText("signIn")}
                                      tone="primary"
                                      busy={isActionBusy(srv(), "login")}
                                      disabled={Boolean(busyKind())}
                                      onPress={() => void startLogin(srv())}
                                    />
                                  </If>
                                  <If
                                    when={
                                      srv().auth === "signed_in" &&
                                      host.can("mcp.logout")
                                    }
                                  >
                                    <SetButton
                                      testID={`next-mcp-logout-btn-${srv().server}`}
                                      label={uiText("signOut")}
                                      tone="quiet"
                                      disabled={Boolean(busyKind())}
                                      onPress={() => logoutTarget.set(srv())}
                                    />
                                  </If>
                                  <If when={host.can("mcp.reconnect")}>
                                    <SetButton
                                      testID={`next-mcp-reconnect-btn-${srv().server}`}
                                      label={uiText("mcpReload")}
                                      tone="quiet"
                                      busy={isActionBusy(srv(), "reconnect")}
                                      disabled={Boolean(busyKind())}
                                      onPress={() =>
                                        void reconnectServer(srv())
                                      }
                                    />
                                  </If>
                                </View>
                              </If>
                            }
                          />
                        );
                      }}
                    </Each>
                  </If>
                </View>
              );
            }}
          </Each>
        </SetSection>
      </If>

      <If when={actionBanner()}>
        {(banner) => (
          <SetStatusBanner
            testID="next-mcp-action-banner"
            tone={banner().tone}
            text={banner().text}
          />
        )}
      </If>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-mcp-modal"
          title={
            editingName()
              ? uiText("mcpEditServer", { server: editingName()! })
              : uiText("mcpAddServer")
          }
          width={modalWidth}
          dismissible={!busy()}
          onClose={() => modalOpen.set(false)}
          footer={
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                flex: 1,
                gap: space[8],
              }}
            >
              <If when={editingName()} else={<View />}>
                <SetButton
                  testID="next-mcp-modal-delete"
                  label={uiText("delete")}
                  tone="danger"
                  disabled={busy()}
                  onPress={() => void deleteServer(editingName()!)}
                />
              </If>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => modalOpen.set(false)}
                />
                <SetButton
                  testID="next-mcp-modal-save"
                  label={uiText("save")}
                  tone="primary"
                  disabled={busy()}
                  onPress={() => void saveServer()}
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={lang() === "zh" ? "服务器名称" : "Server Name"}
                error={fieldError("name")}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-mcp-name-input"
                  label="Server Name"
                  value={draft().name}
                  placeholder="github-mcp"
                  mono
                  invalid={Boolean(fieldError("name"))}
                  onChange={(v) => change("name", v)}
                />
              </SetFormField>
              <SetFormField
                label={lang() === "zh" ? "保存位置（作用域）" : "Scope"}
                style={{ flex: 1 }}
              >
                <SetSelect
                  label="Scope"
                  value={modalScopeKey()}
                  disabled={Boolean(editingName())}
                  fullWidth
                  options={scopeOptions()}
                  onChange={modalScopeKey.set}
                />
              </SetFormField>
            </View>

            <SetFormField
              label={lang() === "zh" ? "传输方式" : "Transport"}
              trailing={
                <SegControl
                  testID="next-mcp-transport-seg"
                  value={draft().transport}
                  options={[
                    { value: "command", label: "stdio" },
                    { value: "url", label: "HTTP / SSE" },
                  ]}
                  onChange={(v) => change("transport", v)}
                />
              }
            >
              <If
                when={draft().transport === "command"}
                else={
                  <SetInput
                    testID="next-mcp-url-input"
                    label="URL"
                    value={draft().url}
                    placeholder="https://mcp.linear.app/sse"
                    mono
                    invalid={Boolean(fieldError("url"))}
                    onChange={(v) => change("url", v)}
                  />
                }
              >
                <View style={{ ...row, gap: space[8] }}>
                  <SetInput
                    testID="next-mcp-command-input"
                    label="Command"
                    value={draft().command}
                    placeholder="npx"
                    mono
                    invalid={Boolean(fieldError("command"))}
                    onChange={(v) => change("command", v)}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                </View>
              </If>
            </SetFormField>

            <If when={draft().transport === "command"}>
              <SetFormField
                label={uiText("acpArgs")}
                hint={uiText("acpArgsHint")}
              >
                <SetInput
                  testID="next-mcp-args-input"
                  label={uiText("acpArgs")}
                  value={draft().args}
                  placeholder={"-y\n@modelcontextprotocol/server-github"}
                  mono
                  multiline
                  onChange={(v) => change("args", v)}
                />
              </SetFormField>
            </If>

            <If when={fieldError("command") || fieldError("url")}>
              <SetStatusBanner
                tone="red"
                text={(fieldError("command") || fieldError("url"))!}
              />
            </If>

            <If when={draft().transport === "command"}>
              <SetFormField
                label={
                  lang() === "zh"
                    ? "环境变量（每行 KEY=VALUE）"
                    : "Environment Variables (KEY=VALUE per line)"
                }
                error={fieldError("env")}
              >
                <SetInput
                  testID="next-mcp-env-input"
                  label="Env"
                  value={draft().env}
                  placeholder="GITHUB_TOKEN=ghp_…"
                  mono
                  multiline
                  invalid={Boolean(fieldError("env"))}
                  onChange={(v) => change("env", v)}
                />
              </SetFormField>
            </If>

            <If
              when={
                draft().transport === "url" &&
                editingServer()?.headers &&
                Object.keys(editingServer()!.headers!).length > 0
              }
            >
              <SetFormField label={uiText("diagnosticsHeaders")}>
                <NextText variant="caption" tone="mutedInk" mono>
                  {Object.keys(editingServer()!.headers!).join(", ")}
                </NextText>
              </SetFormField>
            </If>

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>

      {/* OAuth Login / Callback Completion Modal */}
      <If when={oauthTarget() && oauthPending() ? oauthTarget() : undefined}>
        {(srv) => (
          <Modal
            testID="next-mcp-oauth-modal"
            title={`${srv().server} · ${uiText("signIn")}`}
            subtitle={uiText("mcpSignInHint")}
            width={oauthModalWidth}
            dismissible={!busyKind()}
            onClose={closeLogin}
            footer={
              <>
                <SetButton
                  label={uiText("cancel")}
                  disabled={Boolean(busyKind())}
                  onPress={closeLogin}
                />
                <SetButton
                  testID="next-mcp-complete-login-btn"
                  label={uiText("finishSignIn")}
                  tone="primary"
                  busy={isActionBusy(srv(), "complete")}
                  disabled={!oauthCallback().trim() || Boolean(busyKind())}
                  onPress={() => void finishLogin()}
                />
              </>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="mutedInk">
                {uiText("mcpReturnHint")}
              </NextText>

              <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                <SetButton
                  testID="next-mcp-open-auth-btn"
                  label={uiText("openSignInPage")}
                  icon="external"
                  onPress={() =>
                    void openExternalLink(
                      oauthPending()!.authorizationUrl,
                    ).catch(() => {})
                  }
                />
                <SetButton
                  label={linkCopied() ? uiText("copied") : uiText("copyLink")}
                  icon={linkCopied() ? "check" : "copy"}
                  tone="quiet"
                  onPress={() =>
                    void copyAuthLink(oauthPending()!.authorizationUrl)
                  }
                />
              </View>

              <SetFormField label={uiText("callbackUrl")}>
                <SetInput
                  testID="next-mcp-callback-input"
                  label={uiText("callbackUrl")}
                  value={oauthCallback()}
                  placeholder={uiText("pasteTheRedirectedUrl")}
                  mono
                  onChange={oauthCallback.set}
                  onSubmit={() => void finishLogin()}
                />
              </SetFormField>

              <If
                when={
                  actionBanner()?.tone === "red"
                    ? actionBanner()!.text
                    : undefined
                }
              >
                {(err) => <SetStatusBanner tone="red" text={err()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      {/* Sign Out Confirmation Modal */}
      <If when={logoutTarget()}>
        {(srv) => (
          <Modal
            testID="next-mcp-logout-modal"
            title={uiText("mcpConfirmSignOut", { server: srv().server })}
            width={confirmModalWidth}
            dismissible={!busyKind()}
            onClose={() => logoutTarget.set(undefined)}
            footer={
              <>
                <SetButton
                  label={uiText("cancel")}
                  disabled={Boolean(busyKind())}
                  onPress={() => logoutTarget.set(undefined)}
                />
                <SetButton
                  testID="next-mcp-logout-confirm-btn"
                  label={uiText("signOut")}
                  tone="danger"
                  busy={isActionBusy(srv(), "logout")}
                  onPress={() => void confirmSignOut()}
                />
              </>
            }
          >
            <View style={{ gap: space[12] }}>
              <NextText variant="small" tone="mutedInk">
                {uiText("mcpSignOutHint")}
              </NextText>
              <If
                when={
                  actionBanner()?.tone === "red"
                    ? actionBanner()!.text
                    : undefined
                }
              >
                {(err) => <SetStatusBanner tone="red" text={err()} />}
              </If>
            </View>
          </Modal>
        )}
      </If>

      {/* Active Server Detail Modal */}
      <If
        when={
          detailKey()
            ? liveServers().find((s) => mcpServerKey(s) === detailKey())
            : undefined
        }
      >
        {(srv) => (
          <Modal
            testID="next-mcp-detail-modal"
            title={srv().server}
            subtitle={srv().agentName}
            width={modalWidth}
            onClose={() => detailKey.set(undefined)}
            footer={
              <>
                <If when={operating(srv())}>
                  <If
                    when={srv().auth === "needs_login" && host.can("mcp.login")}
                  >
                    <SetButton
                      label={uiText("signIn")}
                      tone="primary"
                      busy={isActionBusy(srv(), "login")}
                      onPress={() => void startLogin(srv())}
                    />
                  </If>
                  <If
                    when={srv().auth === "signed_in" && host.can("mcp.logout")}
                  >
                    <SetButton
                      label={uiText("signOut")}
                      onPress={() => logoutTarget.set(srv())}
                    />
                  </If>
                  <If when={host.can("mcp.reconnect")}>
                    <SetButton
                      label={uiText("mcpReload")}
                      busy={isActionBusy(srv(), "reconnect")}
                      onPress={() => void reconnectServer(srv())}
                    />
                  </If>
                </If>
                <SetButton
                  label={uiText("close")}
                  onPress={() => detailKey.set(undefined)}
                />
              </>
            }
          >
            <SetSection title={uiText("mcpTransport")}>
              <SetRow
                title={uiText("mcpTransport")}
                trailing={
                  <SetPill
                    label={serverStatus(srv())}
                    tone={statusTone(srv())}
                  />
                }
                description={transportDescription(srv())}
              />
              <SetRow
                divider
                title={uiText("mcpDefinedIn")}
                description={srv().source}
                descriptionMono
              />
              <SetRow
                divider
                title={uiText("mcpTools")}
                description={
                  srv().auth === "needs_login"
                    ? uiText("externalAgentUnauthenticated")
                    : toolsDescription(srv().toolCount)
                }
              />
              <If when={srv().overriddenBy || srv().overrides}>
                <SetRow
                  divider
                  title={uiText(
                    srv().overriddenBy ? "mcpOverriddenBy" : "mcpOverrides",
                  )}
                  description={
                    srv().overriddenBy?.source ?? srv().overrides ?? ""
                  }
                  descriptionMono
                />
              </If>
              <If when={srv().error}>
                {(err) => (
                  <SetRow
                    divider
                    title={uiText("failed")}
                    description={problemText(err())}
                    descriptionMono
                  />
                )}
              </If>
            </SetSection>
          </Modal>
        )}
      </If>
    </View>
  );
}
