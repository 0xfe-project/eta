import { View } from "nsh";
import {
  colors,
  Fonts,
  Label,
  monoFontFamily,
  SmoothScroll,
  textFaces,
} from "../../../components";
import { codeText } from "../../../components/eta-editor";
import { fencedCode } from "../../../shared/file-format";
import {
  toolInputLanguage,
  toolInputText,
} from "../../../shared/process-helpers";

/**
 * A tool call's input as code: an object as JSON (indented by 2) highlighted as JSON, a command
 * line of a shell tool as shell, other text as plain monospace. The chat's code block (its
 * colours and its Copy, which copies the text as shown), at most 13 lines tall and scrolling past
 * that, unwrapped and scrolling sideways.
 */
export function ToolInput(props: { name: string; input: unknown }) {
  const c = colors();
  const type = textFaces();
  // 13 lines and the code block's padding.
  const height = () => type("small").prose * 13 + 16;
  return (
    <View
      testID="tool-input"
      style={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().surface,
      }}
    >
      <SmoothScroll style={{ maxHeight: height() }}>
        <codeText.View
          variant="small"
          text={{
            text: fencedCode(
              toolInputText(props.input),
              toolInputLanguage(props.name, props.input),
            ),
          }}
        />
      </SmoothScroll>
    </View>
  );
}

/** A tool call's output: in the monospace face, wrapped as it was, not highlighted (it is often
 * prose). */
export function ToolOutput(props: { text: string; tone?: "ink" | "muted" }) {
  const fonts = Fonts();
  const type = textFaces();
  return (
    <Label
      variant="small"
      tone={props.tone}
      style={{
        fontFamily: monoFontFamily(fonts()),
        lineHeight: type("small").prose,
      }}
    >
      {props.text}
    </Label>
  );
}
