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
import { space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { validateMaxActiveRuns } from "../../../shared/settings-builders";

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

  function remove() {
    if (loading() || error()) return;
    void submit.run(
      { machineId: props.item.id },
      {
        onSuccess: () => {
          props.onClose();
          props.onRemoved?.();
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
