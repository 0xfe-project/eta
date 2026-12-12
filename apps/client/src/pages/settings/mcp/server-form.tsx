import type {
  McpDraft,
  McpDraftProblems,
  McpFileScope,
  McpFileServer,
  ProjectView,
} from "@eta/client-contracts";
import {
  checkMcpDraft,
  emptyMcpDraft,
  mcpDraftOf,
  mcpNameTaken,
} from "@eta/client-contracts";
import { effect, signal, View } from "nsh";
import { mcpApi } from "../../../api/domains/mcp";
import { useTransport } from "../../../api/transport";
import {
  ActionItem,
  ActionMenu,
  Button,
  colors,
  dialogWidth,
  Field,
  grow,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../../components";
import { BackButton } from "../../../components/navigation-buttons";
import { ToggleSwitch } from "../../../components/toggle-switch";
import { control, icon, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useMutation } from "../../../query/use-mutation";
import { useQuery } from "../../../query/use-query";
import { problemText } from "../../../services/problem-text";

import { EntityRow } from "../section";

// Settings › MCP servers: one form to add a server to ~/.eta/mcp.json or to a project's
// .mcp.json, and to change, rename or take one out of either. The scope says which file; the
// host resolves the project's path and checks every field again (`McpServersFile`). The file's
// other entries, and the edited entry's fields the form does not know, stay as they are. A save
// is for the sessions to come: the sessions already open keep the servers they started with.

const multilineHeight = 64;

const problemMessages: Record<string, Parameters<typeof uiText>[0]> = {
  "errors.nameRequired": "mcpErrorNameRequired",
  "errors.urlRequired": "mcpErrorUrlRequired",
  "errors.urlInvalid": "mcpErrorUrlInvalid",
  "errors.commandRequired": "acpErrorCommandRequired",
  "errors.env.noEquals": "acpErrorEnvNoEquals",
  "errors.env.emptyKey": "acpErrorEnvEmptyKey",
  "errors.env.duplicate": "acpErrorEnvDuplicate",
};

/** Whether a save just worked, or why it (or a removal, or the file read) did not. */
type Outcome =
  | { kind: "saved" }
  | { kind: "failed"; message: string }
  | { kind: "deleteFailed"; message: string }
  | { kind: "readFailed"; message: string };

export function McpServerForm(props: {
  phone: boolean;
  /** The projects a file can be saved into: this machine's, as the host writes it. */
  projects: ProjectView[];
  /** The scope to open on, and the only one when the form opened on an entry. */
  scope?: McpFileScope;
  /** The server to change or rename, when the caller opened it on one. */
  editing?: McpFileServer;
  onClose: () => void;
}) {
  const transport = useTransport();
  const c = colors();
  const editing = props.editing;
  const scope = signal<McpFileScope>(props.scope ?? { kind: "global" });
  const editingName = signal<string | undefined>(editing?.name);
  const draft = signal<McpDraft>(editing ? mcpDraftOf(editing) : emptyMcpDraft);
  const problems = signal<McpDraftProblems>({});
  const outcome = signal<Outcome | undefined>(undefined);
  /** The entry whose confirmation is open, and whether its removal is under way. */
  const confirming = signal<string | undefined>(undefined);

  const fileQuery = useQuery(() => mcpApi.queries.servers(transport, scope()));
  const saveMutation = useMutation(() =>
    mcpApi.mutations.saveServer(transport, "inline"),
  );
  const deleteMutation = useMutation(() =>
    mcpApi.mutations.deleteServer(transport, "inline"),
  );

  const file = () => fileQuery.data();
  const reading = () => fileQuery.isPending() || fileQuery.isFetching();
  const saving = () => saveMutation.isPending();
  const deleting = () => deleteMutation.isPending();
  const busy = () => saving() || reading();
  const projectName = (id: string) =>
    props.projects.find((item) => item.id === id)?.display ?? id;

  effect(() => {
    const res = fileQuery.result();
    if (!res.isFetching && res.isError) {
      outcome.set({ kind: "readFailed", message: problemText(res.error) });
    }
  });

  const taken = () =>
    (file()?.servers ?? [])
      .map((item) => item.name)
      .filter((name) => name !== editingName());

  function chooseScope(next: McpFileScope) {
    if (editing !== undefined) return;
    scope.set(next);
    editingName.set(undefined);
    draft.set(emptyMcpDraft);
    problems.set({});
    outcome.set(undefined);
  }

  function change(key: keyof McpDraft, value: string | boolean) {
    draft.update((current) => ({ ...current, [key]: value }));
    problems.update((current) => {
      const rest = { ...current };
      delete rest[key as keyof McpDraftProblems];
      return rest;
    });
    if (outcome() && outcome()?.kind !== "saved") outcome.set(undefined);
  }

  function editServer(item: McpFileServer) {
    editingName.set(item.name);
    draft.set(mcpDraftOf(item));
    problems.set({});
    outcome.set(undefined);
  }

  async function save() {
    if (saving() || busy()) return;
    const result = checkMcpDraft(draft());
    if (!result.ok) {
      problems.set(result.problems);
      return;
    }
    problems.set({});
    try {
      await saveMutation.mutateAsync({
        scope: scope(),
        server: result.server,
        // An edit always names the entry it edits: without `previousName` the host takes it
        // for a new one, and saving onto a name replaces that entry.
        ...(editingName() ? { previousName: editingName() } : {}),
      });
      editingName.set(undefined);
      draft.set(emptyMcpDraft);
      outcome.set({ kind: "saved" });
    } catch (cause) {
      outcome.set({ kind: "failed", message: problemText(cause) });
    }
  }

  async function remove(name: string) {
    if (deleting()) return;
    try {
      await deleteMutation.mutateAsync({ scope: scope(), name });
      confirming.set(undefined);
      if (editingName() === name) {
        editingName.set(undefined);
        draft.set(emptyMcpDraft);
      }
    } catch (cause) {
      confirming.set(undefined);
      outcome.set({ kind: "deleteFailed", message: problemText(cause) });
    }
  }

  const title = () =>
    editingName()
      ? uiText("mcpEditServer", { server: editingName()! })
      : uiText("mcpAddServer");
  const problemOf = (field: keyof McpDraftProblems) => {
    const problem = problems()[field];
    if (!problem) return undefined;
    const key = problemMessages[problem.key];
    return key ? uiText(key, { line: problem.line ?? "" }) : problem.key;
  };
  const inputStyle = (invalid: boolean, multiline = false) => ({
    height: multiline
      ? multilineHeight
      : props.phone
        ? control.touch
        : control.lg,
    paddingHorizontal: space[12],
    paddingVertical: multiline ? space[8] : undefined,
    borderColor: invalid ? c().red : c().strong,
  });
  const hint = (line: string) => (
    <Label variant="small" tone="muted">
      {line}
    </Label>
  );
  const error = (line: string) => (
    <Label variant="small" tone="red">
      {line}
    </Label>
  );
  const field = (p: {
    name: keyof McpDraft;
    title: string;
    placeholder?: string;
    hint?: () => string;
    multiline?: boolean;
  }) => {
    const problem = () =>
      p.name in problems()
        ? problemOf(p.name as keyof McpDraftProblems)
        : undefined;
    return (
      <View style={{ gap: space[4] }}>
        <Label variant="small" weight={weight.regular}>
          {p.title}
        </Label>
        <Field
          label={p.title}
          value={String(draft()[p.name] ?? "")}
          placeholder={p.placeholder}
          multiline={p.multiline}
          readonly={saving()}
          style={inputStyle(problem() !== undefined, p.multiline)}
          onChange={(value) => change(p.name, value)}
        />
        <If when={problem()} else={p.hint ? hint(p.hint()) : undefined}>
          {(line) => error(line())}
        </If>
      </View>
    );
  };
  const scopeLabel = (item: McpFileScope) =>
    item.kind === "global"
      ? uiText("mcpScopeGlobal")
      : projectName(item.projectId);
  const scopeIs = (projectId: string) => {
    const current = scope();
    return current.kind === "project" && current.projectId === projectId;
  };
  const scopeField = () => (
    <View style={{ gap: space[4] }}>
      <Label variant="small" weight={weight.regular}>
        {uiText("mcpSaveWhere")}
      </Label>
      <If
        when={editing !== undefined}
        else={
          <ActionMenu
            label={uiText("mcpSaveWhere")}
            value={scopeLabel(scope())}
            sheetTitle={uiText("mcpSaveWhere")}
            triggerStyle={{
              width: "100%",
              height: props.phone ? control.touch : control.lg,
              paddingLeft: space[12],
              paddingRight: space[8],
            }}
          >
            <ActionItem
              label={uiText("mcpScopeGlobal")}
              checked={scope().kind === "global"}
              onSelect={() => chooseScope({ kind: "global" })}
            />
            <Each of={props.projects} key={(item) => item.id}>
              {(item) => (
                <ActionItem
                  label={item().display}
                  checked={scopeIs(item().id)}
                  onSelect={() =>
                    chooseScope({ kind: "project", projectId: item().id })
                  }
                />
              )}
            </Each>
          </ActionMenu>
        }
      >
        {(_locked) => (
          <View
            role="text"
            accessibilityLabel={uiText("mcpSaveWhere")}
            style={{
              ...row,
              height: props.phone ? control.touch : control.lg,
              paddingHorizontal: space[12],
              borderWidth: 1,
              borderColor: c().border,
              backgroundColor: c().surface,
            }}
          >
            <Label variant={props.phone ? "body" : "small"} tone="mutedInk">
              {scopeLabel(scope())}
            </Label>
          </View>
        )}
      </If>
      {hint(
        scope().kind === "global"
          ? uiText("mcpScopeGlobalHint")
          : uiText("mcpScopeProjectHint"),
      )}
    </View>
  );
  const transportField = () => (
    <View style={{ gap: space[4] }}>
      <Label variant="small" weight={weight.regular}>
        {uiText("mcpTransport")}
      </Label>
      <ActionMenu
        label={uiText("mcpTransport")}
        value={
          draft().transport === "url"
            ? uiText("mcpTransportUrl")
            : uiText("externalAgentCommand")
        }
        sheetTitle={uiText("mcpTransport")}
        triggerStyle={{
          width: "100%",
          height: props.phone ? control.touch : control.lg,
          paddingLeft: space[12],
          paddingRight: space[8],
        }}
      >
        <ActionItem
          label={uiText("externalAgentCommand")}
          checked={draft().transport === "command"}
          onSelect={() => change("transport", "command")}
        />
        <ActionItem
          label={uiText("mcpTransportUrl")}
          checked={draft().transport === "url"}
          onSelect={() => change("transport", "url")}
        />
      </ActionMenu>
    </View>
  );
  const statusLine = () => {
    const current = outcome();
    if (current === undefined) return undefined;
    if (current.kind === "saved")
      return (
        <Label variant="small" tone="green">
          {uiText("mcpSavedHint")}
        </Label>
      );
    if (current.kind === "failed")
      return (
        <Label variant="small" tone="red">
          {uiText("mcpSaveFailed", { message: current.message })}
        </Label>
      );
    if (current.kind === "deleteFailed")
      return (
        <Label variant="small" tone="red">
          {uiText("mcpDeleteFailed", { message: current.message })}
        </Label>
      );
    return (
      <Label variant="small" tone="red">
        {`${uiText("mcpServersDidNotRead")} ${current.message}`}
      </Label>
    );
  };
  const fields = () => (
    <View style={{ gap: space[12] }}>
      {scopeField()}
      {field({
        name: "name",
        title: uiText("acpName"),
        placeholder: "my-server",
      })}
      <If when={mcpNameTaken(draft().name, taken())}>
        {(_taken) => hint(uiText("mcpNameReplaceHint"))}
      </If>
      {transportField()}
      <If
        when={draft().transport === "url"}
        else={
          <View style={{ gap: space[12] }}>
            {field({
              name: "command",
              title: uiText("externalAgentCommand"),
              placeholder: "npx",
            })}
            {field({
              name: "args",
              title: uiText("acpArgs"),
              placeholder: "-y\n@scope/server",
              hint: () => uiText("acpArgsHint"),
              multiline: true,
            })}
            {field({
              name: "env",
              title: uiText("acpEnv"),
              placeholder: "API_KEY=…",
              hint: () => uiText("acpEnvHint"),
              multiline: true,
            })}
          </View>
        }
      >
        {(_url) =>
          field({
            name: "url",
            title: uiText("mcpServerUrl"),
            placeholder: "https://example.com/mcp",
          })
        }
      </If>
      <View style={{ ...row, gap: space[12], alignItems: "center" }}>
        <ToggleSwitch
          label={uiText("mcpDisabled")}
          checked={draft().disabled}
          disabled={saving()}
          onChange={(checked) => change("disabled", checked)}
        />
      </View>
      {hint(uiText("mcpDisabledHint"))}
      {statusLine()}
    </View>
  );
  const browser = () => (
    <If
      when={file() !== undefined}
      else={
        <If
          when={reading()}
          else={
            <Button
              label={uiText("retry")}
              size={control.sm}
              onPress={() => {
                outcome.set(undefined);
                void fileQuery.refetch();
              }}
            />
          }
        >
          {(_reading) => (
            <Label variant="small" tone="muted">
              {uiText("loadingMcpServers")}
            </Label>
          )}
        </If>
      }
    >
      {(_file) => (
        <View style={{ gap: space[4] }}>
          <Label variant="small" weight={weight.regular} tone="mutedInk">
            {uiText("mcpFileServers")}
          </Label>
          <Each of={file()!.servers} key={(item) => item.name}>
            {(item) => (
              <EntityRow
                title={item().name}
                titleTone={item().disabled ? "muted" : "ink"}
                strike={item().disabled === true}
                meta={[
                  item().command ?? item().url ?? "",
                  transportNameOf(item()),
                  item().disabled === true ? uiText("mcpDisabled") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                menuLabel={item().name}
                menu={
                  <>
                    <ActionItem
                      label={uiText("settingsEdit")}
                      onSelect={() => editServer(item())}
                    />
                    <ActionItem
                      label={uiText("mcpDeleteAction")}
                      onSelect={() => confirming.set(item().name)}
                    />
                  </>
                }
                onPress={() => editServer(item())}
              />
            )}
          </Each>
        </View>
      )}
    </If>
  );
  const confirmSheet = () => (
    <View
      style={{
        gap: space[12],
        paddingHorizontal: space[16],
        paddingVertical: space[16],
      }}
    >
      <Label weight={weight.strong}>
        {uiText("mcpDeleteConfirm", { server: confirming()! })}
      </Label>
      <Label variant="small" tone="muted">
        {uiText("mcpDeleteHint", { file: file()?.path ?? "" })}
      </Label>
      <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
        <Button
          label={uiText("cancel")}
          disabled={deleting()}
          onPress={() => confirming.set(undefined)}
        />
        <Button
          label={uiText("mcpDeleteAction")}
          tone="primary"
          busy={deleting()}
          onPress={() => {
            const name = confirming();
            if (name !== undefined) void remove(name);
          }}
        />
      </View>
    </View>
  );
  const saveLabel = () => (editingName() ? uiText("save") : uiText("acpAdd"));
  return (
    <Modal
      title={title()}
      phone={props.phone}
      phonePage={props.phone}
      hideHeader={props.phone}
      height={props.phone ? "100%" : undefined}
      width={dialogWidth.lg}
      dismissible={!saving()}
      onClose={props.onClose}
    >
      <If when={props.phone}>
        <View
          style={{
            ...row,
            height: space[48],
            flexShrink: 0,
            gap: space[4],
            paddingHorizontal: space[8],
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <BackButton
            size={control.touch}
            iconSize={icon.md}
            disabled={saving()}
            onPress={props.onClose}
          />
          <Label weight={weight.strong} lines={1} style={{ flex: 1 }}>
            {title()}
          </Label>
        </View>
      </If>
      <If
        when={confirming() !== undefined}
        else={
          <>
            <SmoothScroll
              style={props.phone ? grow : { flexShrink: 1, minHeight: 0 }}
              scrollbar={false}
            >
              <View
                style={{
                  paddingHorizontal: space[16],
                  paddingVertical: space[12],
                  gap: space[16],
                }}
              >
                {fields()}
                {browser()}
              </View>
            </SmoothScroll>
            <View
              style={{
                ...row,
                gap: space[8],
                flexShrink: 0,
                paddingHorizontal: space[16],
                paddingVertical: space[12],
                borderTopWidth: props.phone ? 1 : 0,
                borderColor: c().border,
              }}
            >
              <If when={!props.phone} else={<View style={{ width: 0 }} />}>
                <View style={{ flex: 1 }} />
                <Button
                  label={uiText("cancel")}
                  size={control.md}
                  style={{ paddingHorizontal: space[8] }}
                  disabled={saving()}
                  onPress={props.onClose}
                />
              </If>
              <Button
                label={saveLabel()}
                tone="primary"
                size={props.phone ? control.lg : control.md}
                style={
                  props.phone
                    ? { flex: 1, justifyContent: "center" }
                    : { paddingHorizontal: space[8] }
                }
                disabled={busy()}
                busy={saving()}
                onPress={() => void save()}
              />
            </View>
          </>
        }
      >
        {(_removing) => confirmSheet()}
      </If>
    </Modal>
  );
}

/** The short transport word a browser row shows beside what starts or reaches the server. */
function transportNameOf(item: McpFileServer) {
  return item.command !== undefined ? "stdio" : "HTTP";
}
