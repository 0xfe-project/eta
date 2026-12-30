import type {
  AcpAgentView,
  AcpDraft,
  AcpDraftProblems,
  AcpMachineList,
  MachineView,
} from "@eta/client-contracts";
import {
  acpDraftOf,
  acpSlug,
  checkAcpDraft,
  emptyAcpDraft,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { acpApi } from "../../../api/domains/acp";
import { useRead } from "../../../api/use-read";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, localizedText, uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import {
  acpMachines,
  acpWritable,
  groupAcpByMachine,
  ompAcpPreset,
} from "../../../shared/settings-builders";
import { colors, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import { Modal, NextEmptyState, NextListSkeleton, NextText } from "../../ui";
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
} from "./settings-primitives";

const modalWidth = 520;
const confirmModalWidth = 440;

const acpProblemMessages: Record<string, Parameters<typeof uiText>[0]> = {
  "errors.labelRequired": "acpErrorLabelRequired",
  "errors.idRequired": "acpErrorIdRequired",
  "errors.idFormat": "acpErrorIdFormat",
  "errors.idTaken": "acpErrorIdTaken",
  "errors.commandRequired": "acpErrorCommandRequired",
  "errors.env.noEquals": "acpErrorEnvNoEquals",
  "errors.env.emptyKey": "acpErrorEnvEmptyKey",
  "errors.env.duplicate": "acpErrorEnvDuplicate",
};

const agentStatusText = (status: AcpAgentView["status"]) =>
  status === "available"
    ? localizedText("Available", "可用")
    : status === "unauthenticated"
      ? localizedText("Sign in", "未登录")
      : status === "missing"
        ? uiText("externalAgentMissing")
        : localizedText("Error", "错误");

export function ExternalAgentsSection() {
  const host = useHost();
  const text = useText();
  const c = colors();
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");

  const acpLoad = useLoadState({ targets: () => ["acp"] });
  const machines = () => host.list<MachineView>("machines");
  const lists = () =>
    host.section<Record<string, AcpMachineList>>("acp", "machines") ?? {};
  const groups = () => groupAcpByMachine(machines(), lists());
  const defaultTarget = () =>
    acpMachines(machines()).find((m) => acpWritable(m, lists())) ??
    acpMachines(machines())[0];

  const modalOpen = signal(false);
  const editing = signal<{ machineId: string; id: string } | undefined>(
    undefined,
  );
  /** The live view the edit modal opened on; the delete confirmation previews from it. */
  const editingAgentView = signal<AcpAgentView | undefined>(undefined);
  const machineId = signal("");
  const draft = signal<AcpDraft>(emptyAcpDraft);
  let idTouched = false;
  const problems = signal<AcpDraftProblems>({});
  const lock = createSubmitLock();
  const busy = () => lock.pending();
  const saving = useSubmit(acpApi.mutations.save, {
    errorPolicy: "inline",
    lock,
  });
  const removal = useSubmit(acpApi.mutations.remove, {
    errorPolicy: "inline",
    lock,
  });
  const probe = useSubmit(acpApi.mutations.test, { errorPolicy: "inline" });
  const testing = () => probe.pending();
  /** The delete confirmation: a cascade preview is asked the moment it opens. */
  const removeTarget = signal<
    { machineId: string; agent: AcpAgentView; previews: boolean } | undefined
  >(undefined);
  const preview = useRead(acpApi.queries.deletePreview, {
    errorPolicy: "inline",
    vars: () => {
      const target = removeTarget();
      return target?.previews
        ? { machineId: target.machineId, id: target.agent.id }
        : undefined;
    },
  });
  const previewLoading = preview.loading;
  const previewError = () => {
    const failure = preview.error();
    return failure ? problemText(failure) : "";
  };
  const dependents = () => preview.data()?.agents ?? [];
  const removeError = signal("");
  const banner = signal<
    | { tone: "green" | "warning" | "red"; text: string; detail?: string }
    | undefined
  >(undefined);
  const listError = signal("");

  function openModal(mId?: string, ag?: AcpAgentView) {
    problems.set({});
    banner.set(undefined);
    if (ag && mId) {
      editing.set({ machineId: mId, id: ag.id });
      editingAgentView.set(ag);
      machineId.set(mId);
      draft.set(acpDraftOf(ag));
      idTouched = true;
    } else {
      editing.set(undefined);
      editingAgentView.set(undefined);
      machineId.set(mId ?? defaultTarget()?.id ?? "");
      draft.set(emptyAcpDraft);
      idTouched = false;
    }
    modalOpen.set(true);
  }

  function useOmpPreset() {
    idTouched = true;
    draft.update((current) => ({ ...current, ...ompAcpPreset }));
    problems.update(({ env }) => ({ env }));
    banner.set(undefined);
  }

  function change(key: keyof AcpDraft, value: string) {
    draft.update((cur) => {
      const next = { ...cur, [key]: value };
      if (key === "label" && !idTouched) next.id = acpSlug(value);
      return next;
    });
    if (key === "id") idTouched = true;
    problems.update((cur) => {
      const rest = { ...cur };
      delete rest[key as keyof AcpDraftProblems];
      if (key === "label" && !idTouched) delete rest.id;
      return rest;
    });
    banner.set(undefined);
  }

  const takenIds = () =>
    (lists()[machineId()]?.agents ?? [])
      .map((a) => a.id)
      .filter((id) => id !== editing()?.id);

  function fieldError(field: keyof AcpDraftProblems): string | undefined {
    const p = problems()[field];
    if (!p) return undefined;
    const key = acpProblemMessages[p.key];
    return key ? uiText(key, { line: p.line ?? "" }) : p.key;
  }

  function testConnection() {
    if (testing() || busy()) return;
    const checked = checkAcpDraft(draft(), takenIds());
    if (!checked.ok) {
      problems.set(checked.problems);
      return;
    }
    problems.set({});
    banner.set(undefined);
    void probe.run(
      { machineId: machineId(), agent: checked.config },
      {
        onSuccess: (res) => {
          if (res.ok) {
            banner.set({
              tone: "green",
              text:
                lang() === "zh"
                  ? `连接成功 · ${res.agentName || checked.config.label} ${res.version || ""}`.trim()
                  : `Connected · ${res.agentName || checked.config.label} ${res.version || ""}`.trim(),
              detail: res.detail,
            });
          } else {
            banner.set({
              tone: res.status === "error" ? "red" : "warning",
              text: `${checked.config.label}: ${agentStatusText(res.status)}`,
              detail: res.detail,
            });
          }
        },
        onError: (cause) =>
          banner.set({ tone: "red", text: problemText(cause) }),
      },
    );
  }

  function saveAgent() {
    if (busy()) return;
    const checked = checkAcpDraft(draft(), takenIds());
    if (!checked.ok) {
      problems.set(checked.problems);
      return;
    }
    problems.set({});
    banner.set(undefined);
    void saving.run(
      {
        machineId: machineId(),
        agent: checked.config,
        ...(editing() ? { previousId: editing()!.id } : {}),
      },
      {
        onSuccess: () => modalOpen.set(false),
        onError: (cause) =>
          banner.set({ tone: "red", text: problemText(cause) }),
      },
    );
  }

  const hasDependents = () => dependents().length > 0;
  const machineNameOf = (id: string) =>
    machines().find((m) => m.id === id)?.name ?? id;

  /** The confirmation opens with its cascade preview: what would be deleted with the entry. */
  function openRemoveConfirm(machineId: string, agent: AcpAgentView) {
    removeError.set("");
    removeTarget.set({
      machineId,
      agent,
      previews: host.can("acp.deletePreview"),
    });
  }

  function closeRemoveConfirm() {
    if (busy()) return;
    removeTarget.set(undefined);
  }

  function deleteAgent(mId: string, id: string) {
    if (busy() || previewLoading() || previewError()) return;
    removeError.set("");
    listError.set("");
    void removal.run(
      {
        machineId: mId,
        id,
        ...(hasDependents() ? { deleteAgents: true } : {}),
      },
      {
        onSuccess: () => {
          if (editing()?.id === id && editing()?.machineId === mId) {
            modalOpen.set(false);
          }
          removeTarget.set(undefined);
        },
        onError: (cause) => {
          const msg = problemText(cause);
          if (removeTarget()) removeError.set(msg);
          else if (modalOpen()) banner.set({ tone: "red", text: msg });
          else listError.set(msg);
        },
      },
    );
  }

  const orderedMachines = () => acpMachines(machines());

  return (
    <View testID="next-settings-external" style={{ gap: space[20] }}>
      <SetSectionIntro
        description={
          lang() === "zh"
            ? "通过 ACP 协议接入外部 CLI 智能体，按所在机器分组管理"
            : uiText("externalAgentsHint")
        }
        action={
          <SetButton
            testID="next-acp-add-btn"
            label={uiText("acpAddAgent")}
            tone="primary"
            icon="plus"
            disabled={!host.can("acp.save") || orderedMachines().length === 0}
            onPress={() => openModal()}
          />
        }
      />

      <If
        when={groups().length}
        else={
          <SetSection
            searchRowId="external-agents"
            title={text("externalAgents")}
          >
            <NextEmptyState
              testID="next-settings-acp-empty"
              size="card"
              load={acpLoad}
              loading={
                <NextListSkeleton
                  label={uiText("loadingAgents")}
                  compact
                  rows={3}
                />
              }
              empty={{ title: uiText("settingsNoExternalAgents") }}
            />
          </SetSection>
        }
      >
        <Each of={groups()} key={(g) => g.machineId}>
          {(grp, idx) => (
            <SetSection
              searchRowId={idx() === 0 ? "external-agents" : undefined}
              title={grp().machineName}
              trailing={
                <NextText variant="caption" tone="faint" mono>
                  {`${grp().primary ? (lang() === "zh" ? "主节点 · " : "Primary · ") : ""}${grp().agents.length}`}
                </NextText>
              }
            >
              <If
                when={grp().agents.length}
                else={
                  <SetRow
                    description={
                      grp().error ||
                      (grp().online
                        ? uiText("settingsNoExternalAgents")
                        : lang() === "zh"
                          ? "机器离线"
                          : "Machine offline")
                    }
                  />
                }
              >
                <Each of={grp().agents} key={(ag) => ag.id}>
                  {(ag, idx) => (
                    <SetRow
                      testID={`next-acp-row-${ag().id}`}
                      divider={idx() > 0}
                      title={ag().label}
                      titleBadge={
                        <SetPill
                          label={agentStatusText(ag().status)}
                          tone={
                            ag().status === "available"
                              ? "green"
                              : ag().status === "unauthenticated"
                                ? "warning"
                                : "red"
                          }
                        />
                      }
                      description={[ag().command, ...(ag().args ?? [])].join(
                        " ",
                      )}
                      descriptionMono
                      trailing={
                        <View style={{ ...row, gap: space[4] }}>
                          <SetIconButton
                            testID={`next-acp-edit-${ag().id}`}
                            icon="pencil"
                            label={uiText("edit")}
                            onPress={() => openModal(grp().machineId, ag())}
                          />
                          <SetIconButton
                            testID={`next-acp-delete-${ag().id}`}
                            icon="close"
                            label={uiText("delete")}
                            onPress={() =>
                              openRemoveConfirm(grp().machineId, ag())
                            }
                          />
                        </View>
                      }
                    />
                  )}
                </Each>
              </If>
            </SetSection>
          )}
        </Each>
      </If>

      <If when={listError()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>

      <If when={modalOpen()}>
        <Modal
          testID="next-acp-modal"
          title={
            editing()
              ? lang() === "zh"
                ? "编辑外部智能体"
                : "Edit External Agent"
              : uiText("acpAddTitle")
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
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  testID="next-acp-modal-test"
                  label={lang() === "zh" ? "测试连接" : uiText("test")}
                  disabled={testing() || busy()}
                  onPress={testConnection}
                />
                <If when={editing()}>
                  <SetButton
                    testID="next-acp-modal-delete"
                    label={uiText("delete")}
                    tone="danger"
                    disabled={busy()}
                    onPress={() => {
                      const target = editingAgentView();
                      if (target) openRemoveConfirm(machineId(), target);
                    }}
                  />
                </If>
              </View>
              <View style={{ ...row, gap: space[8] }}>
                <SetButton
                  label={uiText("cancel")}
                  disabled={busy()}
                  onPress={() => modalOpen.set(false)}
                />
                <SetButton
                  testID="next-acp-modal-save"
                  label={uiText("save")}
                  tone="primary"
                  disabled={busy()}
                  onPress={saveAgent}
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: space[12] }}>
            <SetFormField label={uiText("externalAgentMachine")}>
              <SetSelect
                label={uiText("externalAgentMachine")}
                value={machineId()}
                disabled={Boolean(editing())}
                fullWidth
                options={orderedMachines().map((m) => ({
                  value: m.id,
                  label: `${m.name}${m.kind === "primary" ? (lang() === "zh" ? "（主节点）" : " (Primary)") : ""}`,
                }))}
                onChange={machineId.set}
              />
            </SetFormField>

            <If when={!editing()}>
              <View style={{ alignItems: "flex-start" }}>
                <SetButton
                  label={uiText("acpUseOmpPreset")}
                  disabled={testing() || busy()}
                  onPress={useOmpPreset}
                />
              </View>
            </If>

            <View style={{ ...row, gap: space[12], alignItems: "flex-start" }}>
              <SetFormField
                label={uiText("acpName")}
                error={fieldError("label")}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-acp-label-input"
                  label={uiText("acpName")}
                  value={draft().label}
                  placeholder="Claude Code (ACP)"
                  invalid={Boolean(fieldError("label"))}
                  onChange={(v) => change("label", v)}
                />
              </SetFormField>
              <SetFormField
                label={uiText("acpId")}
                error={fieldError("id")}
                style={{ flex: 1 }}
              >
                <SetInput
                  testID="next-acp-id-input"
                  label={uiText("acpId")}
                  value={draft().id}
                  placeholder="claude-code"
                  mono
                  invalid={Boolean(fieldError("id"))}
                  onChange={(v) => change("id", v)}
                />
              </SetFormField>
            </View>

            <SetFormField
              label={uiText("externalAgentCommand")}
              error={fieldError("command")}
              hint={
                draft().id.trim() === ompAcpPreset.id
                  ? uiText("acpOmpCommandHint")
                  : undefined
              }
            >
              <SetInput
                testID="next-acp-command-input"
                label={uiText("externalAgentCommand")}
                value={draft().command}
                placeholder="claude"
                mono
                invalid={Boolean(fieldError("command"))}
                onChange={(v) => change("command", v)}
              />
            </SetFormField>

            <SetFormField
              label={uiText("acpArgs")}
              hint={uiText("acpArgsHint")}
            >
              <SetInput
                testID="next-acp-args-input"
                label={uiText("acpArgs")}
                value={draft().args}
                placeholder={"-y\n@example/agent\n--acp"}
                mono
                multiline
                onChange={(v) => change("args", v)}
              />
            </SetFormField>

            <SetFormField
              label={
                lang() === "zh"
                  ? "环境变量（每行 KEY=VALUE）"
                  : uiText("acpEnv")
              }
              error={fieldError("env")}
            >
              <SetInput
                testID="next-acp-env-input"
                label={uiText("acpEnv")}
                value={draft().env}
                placeholder="ANTHROPIC_BASE_URL=https://…"
                mono
                multiline
                invalid={Boolean(fieldError("env"))}
                onChange={(v) => change("env", v)}
              />
            </SetFormField>

            <If when={banner()}>
              {(b) => (
                <SetStatusBanner
                  tone={b().tone}
                  text={b().text}
                  detail={b().detail}
                />
              )}
            </If>
          </View>
        </Modal>
      </If>

      <If when={removeTarget()}>
        {(target) => {
          const machineName = () => machineNameOf(target().machineId);
          return (
            <Modal
              testID="next-acp-remove-confirm-modal"
              title={uiText("removeExternalAgent")}
              width={confirmModalWidth}
              dismissible={!busy()}
              onClose={closeRemoveConfirm}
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
                    onPress={closeRemoveConfirm}
                  />
                  <SetButton
                    testID="next-acp-remove-confirm-btn"
                    label={
                      busy()
                        ? uiText("removing")
                        : hasDependents()
                          ? uiText("acpRemoveAndDeleteAgents")
                          : uiText("remove2")
                    }
                    tone="danger"
                    busy={busy()}
                    disabled={
                      busy() || previewLoading() || Boolean(previewError())
                    }
                    onPress={() =>
                      deleteAgent(target().machineId, target().agent.id)
                    }
                  />
                </View>
              }
            >
              <View style={{ gap: space[12] }}>
                <NextText variant="small">
                  {uiText("removeFromWithCount", {
                    label: target().agent.label,
                    machineName: machineName(),
                  })}
                </NextText>
                <If when={previewLoading()}>
                  <NextText variant="small" tone="muted">
                    {uiText("acpRemovePreviewLoading")}
                  </NextText>
                </If>
                <If when={previewError()}>
                  {(message) => <SetStatusBanner tone="red" text={message()} />}
                </If>
                <If
                  when={!previewLoading() && !previewError() && hasDependents()}
                >
                  <View
                    testID="next-acp-remove-cascade"
                    style={{
                      gap: space[8],
                      padding: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().selected,
                    }}
                  >
                    <NextText
                      variant="small"
                      tone="warningInk"
                      weight={weight.strong}
                    >
                      {uiText("acpRemoveCascadeWarning", {
                        count: dependents().length,
                      })}
                    </NextText>
                    <Each of={dependents()} key={(d) => d.id}>
                      {(dependent) => (
                        <NextText variant="small">
                          {`${
                            dependent().groupCount > 0
                              ? uiText("acpRemoveAgentInGroups", {
                                  name: dependent().name,
                                  count: dependent().groupCount,
                                })
                              : dependent().name
                          }${dependent().busy ? uiText("acpRemoveAgentBusySuffix") : ""}`}
                        </NextText>
                      )}
                    </Each>
                  </View>
                </If>
                <If when={removeError()}>
                  {(message) => <SetStatusBanner tone="red" text={message()} />}
                </If>
              </View>
            </Modal>
          );
        }}
      </If>
    </View>
  );
}
