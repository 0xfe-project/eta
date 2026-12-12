import { signal, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { messageOfError } from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  isDarkCanvas,
  nextElevation,
  nextMonoFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { Modal, NextText } from "../../ui";

// design-value: add-from-git modal matches compact Next dialog width
const addModalWidth = 480;

export function AddPluginModal(props: { onClose: () => void }) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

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
          backgroundColor: nextElevation(c()).input,
          ...(nextElevation(c()).isDark
            ? {
                borderWidth: 1,
                borderColor: nextElevation(c()).cardBorder,
              }
            : { boxShadow: [...shadowSet().btn] }),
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
          <View
            role="button"
            focusable
            accessibilityLabel={uiText("cancel")}
            onPress={props.onClose}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c())}
            style={{
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().canvas,
              boxShadow: [...shadowSet().btn],
              cursor: "pointer",
            }}
          >
            <NextText variant="small" weight={weight.medium}>
              {uiText("cancel")}
            </NextText>
          </View>
          <View
            testID="next-add-plugin-submit"
            role="button"
            focusable
            accessibilityLabel={uiText("addPluginSubmit")}
            onPress={() => void submit()}
            hoverStyle={{ opacity: opacity.muted }}
            focusVisibleStyle={focusRing(c())}
            style={{
              paddingVertical: space[4],
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              opacity: busy() || !repo().trim() ? opacity.disabled : 1,
              cursor: "pointer",
            }}
          >
            <NextText variant="small" tone="buttonInk" weight={weight.strong}>
              {uiText("addPluginSubmit")}
            </NextText>
          </View>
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
