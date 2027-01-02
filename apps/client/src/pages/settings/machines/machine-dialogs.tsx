import type { MachineView } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { machinesApi } from "../../../api/domains/machines";
import { queryErrorText } from "../../../api/eta-query";
import { useRead } from "../../../api/use-read";
import { useSubmit } from "../../../api/use-submit";
import {
  Button,
  colors,
  dialogWidth,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { FieldDialog } from "../../../components/field-dialog";
import { icon, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import {
  canReachDaemonService,
  canStopDaemonService,
  daemonServiceRemovalNotice,
  daemonServiceRemovalTitle,
  daemonServiceRemovalToastTone,
} from "../../../shared/remove-daemon-service";
import { validateMaxActiveRuns } from "../../../shared/settings-builders";
import { showToast } from "../../../shared/toast-store";
import { CheckControl } from "../../../ui";

/** Maximum height of the scrollable preview summary inside the remove-machine confirmation modal. */
const previewMaxHeight = 240;

export function RenameMachine(props: {
  item: MachineView;
  phone: boolean;
  onClose: () => void;
}) {
  const name = signal(props.item.name);
  const submit = useSubmit(machinesApi.mutations.rename, {
    errorPolicy: "banner",
  });
  const valid = () => !!name().trim() && name().trim() !== props.item.name;
  function save() {
    if (!valid()) return;
    void submit.run(
      { machineId: props.item.id, name: name().trim() },
      { onSuccess: () => props.onClose() },
    );
  }
  return (
    <FieldDialog
      title={uiText("machineRenameTitle", { name: props.item.name })}
      label={uiText("machineName")}
      value={name()}
      phone={props.phone}
      busy={submit.pending()}
      valid={valid()}
      onChange={name.set}
      onSave={save}
      onClose={props.onClose}
    />
  );
}

export function MachineRunsLimit(props: {
  item: MachineView;
  phone: boolean;
  onClose: () => void;
}) {
  const limit = signal(String(props.item.maxActiveRuns));
  const submit = useSubmit(machinesApi.mutations.setMaxActiveRuns, {
    errorPolicy: "banner",
  });
  const parsedLimit = () => validateMaxActiveRuns(limit());
  const valid = () => {
    const value = parsedLimit();
    return value !== undefined && value !== props.item.maxActiveRuns;
  };
  function save() {
    const value = parsedLimit();
    if (value === undefined || value === props.item.maxActiveRuns) return;
    void submit.run(
      { machineId: props.item.id, maxActiveRuns: value },
      { onSuccess: () => props.onClose() },
    );
  }
  return (
    <FieldDialog
      title={uiText("machineRunsTitle", { name: props.item.name })}
      label={uiText("maximumTaskRuns")}
      value={limit()}
      phone={props.phone}
      busy={submit.pending()}
      valid={valid()}
      description={
        <If when={props.phone}>
          <Label variant="small" tone="muted">
            {uiText("machineRunsField")}
          </Label>
        </If>
      }
      onChange={limit.set}
      onSave={save}
      onClose={props.onClose}
    />
  );
}

/** Permanently removing a machine previews every affected agent, project, chat, and active run first. */
export function RemoveMachine(props: {
  item: MachineView;
  phone: boolean;
  onClose: () => void;
  onRemoved?: () => void;
}) {
  const c = colors();
  const submit = useSubmit(machinesApi.mutations.remove, {
    errorPolicy: "banner",
  });
  const busy = () => submit.pending();
  const preview = useRead(machinesApi.queries.removePreview, {
    errorPolicy: "inline",
    vars: () => ({ machineId: props.item.id }),
  });
  const loading = preview.loading;
  const error = () => queryErrorText(preview.error());
  const stopService = signal(false);
  const canStop = () => canStopDaemonService(props.item);
  const online = () => canReachDaemonService(props.item);

  const hasDependents = () => {
    const p = preview.data();
    if (!p) return false;
    return (
      p.agents.length > 0 ||
      p.projects.length > 0 ||
      p.conversations.length > 0 ||
      p.activeRuns > 0 ||
      p.activeReplies > 0
    );
  };

  function finish() {
    props.onClose();
    props.onRemoved?.();
  }

  function remove() {
    if (loading() || error()) return;
    void submit.run(
      {
        machineId: props.item.id,
        ...(stopService() && online() ? { disableDaemonService: true } : {}),
      },
      {
        onSuccess: (removed) => {
          // The row leaves the list with the machine, taking this dialog with it: the outcome of
          // stopping the remote service goes in a toast so it is still read.
          const outcome = removed.daemonService;
          if (outcome !== undefined) {
            showToast({
              title: daemonServiceRemovalTitle(outcome),
              body: daemonServiceRemovalNotice(outcome),
              tone: daemonServiceRemovalToastTone(outcome),
            });
          }
          finish();
        },
      },
    );
  }

  return (
    <Modal
      title={uiText("removeMachine2")}
      phone={props.phone}
      sheet={props.phone}
      width={props.phone ? undefined : dialogWidth.md}
      modalFocus
      overPhoneNavigation
      onClose={() => {
        if (!busy()) props.onClose();
      }}
    >
      <View style={{ padding: space[16], gap: space[12] }}>
        <Label>
          {uiText("removeMachineWarning", { name: props.item.name })}
        </Label>
        <If when={canStop()}>
          <View style={{ gap: space[4] }}>
            <CheckControl
              label={uiText("removeMachineStopService")}
              checked={stopService()}
              disabled={!online() || busy()}
              onChange={stopService.set}
              size={icon.md}
              markSize={icon.sm}
              style={{
                ...row,
                alignItems: "flex-start",
                gap: space[8],
                cursor: online() && !busy() ? "pointer" : "default",
              }}
            >
              <Label variant="small">
                {uiText("removeMachineStopService")}
              </Label>
            </CheckControl>
            <Label variant="small" tone="muted">
              {online()
                ? uiText("removeMachineStopServiceHint")
                : uiText("removeMachineStopServiceOffline")}
            </Label>
          </View>
        </If>
        <If when={loading()}>
          <Label variant="small" tone="muted">
            {uiText("removeMachineLoading")}
          </Label>
        </If>
        <If when={error()}>
          {(message) => (
            <Label variant="small" tone="red">
              {message()}
            </Label>
          )}
        </If>
        <If when={!loading() && !error()}>
          <If when={preview.data()}>
            {(data) => (
              <If
                when={hasDependents()}
                else={
                  <Label variant="small" tone="muted">
                    {uiText("removeMachineNoDependents")}
                  </Label>
                }
              >
                <SmoothScroll style={{ maxHeight: previewMaxHeight }}>
                  <View
                    style={{
                      padding: space[12],
                      gap: space[8],
                      backgroundColor: c().selected,
                    }}
                  >
                    <If when={data().agents.length > 0}>
                      <View style={{ gap: space[4] }}>
                        <Label
                          variant="caption"
                          weight={weight.strong}
                          tone="mutedInk"
                        >
                          {uiText("removeMachineAgents", {
                            count: data().agents.length,
                          })}
                        </Label>
                        <Each of={data().agents} key={(agent) => agent.id}>
                          {(agent) => (
                            <Label variant="small">
                              {agent().runtime === "eta"
                                ? uiText("removeMachineAgentPinnedEta", {
                                    name: agent().name,
                                  })
                                : uiText("removeMachineAgentExternal", {
                                    name: agent().name,
                                    runtime: agent().runtime,
                                  })}
                            </Label>
                          )}
                        </Each>
                      </View>
                    </If>
                    <If when={data().projects.length > 0}>
                      <View style={{ gap: space[4] }}>
                        <Label
                          variant="caption"
                          weight={weight.strong}
                          tone="mutedInk"
                        >
                          {uiText("removeMachineProjects", {
                            count: data().projects.length,
                          })}
                        </Label>
                        <Each
                          of={data().projects}
                          key={(project) => project.id}
                        >
                          {(project) => (
                            <Label variant="small">
                              {`${project().name} (${project().path})`}
                            </Label>
                          )}
                        </Each>
                      </View>
                    </If>
                    <If when={data().conversations.length > 0}>
                      <View style={{ gap: space[4] }}>
                        <Label
                          variant="caption"
                          weight={weight.strong}
                          tone="mutedInk"
                        >
                          {uiText("removeMachineConversations", {
                            count: data().conversations.length,
                          })}
                        </Label>
                        <Each
                          of={data().conversations}
                          key={(conversation) => conversation.id}
                        >
                          {(conversation) => (
                            <Label variant="small">
                              {conversation().archived
                                ? uiText("removeMachineArchivedTag", {
                                    name: conversation().name,
                                  })
                                : conversation().name}
                            </Label>
                          )}
                        </Each>
                      </View>
                    </If>
                    <If
                      when={data().activeRuns > 0 || data().activeReplies > 0}
                    >
                      <Label variant="small" tone="warning">
                        {uiText("removeMachineActiveWork", {
                          runs: data().activeRuns,
                          replies: data().activeReplies,
                        })}
                      </Label>
                    </If>
                  </View>
                </SmoothScroll>
              </If>
            )}
          </If>
        </If>
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <Button
            label={uiText("cancel")}
            disabled={busy()}
            onPress={props.onClose}
          />
          <Button
            testID="remove-machine-confirm"
            label={busy() ? uiText("removing") : uiText("removeMachine")}
            tone="danger"
            busy={busy()}
            disabled={busy() || loading() || !!error()}
            onPress={remove}
          />
        </View>
      </View>
    </Modal>
  );
}
