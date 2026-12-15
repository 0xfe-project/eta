import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { messageOfError } from "../../../shared/plugins-logic";
import {
  colors,
  nextElevation,
  nextMonoFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { Modal, NextButton, NextText } from "../../ui";

// design-value: add-from-git modal matches compact Next dialog width
const addModalWidth = 480;

export function AddPluginModal(props: { onClose: () => void }) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();

  const repo = signal("");
  const rev = signal("");
  const path = signal("");
  const busy = signal(false);
  const errorText = signal("");

  async function submit() {
    const repoValue = repo().trim();
    if (busy() || !repoValue) return;
    busy.set(true);
    errorText.set("");
    try {
      await host.call("plugins", "add", {
        repo: repoValue,
        rev: rev().trim() || undefined,
        path: path().trim() || undefined,
      });
      props.onClose();
    } catch (err) {
      errorText.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  const inputBox = (
    testID: string,
    label: string,
    value: () => string,
    onChange: (next: string) => void,
    placeholder: string,
  ) => (
    <View style={{ gap: space[4] }}>
      <NextText variant="caption" tone="mutedInk" weight={weight.medium}>
        {label}
      </NextText>
      <View
        style={{
          height: control.md,
          paddingHorizontal: space[8],
          borderRadius: radius.md,
          backgroundColor: el().input,
          ...(el().isDark
            ? {
                borderWidth: border.hair,
                borderColor: el().cardBorder,
              }
            : { boxShadow: [...el().shadow.btn] }),
          justifyContent: "center",
        }}
      >
        <Input
          testID={testID}
          accessibilityLabel={label}
          placeholder={placeholder}
          value={value()}
          onChange={({ value: next }) => onChange(next)}
          style={{
            ...textStyle(type("small")),
            fontFamily: nextMonoFont,
            color: c().ink,
            placeholderColor: c().faint,
          }}
        />
      </View>
    </View>
  );

  return (
    <Modal
      testID="next-add-plugin-modal"
      title={uiText("addPluginTitle")}
      width={addModalWidth}
      onClose={props.onClose}
      footer={
        <View
          style={{ ...row, flex: 1, justifyContent: "flex-end", gap: space[8] }}
        >
          <NextButton
            tone="secondary"
            label={uiText("cancel")}
            onPress={props.onClose}
          />
          <NextButton
            testID="next-add-plugin-submit"
            tone="primary"
            label={uiText("addPluginSubmit")}
            busy={busy()}
            disabled={!repo().trim()}
            onPress={() => void submit()}
          />
        </View>
      }
    >
      <View style={{ gap: space[12] }}>
        <NextText variant="small" tone="muted">
          {uiText("addPluginDescription")}
        </NextText>
        {inputBox(
          "next-add-plugin-repo",
          uiText("repository"),
          repo,
          repo.set,
          "https://github.com/org/plugin",
        )}
        {inputBox(
          "next-add-plugin-rev",
          uiText("branchTagOrCommit"),
          rev,
          rev.set,
          "main",
        )}
        {inputBox(
          "next-add-plugin-path",
          uiText("directoryInTheRepositoryOptional"),
          path,
          path.set,
          "plugins/my-plugin",
        )}
        <If when={errorText()}>
          <View
            style={{
              paddingVertical: space[8],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().redFill,
            }}
          >
            <NextText variant="small" tone="red">
              {errorText()}
            </NextText>
          </View>
        </If>
      </View>
    </Modal>
  );
}
