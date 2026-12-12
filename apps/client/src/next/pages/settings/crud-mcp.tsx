import type {
  MachineView,
  McpDraft,
  McpDraftProblems,
  McpFileScope,
  McpFileServer,
} from "@eta/client-contracts";
import {
  checkMcpDraft,
  emptyMcpDraft,
  mcpDraftOf,
  mcpNameTaken,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { mcpApi } from "../../../api/domains/mcp";
import { useTransport } from "../../../api/transport";
import { formatLocale, uiText } from "../../../i18n";
import { useMutation } from "../../../query/use-mutation";
import { useQuery } from "../../../query/use-query";
import { useSubscription } from "../../../query/use-subscription";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { primaryWritableProjects } from "../../../shared/settings-builders";
import { row } from "../../../shared/theme";
import { space } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton, SegControl } from "../../ui";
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
const commandInputWidth = 140;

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

  const modalOpen = signal(false);
  const editingName = signal<string | undefined>(undefined);
  const modalScopeKey = signal("global");
  const draft = signal<McpDraft>(emptyMcpDraft);
  const problems = signal<McpDraftProblems>({});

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
  // Disabled `skipToken` queries keep `isPending() === true` in query-core v5.
  const reading = () => host.can("mcp.servers") && fileQuery.isPending();
  const busy = () => saveMutation.isPending() || deleteMutation.isPending();

  function openModal(server?: McpFileServer) {
    problems.set({});
    error.set("");
    modalScopeKey.set(selectedScopeKey());
    if (server) {
      editingName.set(server.name);
      draft.set(mcpDraftOf(server));
    } else {
      editingName.set(undefined);
      draft.set(emptyMcpDraft);
    }
    modalOpen.set(true);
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
        title={`${scopeLabel(selectedScopeKey())} · ${configuredServers().length}`}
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
              status={reading() ? "loading" : mcpSub.shown()}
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
                    <View style={{ ...row, gap: space[4] }}>
                      <SetPill label={isStdio() ? "stdio" : "http"} mono />
                      <If when={live()?.auth === "needs_login"}>
                        <SetPill
                          label={lang() === "zh" ? "需登录" : "Needs login"}
                          tone="warning"
                        />
                      </If>
                    </View>
                  }
                  description={target()}
                  descriptionMono
                  trailing={
                    <View style={{ ...row, gap: space[8] }}>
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
          title={
            lang() === "zh"
              ? `运行中的 MCP 连接 · ${liveServers().length}`
              : `Active MCP Connections · ${liveServers().length}`
          }
        >
          <Each of={liveServers()} key={(s) => `${s.agentId}:${s.server}`}>
            {(srv, idx) => (
              <SetRow
                divider={idx() > 0}
                title={srv().server}
                titleBadge={
                  <SetPill
                    label={
                      srv().auth === "needs_login"
                        ? lang() === "zh"
                          ? "需登录"
                          : "Needs login"
                        : lang() === "zh"
                          ? "已连接"
                          : "Connected"
                    }
                    tone={srv().auth === "needs_login" ? "warning" : "green"}
                  />
                }
                description={`${srv().source} · ${srv().transport} · ${srv().toolCount} ${lang() === "zh" ? "个工具" : "tools"}`}
                descriptionMono
              />
            )}
          </Each>
        </SetSection>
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
                    style={{ width: commandInputWidth }}
                  />
                  <SetInput
                    testID="next-mcp-args-input"
                    label="Args"
                    value={draft().args}
                    placeholder="-y @modelcontextprotocol/server-github"
                    mono
                    onChange={(v) => change("args", v)}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                </View>
              </If>
            </SetFormField>

            <If when={fieldError("command") || fieldError("url")}>
              <SetStatusBanner
                tone="red"
                text={(fieldError("command") || fieldError("url"))!}
              />
            </If>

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

            <If when={error()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}
