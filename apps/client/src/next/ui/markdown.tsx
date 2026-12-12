import type { ViewStyle } from "nsh";
import type { TextViewDocument, TextViewStyles } from "nsh/base";
import type { ShownText } from "../../shared/markdown-view";
import { DOC_NODES } from "@eta/client-contracts/composer-doc";
import { computed, Text, untracked, View } from "nsh";
import { TextView } from "nsh/base";
import { uiText } from "../../i18n";
import { MarkdownPicture, useShownLocal } from "../../services/local-files";
import {
  lineEnds,
  neededExtensions,
  readsDirectly,
  standIn,
  standNode,
  viewDocument,
  viewSource,
} from "../../shared/markdown-view";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../shared/theme";
import { border, icon, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextText } from "./text";

const EMPTY: TextViewDocument = { blocks: [] };

const MENTION_EXT = standIn(DOC_NODES.mention);
const FILE_EXT = standIn(DOC_NODES.file);
const PASTE_EXT = standIn(DOC_NODES.paste);
const EXTENSIONS = [lineEnds, MENTION_EXT, FILE_EXT, PASTE_EXT];

function buildStyles(
  c: ReturnType<ReturnType<typeof colors>>,
  sans: string,
  mono: string,
  face: ReturnType<typeof textFaces>,
  variant: "body" | "small",
): TextViewStyles {
  const bodyFace = face(variant);
  const smallFace = face("small");
  const titleFace = face("title");
  const subtitleFace = face("subtitle");
  const el = nextElevation(c);

  return {
    root: {
      color: c.ink,
      fontFamily: sans,
      ...textStyle(bodyFace, "prose"),
      gap: 0,
    },
    paragraph: {
      marginTop: 0,
      marginBottom: 0,
    },
    heading1: {
      fontSize: titleFace.size,
      lineHeight: titleFace.prose,
      fontWeight: weight.strong,
      marginTop: space[4],
      marginBottom: 0,
    },
    heading2: {
      fontSize: subtitleFace.size,
      lineHeight: subtitleFace.prose,
      fontWeight: weight.strong,
      marginTop: space[8],
      marginBottom: 0,
    },
    heading3: {
      fontSize: bodyFace.size,
      lineHeight: bodyFace.prose,
      fontWeight: weight.strong,
      marginTop: space[4],
      marginBottom: 0,
    },
    blockquote: {
      borderLeftWidth: border.thick,
      borderColor: c.strong,
      paddingLeft: space[12],
      color: c.muted,
      marginVertical: 0,
      gap: 0,
    },
    list: {
      marginVertical: 0,
      gap: 0,
      paddingLeft: 0,
    },
    listItem: {
      marginVertical: 0,
      gap: 0,
    },
    listItemContent: {
      gap: 0,
    },
    listMarker: {
      color: c.muted,
    },
    taskMarker: {
      width: icon.md,
      height: icon.md,
      borderWidth: 1,
      borderRadius: radius.none,
      borderColor: c.strong,
      marginRight: space[8],
    },
    taskMarkerChecked: {
      backgroundColor: c.ink,
      borderColor: c.ink,
    },
    codeBlock: {
      backgroundColor: c.surface,
      borderWidth: border.hair,
      borderColor: el.isDark ? el.surfaceBorder : c.border,
      borderRadius: radius.md,
      marginVertical: space[4],
    },
    codeBlockCode: {
      fontFamily: mono,
      fontSize: smallFace.size,
      lineHeight: smallFace.prose,
      color: c.ink,
    },
    rule: {
      borderTopWidth: 1,
      borderColor: c.border,
      marginVertical: space[8],
    },
    strong: {
      fontWeight: weight.strong,
    },
    emphasis: {
      fontStyle: "italic",
    },
    strikethrough: {
      textDecorationLine: "line-through",
    },
    code: {
      fontFamily: mono,
      fontSize: smallFace.size,
      color: c.ink,
      backgroundColor: c.selectedSoft,
      borderRadius: radius.sm,
    },
    link: {
      color: c.blue,
      textDecorationLine: "underline",
    },
    tableGrid: {
      borderTopColor: c.border,
      borderLeftColor: c.border,
    },
    tableHead: {
      backgroundColor: c.overlay,
    },
    tableCell: {
      color: c.ink,
      borderRightColor: c.border,
      borderBottomColor: c.border,
    },
    tableHeaderCell: {
      color: c.mutedInk,
      fontWeight: weight.strong,
      borderRightColor: c.border,
      borderBottomColor: c.border,
    },
  };
}

/**
 * Rich Markdown & inline-block renderer for `src/next/` backed by `nsh/base` `TextView`
 * and pure helpers in `src/shared/markdown-view.ts`.
 */
export function NextMarkdown(props: {
  text: ShownText;
  label?: string;
  variant?: "body" | "small";
  streaming?: boolean;
  selectable?: boolean;
  onMentionPress?: (agentId: string) => void;
  style?: ViewStyle;
}) {
  const c = colors();
  const fonts = Fonts();
  const face = textFaces();
  const local = useShownLocal();

  const source = computed(() => viewSource(props.text));
  const direct = computed(() => {
    const current = source();
    return readsDirectly(current.markdown, current.stands);
  });
  const document = computed(() => {
    if (direct()) return undefined;
    const { markdown, stands } = source();
    return viewDocument(
      TextView.parse(
        markdown,
        { html: false, streaming: props.streaming },
        EXTENSIONS,
      ),
      stands,
    );
  });

  const styles = computed(() =>
    buildStyles(
      c(),
      fontFamily(fonts().interface, nextSansFont),
      monoFontFamily(fonts()),
      face,
      props.variant ?? "body",
    ),
  );

  return (
    <View
      testID="next-markdown"
      accessibilityLabel={props.label}
      style={props.style}
    >
      <TextView
        markdown={direct() ? source().markdown : undefined}
        document={document() ?? (direct() ? undefined : EMPTY)}
        extensions={
          direct() ? neededExtensions(EXTENSIONS, source().stands) : undefined
        }
        options={{ html: false, streaming: props.streaming }}
        selectable={props.selectable ?? true}
        links="report"
        onLinkPress={local.onLinkPress}
        renderImage={(image) => (
          <MarkdownPicture image={image} picture={local.pictureOf(image)} />
        )}
        onImagePress={({ image }) => local.openImage(image)}
        styles={styles()}
        codeBlockActions={[{ id: "copy", label: uiText("copyCode") }]}
        renderCustom={(read) => {
          const node = direct()
            ? standNode(read, untracked(source).stands)
            : read;
          if (node.name === DOC_NODES.mention) {
            const label = node.attributes?.label ?? "";
            const id = node.attributes?.id ?? "";
            const clickable = Boolean(props.onMentionPress && id);
            return (
              <View
                role={clickable ? "button" : undefined}
                accessibilityLabel={`@${label}`}
                onPress={
                  clickable ? () => props.onMentionPress?.(id) : undefined
                }
                focusVisibleStyle={clickable ? focusRing(c()) : undefined}
                style={{
                  ...row,
                  paddingHorizontal: space[4],
                  paddingVertical: space[1],
                  borderRadius: radius.sm,
                  backgroundColor: c().blueFill,
                  cursor: clickable ? "pointer" : "default",
                }}
              >
                <NextText
                  variant={props.variant === "small" ? "caption" : "small"}
                  tone="blue"
                  weight={weight.medium}
                >
                  {`@${label}`}
                </NextText>
              </View>
            );
          }
          if (node.name === DOC_NODES.file) {
            const fileName = node.attributes?.name ?? node.text ?? "";
            return (
              <View
                style={{
                  ...row,
                  gap: space[4],
                  paddingHorizontal: space[8],
                  paddingVertical: space[2],
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                }}
              >
                <KubaiIcon name="file" sm />
                <NextText variant="caption" tone="ink" mono>
                  {fileName}
                </NextText>
              </View>
            );
          }
          return <Text style={{ color: c().ink }}>{node.text ?? ""}</Text>;
        }}
      />
    </View>
  );
}
