import type { DocNode } from "@eta/client-contracts/composer-doc";
import type { ViewRef } from "nsh";
import type { RichNodeViewProps } from "nsh/base";
import type { EtaEditorHandle } from "../editor";
import type { TextPlugin } from "../plugin";
import { DOC_NODES, textToNodes } from "@eta/client-contracts/composer-doc";
import { Overlay, signal, Text, View } from "nsh";
import {
  chain,
  defineExtension,
  focus,
  insertContentAt,
  scrollIntoView,
} from "nsh/base";
import { uiText } from "../../../i18n";
import { Tooltip } from "../../../ui/tooltip";
import { canHover } from "../../menu";
import { SmoothScroll } from "../../smooth-scroll";
import {
  colors,
  fontFamily,
  Fonts,
  row,
  textFaces,
  textStyle,
} from "../../theme";
import { shadow, space } from "../../tokens";
import { Chip } from "../chip";
import { nodeSize } from "../positions";
import { oneStep } from "../step";

/** `selected` as Markdown quote lines (`> ...`, a blank line as `>`); `""` when it is blank. */
export function quoteMarkdown(selected: string): string {
  const text = selected.trim();
  if (!text) return "";
  return text
    .split(/\r?\n/)
    .map((line) => (line.trimEnd() ? `> ${line.trimEnd()}` : ">"))
    .join("\n");
}

/** The chip's label: the first line that has words, trimmed. */
export function quoteLabel(text: string): string {
  const line = text.split(/\r?\n/).find((part) => part.trim()) ?? "";
  return line.trim();
}

/** Quote lines with each line's trailing space dropped, so a blockquote writes `quoteMarkdown`. */
function quoteBody(text: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join("\n");
}

function isQuote(node: DocNode): boolean {
  return node.type === DOC_NODES.quote;
}

function containsQuote(node: DocNode): boolean {
  return isQuote(node) || (node.content?.some(containsQuote) ?? false);
}

/** The chip as the blocks `docToMarkdown` already writes: a quote, or plain `>` lines. */
function quoteBlocks(text: string, rich: boolean): DocNode[] {
  const body = quoteBody(text);
  if (!body) return [];
  return rich
    ? [{ type: "blockquote", content: textToNodes(body) }]
    : textToNodes(quoteMarkdown(body));
}

/** A paragraph that holds a chip, split so the chip is its own quote and the words stay words. */
function splitParagraph(node: DocNode, rich: boolean): DocNode[] {
  const content = node.content ?? [];
  if (!content.some(isQuote)) return [node];
  const out: DocNode[] = [];
  let inline: DocNode[] = [];
  const flush = () => {
    if (!inline.length) return;
    out.push({ type: DOC_NODES.paragraph, content: inline });
    inline = [];
  };
  for (const child of content) {
    if (!isQuote(child)) {
      inline.push(child);
      continue;
    }
    flush();
    out.push(...quoteBlocks(String(child.attrs?.text ?? ""), rich));
  }
  flush();
  return out;
}

function expandNodes(nodes: DocNode[], rich: boolean): DocNode[] {
  const out: DocNode[] = [];
  for (const node of nodes) {
    if (node.type === DOC_NODES.paragraph) {
      out.push(...splitParagraph(node, rich));
      continue;
    }
    if (isQuote(node)) {
      out.push(...quoteBlocks(String(node.attrs?.text ?? ""), rich));
      continue;
    }
    if (node.content && containsQuote(node))
      out.push({ ...node, content: expandNodes(node.content, rich) });
    else out.push(node);
  }
  return out;
}

/**
 * A document whose quote chips are real quotes. Rich text becomes quote blocks (written `> …`,
 * and read back as the same blocks). Plain text becomes those `>` lines directly. Without a chip
 * the same document comes back.
 */
export function expandQuotes(doc: DocNode, rich: boolean): DocNode {
  if (!containsQuote(doc)) return doc;
  return { ...doc, content: expandNodes(doc.content ?? [], rich) };
}

/** The card stops growing here and scrolls; the composer line does not. */
const quoteCardWidth = 320;
const quoteCardHeight = 240;

/** The quote, in the body face, wrapping, scrolled once it is long. */
function QuoteBody(props: { text: string }) {
  const c = colors();
  const fonts = Fonts();
  const type = textFaces();
  return (
    <SmoothScroll
      style={{ maxWidth: quoteCardWidth, maxHeight: quoteCardHeight }}
    >
      <View style={{ padding: space[12] }}>
        <Text
          style={{
            fontFamily: fontFamily(fonts().interface),
            ...textStyle(type("body")),
            color: c().ink,
          }}
        >
          {props.text}
        </Text>
      </View>
    </SmoothScroll>
  );
}

/** Desktop: the white card above the chip. The tooltip chrome is the card. */
function QuoteTip(props: { text: string }) {
  return (
    <Tooltip placement="top" align="start" style={{ padding: 0 }}>
      <QuoteBody text={props.text} />
    </Tooltip>
  );
}

/** Touch: the same card, since a tap has no tooltip. */
function QuotePanel(props: { text: string }) {
  const c = colors();
  return (
    <View
      style={{
        backgroundColor: c().canvas,
        borderWidth: 1,
        borderColor: c().border,
        boxShadow: [shadow.float],
      }}
    >
      <QuoteBody text={props.text} />
    </View>
  );
}

function QuoteView(props: RichNodeViewProps) {
  const open = signal(false);
  const anchor = signal<ViewRef | undefined>(undefined);
  const text = () => String(props.node.attrs.text ?? "");
  const label = () => quoteLabel(text());
  return (
    <>
      <View ref={(node) => anchor.set(node)} style={row}>
        <Chip
          label={label()}
          selected={props.selected}
          removeSide="start"
          removeAlways
          tooltip={canHover ? <QuoteTip text={text()} /> : undefined}
          accessibilityLabel={uiText("showQuote")}
          onPress={canHover ? undefined : () => open.set(!open())}
          removeLabel={uiText("removeQuote")}
          onRemove={() => {
            open.set(false);
            props.deleteNode();
            props.editor.focus();
          }}
        />
      </View>
      <If when={!canHover && open() && anchor()}>
        {() => (
          <Overlay anchor={anchor()!} placement="top" offset={space[8]}>
            <QuotePanel text={text()} />
          </Overlay>
        )}
      </If>
    </>
  );
}

/**
 * Quotes text from elsewhere (a part of a reply the reader selected) after the draft, as one
 * inline chip on the caret's line: its first line, a × that is always there. Hover (a tap, where
 * there is no hover) shows the whole quote in a card; nothing unfolds into the draft. What is
 * already in the draft stays as it is; blank lines at its end make way. One undo step takes the
 * chip back out. Sent, the chip is `quoteMarkdown`'s `>` lines (`expandQuotes`), not a chip.
 */
export function quote(): TextPlugin & {
  append: (selected: string) => boolean;
} {
  let editor: EtaEditorHandle | undefined;
  return {
    name: "quote",
    editor: {
      extensions: [
        defineExtension({
          name: DOC_NODES.quote,
          node: {
            group: "inline",
            inline: true,
            atom: true,
            selectable: true,
            attrs: { text: { default: "" } },
            renderText: "{text}",
            parseDOM: [
              {
                tag: "span[data-eta=quote]",
                getAttrs: { text: "data-text" },
              },
            ],
            toDOM: [
              "span",
              { "data-eta": "quote", "data-text": { attr: "text" } },
            ],
          },
          addNodeView: () => QuoteView,
        }),
      ],
      setup(handle) {
        editor = handle;
      },
    },
    append(selected) {
      const markdown = quoteMarkdown(selected);
      if (!editor || !markdown) return false;
      const blocks = editor.doc().content ?? [];
      const size = blocks.reduce((sum, block) => sum + nodeSize(block), 0);
      // Blank lines at the end of the draft make way for the chip's own line.
      let from = size;
      let kept = blocks.length;
      while (kept > 0) {
        const block = blocks[kept - 1]!;
        if (block.type !== DOC_NODES.paragraph || block.content?.length) break;
        from -= nodeSize(block);
        kept--;
      }
      const chip: DocNode = {
        type: DOC_NODES.paragraph,
        content: [{ type: DOC_NODES.quote, attrs: { text: selected.trim() } }],
      };
      const done = editor.session.run(
        oneStep(
          chain([
            insertContentAt({ from, to: size }, [chip]),
            focus("end"),
            scrollIntoView(),
          ]),
        ),
      );
      editor.focus();
      return done;
    },
  };
}
