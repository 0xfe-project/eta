import type {
  FieldIssue,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import { signal, View } from "nsh";
import { pluginsApi } from "../../../api/domains/plugins";
import { useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { problemText } from "../../../services/problem-text";
import {
  buildConfigurePayload,
  hasPendingConfigChanges,
  pluginConfigText,
  resolveFieldError,
} from "../../../shared/plugins-logic";
import { colors, nextElevation, row } from "../../../shared/theme";
import { border, radius, space, weight } from "../../../shared/tokens";
import { NextChromeText, NextText } from "../../ui";
import { NextPluginEnvEditor } from "../plugins/env-editor";
import {
  SetButton,
  SetIconButton,
  SetInput,
  SetSelect,
  SetStatusBanner,
  SetToggle,
} from "./settings-primitives";

/** Pick which inline setup resolves a `needs_config` plugin (fields vs stdio `missingEnv`). */
function pluginSetupModal(item: PluginView): "configure" | "servers" {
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

type SelectOptions = { value: string; label: string }[]; /**
 * One plugin the agent editor's row said needs setup, opened as an expandable region of the
 * plugins tab (not a modal over the form): its typed fields, or its stdio servers' missing env
 * — the same split the simple shell makes. Saved here takes effect at once; the agent still has
 * to be saved to list the plugin.
 */
export function NextAgentPluginSetup(props: {
  item: PluginView;
  /** Collapses the region: the plugins tab shows its chips alone again. */
  onClose: () => void;
}) {
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const mode = pluginSetupModal(props.item);
  const drafts = signal<Record<string, PluginValue | null>>({});
  const numberInputs = signal<Record<string, string>>({});
  const issues = signal<FieldIssue[]>([]);
  const configure = useSubmit(pluginsApi.mutations.configure, {
    errorPolicy: "inline",
  });
  const note = signal("");
  const error = signal("");

  const setDraft = (key: string, value: PluginValue | null) => {
    drafts.update((prev) => ({ ...prev, [key]: value }));
    issues.update((prev) => prev.filter((i) => i.field !== key));
    note.set("");
    error.set("");
  };

  async function saveFields() {
    if (configure.pending()) return;
    const blocked = props.item.fields.some(
      (field) =>
        resolveFieldError(field, drafts(), numberInputs(), issues()) !== "",
    );
    if (
      blocked ||
      !hasPendingConfigChanges(props.item.fields, drafts(), numberInputs())
    )
      return;
    note.set("");
    error.set("");
    await configure.run(
      {
        name: props.item.name,
        values: buildConfigurePayload(
          props.item.fields,
          drafts(),
          numberInputs(),
        ),
      },
      {
        onSuccess: (result) => {
          issues.set(result.issues);
          if (result.issues.length > 0) return;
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
        },
        onError: (failure) => error.set(problemText(failure)),
      },
    );
  }

  return (
    <View
      testID="next-agent-plugin-setup"
      style={{
        gap: space[12],
        padding: space[12],
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: c().border,
        backgroundColor: nextElevation(c()).recessed,
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <NextText variant="small" weight={weight.strong} lines={1}>
          {props.item.name}
        </NextText>
        <SetIconButton
          testID="next-agent-plugin-setup-collapse"
          icon="close"
          label={uiText("close")}
          disabled={configure.pending()}
          onPress={props.onClose}
        />
      </View>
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
                        ownDraft() ?? field().value ?? field().default ?? false,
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
                                  : c().border,
                              }}
                            >
                              <NextChromeText>
                                <NextText variant="caption">
                                  {option().label}
                                </NextText>
                              </NextChromeText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                </If>
                <If
                  when={field().type === "string" || field().type === "number"}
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
      <If when={mode === "configure"}>
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
          <SetButton
            testID="next-agent-plugin-setup-save"
            label={uiText("save")}
            tone="primary"
            busy={configure.pending()}
            disabled={configure.pending()}
            onPress={() => void saveFields()}
          />
        </View>
      </If>
      <If when={note()}>
        {(msg) => <SetStatusBanner tone="green" text={msg()} />}
      </If>
      <If when={error()}>
        {(msg) => <SetStatusBanner tone="red" text={msg()} />}
      </If>
    </View>
  );
}
