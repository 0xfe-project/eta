import type { HostUpdate } from "./host-update";
import { View } from "nsh";
import {
  Button,
  dialogWidth,
  Field,
  Label,
  Modal,
  row,
} from "../../../components";
import { space } from "../../../components/tokens";
import { uiText } from "../../../i18n";

export function UpdateSourceEditor(props: {
  update: HostUpdate;
  phone: boolean;
}) {
  const {
    editor,
    closeEditor,
    pending,
    token,
    source,
    draft,
    error,
    editable,
    save,
  } = props.update;

  function saveDraft(mode: "upstream" | "token") {
    const next = draft().trim();
    if (!editable() || !next) return;
    if (mode === "upstream") void save("setUpstream", { upstream: next });
    else void save("setToken", { token: next });
  }

  return (
    <If when={editor()}>
      {(mode) => (
        <Modal
          title={
            mode() === "upstream"
              ? uiText("changeWhereUpdatesComeFrom")
              : uiText("setAccessToken")
          }
          phone={props.phone}
          width={dialogWidth.md}
          blurBackdrop={false}
          overPhoneNavigation
          dismissible={!pending()}
          onClose={closeEditor}
        >
          <View style={{ padding: space[16], gap: space[12] }}>
            <Label
              variant="small"
              tone={mode() === "upstream" ? "warning" : "muted"}
            >
              {mode() === "upstream"
                ? uiText("theHostInstallsAndRunsCode")
                : uiText("theTokenIsStoredOnThe", { host: token()?.host })}
            </Label>
            <Field
              label={
                mode() === "upstream"
                  ? uiText("repositoryOrReleaseServer")
                  : uiText("accessToken")
              }
              placeholder={
                mode() === "upstream" ? source()?.fallback : undefined
              }
              masked={mode() === "token"}
              value={draft()}
              onChange={draft.set}
              onSubmit={() => saveDraft(mode())}
            />
            <If when={error()}>
              <Label variant="small" tone="red">
                {error()}
              </Label>
            </If>
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                justifyContent: "flex-end",
                gap: space[8],
              }}
            >
              <If
                when={mode() === "upstream" ? source()?.saved : token()?.saved}
              >
                <Button
                  label={
                    mode() === "upstream"
                      ? uiText("useDefault")
                      : uiText("removeToken")
                  }
                  disabled={!editable()}
                  onPress={() =>
                    mode() === "upstream"
                      ? void save("setUpstream", {})
                      : void save("setToken", {})
                  }
                />
                <View style={{ flex: 1 }} />
              </If>
              <Button
                label={uiText("cancel")}
                disabled={!!pending()}
                onPress={closeEditor}
              />
              <Button
                label={uiText("save")}
                tone="primary"
                disabled={!editable() || !draft().trim()}
                onPress={() => saveDraft(mode())}
              />
            </View>
          </View>
        </Modal>
      )}
    </If>
  );
}
