import type { JSX, ViewRef } from "nsh";
import type {
  TextViewBlock,
  TextViewCodeAction,
  TextViewCodeActionEvent,
  TextViewCustomNode,
  TextViewDocument,
  TextViewImage,
  TextViewLinkPressEvent,
  TextViewSelectionEvent,
} from "nsh/base";
import type { TextVariant } from "./theme";
import { View } from "nsh";
import { TextView } from "nsh/base";
import { uiText } from "../i18n";
import { MarkdownPicture, useShownLocal } from "../services/local-files";
import {
  createMarkdownBlockStateStore,
  ETA_MARKDOWN_EXTENSIONS,
} from "../shared/markdown-blocks";
import { neededExtensions } from "../shared/markdown-view";
import { showShare, useShareAvailable } from "../shared/system-share";
import { Icon, Label } from "../ui/text";
import { renderLegacyMarkdownCustomBlock } from "./eta-editor/plugins/markdown-blocks";
import { selectShown, takeShownCopies } from "./eta-editor/shown-selection";
import {
  colors,
  fontFamily,
  Fonts,
  inCompact,
  monoFontFamily,
  textFaces,
  textStyle,
} from "./theme";
import { icon, weight } from "./tokens";

export { Caption, ChromeText, Icon, Label, RowChevron } from "../ui/text";

/** Code block action handlers for Legacy UI `TextView`s: built-in Copy plus Share when available. */
export function useLegacyCodeBlockActions(options?: {
  baseActions?: TextViewCodeAction[];
  fallbackAnchor?: () => ViewRef | undefined;
}) {
  const canShare = useShareAvailable();
  let activeShareRef: ViewRef | undefined;
  let firstShareRef: ViewRef | undefined;
  const actions = (): TextViewCodeAction[] => {
    const base = options?.baseActions ?? [{ id: "copy" }];
    if (!canShare() || base.some((item) => item.id === "share")) return base;
    return [...base, { id: "share", label: uiText("shareCode") }];
  };
  const renderAction = (action: TextViewCodeAction) => {
    if (action.id !== "share") {
      return <Label variant="caption">{action.label ?? action.id}</Label>;
    }
    let nodeRef: ViewRef | undefined;
    return (
      <View
        ref={(node) => {
          nodeRef = node;
          firstShareRef ??= node;
        }}
        onMouseEnter={() => {
          if (nodeRef) activeShareRef = nodeRef;
        }}
        onPressDown={() => {
          if (nodeRef) activeShareRef = nodeRef;
        }}
        style={{ alignItems: "center", justifyContent: "center" }}
      >
        <Icon name="share" size={icon.sm} tone="muted" />
      </View>
    );
  };
  const onAction = ({ id, code }: TextViewCodeActionEvent) => {
    if (id !== "share" || !code.code.trim()) return;
    void showShare({
      title: code.language || undefined,
      text: code.code,
      anchor: activeShareRef ?? firstShareRef ?? options?.fallbackAnchor?.(),
    }).catch(() => undefined);
  };
  return { actions, renderAction, onAction };
}

export function Markdown(props: {
  value?: string;
  document?: TextViewDocument;
  mono?: boolean;
  streaming?: boolean;
  compactHeadings?: boolean;
  /** `small` text at its tight line height with `subtitle` headings, for a
   * narrow panel. */
  dense?: boolean;
  /** The body's role: `body` by default, `small` with `dense` or where the
   * density is compact. Running text takes the role's `prose` line height,
   * dense text its `line`. Where compact, headings, tables and code take the
   * body's role too, so nothing in it is larger than its text. */
  variant?: TextVariant;
  /** Compact headings (with `compactHeadings`, `dense` or a compact density):
   * role, weight and the space above and below, such as `small`/600 with 6
   * above. */
  heading?: {
    variant?: TextVariant;
    weight?: number;
    space?: number;
    after?: number;
  };
  /** Shows a Markdown image in place of the default, as `TextView`'s
   * `renderImage` does: the file preview draws a project-relative image's
   * bytes there. Without it an image on the project's machine is read there
   * (`MarkdownPicture`), and a press opens any image larger. */
  renderImage?: (value: TextViewImage) => JSX.Element;
  onSelectionChange?: (event: TextViewSelectionEvent) => void;
  /** Optional callback to populate the composer draft (e.g., from a card `prompt` button). */
  onDraft?: (text: string) => void;
  /** A press on one of the document's links, reported instead of opened: the
   * app decides what a link does. Without it a link to a file on the
   * project's machine opens in the app's preview, and any other opens as the
   * platform opens a URL. */
  onLinkPress?: (event: TextViewLinkPressEvent) => void;
}) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  const compact = inCompact();
  // Its selection, for an editor that keeps the focus meanwhile (eta-editor/shown-selection).
  const self = {};
  takeShownCopies(self);
  const code = () => ({ fontFamily: monoFontFamily(fonts()) });
  const base = props.dense
    ? { weight: weight.strong, space: 0, after: 0 }
    : { weight: compact() ? weight.strong : undefined, space: 16, after: 6 };
  const variant = () =>
    props.variant ?? (props.dense || compact() ? "small" : "body");
  const body = () => type(variant());
  /** Where compact: a table's cells and a code block in the body's size, at its tight line. */
  const fit = () => (compact() ? textStyle(body()) : {});
  const heading = () => {
    const face = type(
      props.heading?.variant ?? (compact() ? variant() : "subtitle"),
    );
    return {
      fontSize: face.size,
      lineHeight: face.line,
      fontWeight: props.heading?.weight ?? base.weight,
      marginTop: props.heading?.space ?? base.space,
      marginBottom: props.heading?.after ?? base.after,
    };
  };
  const headings = () => props.compactHeadings || props.dense || compact();
  // Without its own handlers, links and images that point at files on the project's machine
  // open in the app (services/local-files); other links open as the platform opens a URL.
  const local = useShownLocal();
  const codeActions = useLegacyCodeBlockActions();
  const blockState = createMarkdownBlockStateStore();
  const viewStyles = () => ({
    root: {
      fontFamily: props.mono
        ? monoFontFamily(fonts())
        : fontFamily(fonts().interface),
      fontSize: body().size,
      lineHeight: props.dense ? body().line : body().prose,
      color: c().ink,
    },
    paragraph: { marginTop: 0, marginBottom: 0 },
    codeBlockCode: { ...code(), ...fit() },
    code: code(),
    heading1: headings() ? heading() : undefined,
    heading2: headings() ? heading() : undefined,
    heading3: headings() ? heading() : undefined,
    heading4: compact() ? heading() : undefined,
    heading5: compact() ? heading() : undefined,
    heading6: compact() ? heading() : undefined,
    tableGrid: {
      borderTopColor: c().border,
      borderLeftColor: c().border,
    },
    tableHead: { backgroundColor: c().selectedSoft },
    tableCell: {
      ...fit(),
      borderRightColor: c().border,
      borderBottomColor: c().border,
    },
    tableHeaderCell: {
      ...fit(),
      color: c().mutedInk,
      fontWeight: weight.strong,
      borderRightColor: c().border,
      borderBottomColor: c().border,
    },
    link: { color: c().blue },
  });
  const renderImageView =
    props.renderImage ??
    ((image: TextViewImage) => (
      <MarkdownPicture image={image} picture={local.pictureOf(image)} />
    ));
  const renderCustomNode = (node: TextViewCustomNode): JSX.Element =>
    renderLegacyMarkdownCustomBlock(node, {
      state: blockState,
      onDraft: props.onDraft,
      renderNestedBlocks: (blocks: TextViewBlock[]) => (
        <TextView
          document={{ blocks }}
          options={{ html: false, streaming: props.streaming }}
          selectable
          links="report"
          onLinkPress={props.onLinkPress ?? local.onLinkPress}
          renderImage={renderImageView}
          onImagePress={
            props.renderImage
              ? undefined
              : ({ image }) => local.openImage(image)
          }
          styles={viewStyles()}
          renderCustom={renderCustomNode}
          codeBlockActions={codeActions.actions()}
          renderCodeBlockAction={codeActions.renderAction}
          onCodeBlockAction={codeActions.onAction}
        />
      ),
    }) ?? <Label>{node.text ?? ""}</Label>;
  return (
    <TextView
      markdown={props.value}
      document={props.document}
      extensions={
        props.value
          ? neededExtensions(ETA_MARKDOWN_EXTENSIONS, [], props.value)
          : undefined
      }
      options={{ html: false, streaming: props.streaming }}
      selectable
      onSelectionChange={(event) => {
        selectShown(self, event.text, () => event.text);
        props.onSelectionChange?.(event);
      }}
      links="report"
      onLinkPress={props.onLinkPress ?? local.onLinkPress}
      renderImage={renderImageView}
      onImagePress={
        props.renderImage ? undefined : ({ image }) => local.openImage(image)
      }
      styles={viewStyles()}
      renderCustom={renderCustomNode}
      codeBlockActions={codeActions.actions()}
      renderCodeBlockAction={codeActions.renderAction}
      onCodeBlockAction={codeActions.onAction}
    />
  );
}
