/**
 * The empty-draft next line: a ghost sentence over the composer, Tab on desktop, a Fill button
 * on a phone. The hint does not take clicks, so a press still focuses the field. Tab is taken
 * only while the sentence is showing, below the @ / # / menu, which keeps Tab for itself.
 */
import type { EtaEditorHandle } from "../components/eta-editor/editor";
import type { TextPlugin } from "../components/eta-editor/plugin";
import { effect, platform, View } from "nsh";
import { defineExtension, RichEditorPlugin } from "nsh/base";
import { Label } from "../components/text";
import { row } from "../components/theme";
import { space, weight } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";

/** Phones have no Tab key. The button fills the draft; the key is left alone. */
const nextLineUsesTab = platform.os !== "ios" && platform.os !== "android";

export function useNextLineEnabled() {
  const host = useHost();
  const enabled = () =>
    host.section<{ enabled?: boolean }>("conversations", "nextLine")
      ?.enabled !== false;
  function setEnabled(value: boolean) {
    void host.call("conversations", "setNextLine", { enabled: value });
  }
  return { enabled, setEnabled };
}

/**
 * Tab fills the sentence. `follow` is called once the editor exists: capturing stays off unless
 * the ghost is showing, and an open mention menu (higher priority) still takes Tab first.
 */
export function nextLineKeys(options: { accept: () => void }): {
  plugin: TextPlugin;
  follow: (active: () => string) => void;
} {
  let handle: EtaEditorHandle | undefined;
  let shown = false;
  const tab = new RichEditorPlugin("nextLineTab").captureKeys(["Tab"], () => {
    if (!shown || !handle || handle.session.composing || handle.composing())
      return;
    options.accept();
  });
  return {
    plugin: {
      name: "nextLine",
      editor: {
        extensions: [
          defineExtension({
            name: "nextLineTab",
            // Under the mention menu (1100), so an open @ / # / list keeps Tab.
            priority: 800,
            addProseMirrorPlugins: () => [tab],
          }),
        ],
        setup(editor) {
          handle = editor;
        },
      },
    },
    follow(active) {
      effect(() => {
        const editor = handle;
        shown =
          nextLineUsesTab &&
          active() !== "" &&
          editor !== undefined &&
          !editor.composing() &&
          !editor.session.composing;
        tab.capturing = shown;
      });
    },
  };
}

/** The ghost over an empty field. The words do not take the click; Fill on a phone does. */
export function NextLineGhost(props: {
  sentence: string;
  pad: { top: number; right: number; bottom: number; left: number };
  onFill: () => void;
}) {
  return (
    <View
      testID="next-line-ghost"
      style={{
        ...row,
        position: "absolute",
        top: props.pad.top,
        left: props.pad.left,
        right: props.pad.right,
        // The field under this layer still takes the click. Fill is the only control.
        pointerEvents: nextLineUsesTab ? "none" : "box-none",
        gap: space[8],
      }}
    >
      <View style={{ flex: 1, pointerEvents: "none" }}>
        <Label tone="faint" lines={1} weight={weight.regular}>
          {nextLineUsesTab ? `Tab ${props.sentence}` : props.sentence}
        </Label>
      </View>
      <If when={!nextLineUsesTab}>
        <View
          testID="next-line-fill"
          role="button"
          accessibilityLabel={uiText("nextLineFill")}
          onPress={props.onFill}
          style={{
            paddingHorizontal: space[8],
            paddingVertical: space[4],
          }}
        >
          <Label tone="faint">{uiText("nextLineFill")}</Label>
        </View>
      </If>
    </View>
  );
}
