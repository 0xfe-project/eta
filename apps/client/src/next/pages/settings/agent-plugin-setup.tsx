import type {
  FieldIssue,
  PluginResults,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  buildConfigurePayload,
  hasPendingConfigChanges,
  pluginConfigText,
  resolveFieldError,
} from "../../../shared/plugins-logic";
import { row } from "../../../shared/theme";
import { space, weight } from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";
import { NextPluginEnvEditor } from "../plugins/env-editor";
import {
  SetButton,
  SetInput,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

/** Pick which inline setup resolves a `needs_config` plugin (fields vs stdio `missingEnv`). */
export function pluginSetupModal(item: PluginView): "configure" | "servers" {
  const needsFields = item.fields.some(
    (field) => (field.required && !field.set) || field.issue !== null,
  );
  if (needsFields) return "configure";
  const needsEnv = item.servers.some(
    (server) => (server.missingEnv?.length ?? 0) > 0,
  );
  if (needsEnv || item.fields.length === 0) return "servers";
  return "configure";
}

const setupModalWidth = 520;

type SelectOptions = { value: string; label: string }[];

/**
 * One plugin the agent editor's row said needs setup: its typed fields, or its stdio servers'
 * missing env — the same split the simple shell makes. Saved here takes effect at once; the
 * agent still has to be saved to list the plugin.
 */
export function NextAgentPluginSetup(props: {
  item: PluginView;
  onClose: () => void;
}) {
  const host = useHost();
  const isZh = () => formatLocale().startsWith("zh");
  const mode = pluginSetupModal(props.item);
  const drafts = signal<Record<string, PluginValue | null>>({});
  const numberInputs = signal<Record<string, string>>({});
  const issues = signal<FieldIssue[]>([]);
  const saving = signal(false);
  const note = signal("");
  const error = signal("");

  const setDraft = (key: string, value: PluginValue | null) => {
    drafts.update((prev) => ({ ...prev, [key]: value }));
    issues.update((prev) => prev.filter((i) => i.field !== key));
    note.set("");
    error.set("");
  };

  async function saveFields() {
    if (saving()) return;
    const blocked = props.item.fields.some(
      (field) =>
        resolveFieldError(field, drafts(), numberInputs(), issues()) !== "",
    );
    if (
      blocked ||
      !hasPendingConfigChanges(props.item.fields, drafts(), numberInputs())
    )
      return;
    saving.set(true);
    note.set("");
    error.set("");
    try {
      const result = await host.call<PluginResults["configure"]>(
        "plugins",
        "configure",
        {
          name: props.item.name,
          values: buildConfigurePayload(
            props.item.fields,
            drafts(),
            numberInputs(),
          ),
        },
      );
      issues.set(result.issues);
      if (result.issues.length === 0) {
        drafts.set({});
        numberInputs.set({});
        if (result.state === "ready") {
          note.set(isZh() ? "已保存" : "Saved");
        } else {
          error.set(
            isZh()
              ? "已保存，但该插件仍需要配置。"
              : "Saved, but the plugin still needs setup.",
          );
        }
      }
    } catch (cause) {
      error.set(problemText(cause));
    } finally {
      saving.set(false);
    }
  }

  return (
    <Modal
      testID="next-agent-plugin-setup-modal"
      title={props.item.name}
      width={setupModalWidth}
      dismissible={!saving()}
      onClose={props.onClose}
      footer={
        <View
          style={{ ...row, justifyContent: "flex-end", flex: 1, gap: space[8] }}
        >
          <SetButton
            label={uiText("close")}
            disabled={saving()}
            onPress={props.onClose}
          />
          <If when={mode === "configure"}>
            <SetButton
              testID="next-agent-plugin-setup-save"
              label={uiText("save")}
              tone="primary"
              busy={saving()}
              disabled={saving()}
              onPress={() => void saveFields()}
            />
          </If>
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <If when={mode === "configure"}>
          <Each of={props.item.fields} key={(field) => field.name}>
            {(field) => {
              const err = () =>
                resolveFieldError(field(), drafts(), numberInputs(), issues());
              const ownDraft = () =>
                Object.hasOwn(drafts(), field().name)
                  ? drafts()[field().name]
                  : undefined;
              const options = () =>
                (field() as { options: SelectOptions }).options;
              const isMulti = () =>
                field().type === "select" &&
                (field() as { multiple?: boolean }).multiple === true;
              const multiPicked = () => {
                const now = ownDraft();
                return Array.isArray(now) ? now : [];
              };
              const textValue = () => {
                if (field().type === "number") {
                  return Object.hasOwn(numberInputs(), field().name)
                    ? (numberInputs()[field().name] ?? "")
                    : "";
                }
                if (Object.hasOwn(drafts(), field().name)) {
                  return typeof ownDraft() === "string"
                    ? (ownDraft() as string)
                    : "";
                }
                if (field().secret && field().set) return "";
                return typeof field().value === "string"
                  ? (field().value as string)
                  : "";
              };
              return (
                <View style={{ gap: space[4] }}>
                  <If when={field().type === "boolean"}>
                    <View style={{ ...row, justifyContent: "space-between" }}>
                      <NextText variant="small" weight={weight.medium}>
                        {field().title}
                      </NextText>
                      <SetToggle
                        testID={`next-agent-plugin-field:${field().name}`}
                        label={field().title}
                        checked={Boolean(
                          ownDraft() ??
                            field().value ??
                            field().default ??
                            false,
                        )}
                        onChange={(next) => setDraft(field().name, next)}
                      />
                    </View>
                  </If>
                  <If when={field().type === "select" && !isMulti()}>
                    <SetSelect
                      testID={`next-agent-plugin-field:${field().name}`}
                      label={field().title}
                      value={
                        typeof ownDraft() === "string"
                          ? (ownDraft() as string)
                          : ""
                      }
                      fullWidth
                      options={[
                        { value: "", label: pluginConfigText("blank") },
                        ...options(),
                      ]}
                      onChange={(value) => setDraft(field().name, value)}
                    />
                  </If>
                  <If when={isMulti()}>
                    <View style={{ gap: space[4] }}>
                      <NextText variant="caption" tone="mutedInk">
                        {field().title}
                      </NextText>
                      <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                        <Each of={options()} key={(option) => option.value}>
                          {(option) => {
                            const picked = () =>
                              multiPicked().includes(option().value);
                            return (
                              <View
                                role="button"
                                accessibilityLabel={option().label}
                                accessibilityState={{ selected: picked() }}
                                onPress={() => {
                                  const next = picked()
                                    ? multiPicked().filter(
                                        (one) => one !== option().value,
                                      )
                                    : [...multiPicked(), option().value];
                                  setDraft(field().name, next);
                                }}
                                style={{
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[8],
                                  borderWidth: 1,
                                  borderColor: picked()
                                    ? "transparent"
                                    : "rgba(128,128,128,0.4)", // design-value: a neutral chip border on either theme
                                }}
                              >
                                <NextText variant="caption">
                                  {option().label}
                                </NextText>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  </If>
                  <If
                    when={
                      field().type === "string" || field().type === "number"
                    }
                  >
                    <SetInput
                      testID={`next-agent-plugin-field:${field().name}`}
                      label={field().title}
                      value={textValue()}
                      placeholder={
                        field().secret && field().set
                          ? uiText("valueSaved")
                          : field().name
                      }
                      masked={field().secret}
                      invalid={Boolean(err())}
                      onChange={(value) =>
                        field().type === "number"
                          ? numberInputs.update((prev) => ({
                              ...prev,
                              [field().name]: value,
                            }))
                          : setDraft(field().name, value)
                      }
                    />
                  </If>
                  <If when={err()}>
                    {(msg) => (
                      <NextText variant="caption" tone="red">
                        {msg()}
                      </NextText>
                    )}
                  </If>
                  <If when={field().description}>
                    {(desc) => (
                      <NextText variant="caption" tone="muted">
                        {desc()}
                      </NextText>
                    )}
                  </If>
                </View>
              );
            }}
          </Each>
        </If>
        <If when={mode === "servers"}>
          <Each of={props.item.servers} key={(server) => server.name}>
            {(server) => (
              <View style={{ gap: space[8] }}>
                <NextText variant="small" weight={weight.strong}>
                  {server().name}
                </NextText>
                <NextPluginEnvEditor item={props.item} server={server().name} />
              </View>
            )}
          </Each>
        </If>
        <If when={note()}>
          {(msg) => <SetStatusBanner tone="green" text={msg()} />}
        </If>
        <If when={error()}>
          {(msg) => <SetStatusBanner tone="red" text={msg()} />}
        </If>
      </View>
    </Modal>
  );
}
