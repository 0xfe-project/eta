/**
 * The empty-draft next line. The sentence is the field's own placeholder, on the caret's line.
 * Desktop shows a Tab chip at the end of that line and Tab fills the draft. A phone shows Fill
 * there instead. Tab is taken only while the sentence is showing, below the @ / # / menu.
 */
import type { EtaEditorHandle } from "../components/eta-editor/editor";
import type { TextPlugin } from "../components/eta-editor/plugin";
import { effect, platform, View } from "nsh";
import { defineExtension, RichEditorPlugin } from "nsh/base";
import { Label } from "../components/text";
import { space } from "../components/tokens";
import { uiText } from "../i18n";
import { useHost } from "../services/host";

/** Phones have no Tab key. The button fills the draft; the key is left alone. */
const nextLineUsesTab = platform.os !== "ios" && platform.os !== "android";

/** Clear space at the end of the first line, so the sentence does not run under Tab or Fill. */
export const nextLineReserve = nextLineUsesTab ? 44 : 72;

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

/**
 * Tab or Fill, at the end of the caret's line. The sentence is the field's placeholder,
 * so this chip is only the control, not a second copy of the words.
 */
export function NextLineHint(props: { padTop: number; onFill: () => void }) {
  const place = {
    position: "absolute" as const,
    top: props.padTop,
    justifyContent: "center" as const,
  };
  if (nextLineUsesTab) {
    return (
      <View
        testID="next-line-ghost"
        style={{
          ...place,
          right: space[8],
          pointerEvents: "none",
        }}
      >
        <Label tone="faint" variant="small">
          Tab
        </Label>
      </View>
    );
  }
  return (
    <View
      testID="next-line-ghost"
      style={{
        ...place,
        right: space[4],
        pointerEvents: "box-none",
      }}
    >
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
    </View>
  );
}
