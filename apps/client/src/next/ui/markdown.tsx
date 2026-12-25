import type { Stand } from "@eta/client-contracts/composer-markdown";
import type { ViewRef, ViewStyle } from "nsh";
import type {
  TextViewClasses,
  TextViewCodeAction,
  TextViewCodeActionEvent,
  TextViewCustomNode,
  TextViewDocument,
  TextViewInline,
  TextViewSelectionEvent,
  TextViewStyles,
} from "nsh/base";
import type { TextSelection } from "../../app/quote-selection";
import type { ShownText } from "../../shared/markdown-view";
import type { NextShownPicture } from "./markdown-pictures";
import { isPictureType } from "@eta/client-contracts";
import { DOC_NODES, lineCount } from "@eta/client-contracts/composer-doc";
import { fileSize } from "@eta/client-contracts/composer-draft";
import {
  cleanup,
  computed,
  context,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Tooltip as BaseTooltip, TextView } from "nsh/base";
import {
  selectedText,
  selectShown,
  takeShownCopies,
} from "../../app/quote-selection";
import { uiText } from "../../i18n";
import { AttachmentFiles } from "../../services/attachment-files";
import { Host } from "../../services/host";
import { MarkdownPicture, useShownLocal } from "../../services/local-files";
import { PictureModes } from "../../services/picture-mode";
import { useAttachmentPictures } from "../../services/pictures";
import {
  clampInlineChipMaxWidth,
  editorChipMaxWidth,
  LineRoom,
} from "../../shared/editor-skin-types";
import {
  formatPrShortRef,
  parsePullRequestUrl,
} from "../../shared/inbox-items";
import {
  createMarkdownBlockStateStore,
  ETA_MARKDOWN_EXTENSIONS,
} from "../../shared/markdown-blocks";
import {
  lineEnds,
  neededExtensions,
  readsDirectly,
  someInline,
  standIn,
  standNode,
  swapInline,
  viewDocument,
  viewSource,
} from "../../shared/markdown-view";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { showShare, useShareAvailable } from "../../shared/system-share";
import {
  colors,
  focusRing,
  fontFamily,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
} from "../../shared/theme";
import { border, icon, radius, space, weight } from "../../shared/tokens";
import { NextPastePreview } from "./editor-skin";
import { KubaiIcon } from "./kubai-icon";
import { renderNextMarkdownBlock } from "./markdown-blocks";
import {
  NextPictureCards,
  NextPictureChip,
  NextPictureLightbox,
} from "./markdown-pictures";
import { NextPrChip } from "./pr-chip";
import { NEXT_STRONG_WEIGHT, NEXT_TITLE_WEIGHT, NextText } from "./text";

function sameStand(a: Stand, b: Stand): boolean {
  if (a === b) return true;
  if (a.type !== b.type || a.text !== b.text) return false;
  const aAttrs = a.attrs;
  const bAttrs = b.attrs;
  if (aAttrs !== bAttrs) {
    if (!aAttrs || !bAttrs) return false;
    const keys = Object.keys(aAttrs);
    if (keys.length !== Object.keys(bAttrs).length) return false;
    for (const k of keys) {
      if (aAttrs[k] !== bAttrs[k]) return false;
    }
  }
  const aContent = a.content;
  const bContent = b.content;
  if (aContent !== bContent) {
    if (!aContent || !bContent || aContent.length !== bContent.length) {
      return false;
    }
    for (let i = 0; i < aContent.length; i++) {
      if (!sameStand(aContent[i]!, bContent[i]!)) return false;
    }
  }
  return true;
}

function sameViewSource(
  a: ReturnType<typeof viewSource>,
  b: ReturnType<typeof viewSource>,
): boolean {
  if (a.markdown !== b.markdown) return false;
  if (a.stands.length !== b.stands.length) return false;
  for (let i = 0; i < a.stands.length; i++) {
    if (!sameStand(a.stands[i]!, b.stands[i]!)) return false;
  }
  return true;
}

const EMPTY: TextViewDocument = { blocks: [] };
const pasteChipMaxWidth = 280;
const fileTooltipMaxWidth = 560;
const fileTooltipDelay = 200;
const NEXT_PICTURE = "nextPicture";
const NEXT_PR_CHIP = "nextPrChip";
const PR_URL_GLOBAL =
  /https:\/\/(?:github\.com|[\w.-]+\.ghe\.com|git\.[\w.-]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/#][^\s)>\]"'`]*)?/g;

function inlinePlainText(nodes: readonly TextViewInline[]): string {
  return nodes
    .map((child) => {
      if (child.type === "text") return child.text;
      if (child.type === "code") return child.code;
      if ("content" in child && Array.isArray(child.content)) {
        return inlinePlainText(child.content);
      }
      return "";
    })
    .join("");
}

function isBarePrLink(url: string, label: string): boolean {
  const a = url.trim().replace(/\/+$/, "");
  const b = label.trim().replace(/\/+$/, "");
  return a !== "" && a === b;
}

function splitBarePrUrls(
  text: string,
  primaryRepo?: string,
): TextViewInline[] | undefined {
  if (!text.includes("/pull/")) return undefined;
  const out: TextViewInline[] = [];
  let lastIndex = 0;
  let matched = false;
  for (const match of text.matchAll(PR_URL_GLOBAL)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const parsed = parsePullRequestUrl(raw);
    if (!parsed) continue;
    matched = true;
    if (start > lastIndex) {
      out.push({ type: "text", text: text.slice(lastIndex, start) });
    }
    out.push({
      type: "custom",
      name: NEXT_PR_CHIP,
      attributes: {
        url: parsed.url,
        repo: parsed.repo,
        number: String(parsed.number),
        label: formatPrShortRef(parsed, primaryRepo),
      },
      text: formatPrShortRef(parsed, primaryRepo),
    });
    lastIndex = start + raw.length;
  }
  if (!matched) return undefined;
  if (lastIndex < text.length) {
    out.push({ type: "text", text: text.slice(lastIndex) });
  }
  return out;
}

/** Test-only hook letting headless tests trigger `TextView`'s selection handler on a rendered `NextMarkdown`. */
export const MarkdownSelectionTestHook = context<
  | ((fire: (event: TextViewSelectionEvent) => void, text: string) => void)
  | undefined
>(undefined);

/** Expands a folded paste's text into inline text and break nodes in place. */
function asLines(text: string): TextViewInline[] {
  return text
    .split("\n")
    .flatMap((line, at): TextViewInline[] => [
      ...(at ? [{ type: "break" } as const] : []),
      ...(line ? [{ type: "text", text: line } as const] : []),
    ]);
}

const MENTION_EXT = standIn(DOC_NODES.mention);
const FILE_EXT = standIn(DOC_NODES.file);
const PASTE_EXT = standIn(DOC_NODES.paste);
const EXTENSIONS = [
  lineEnds,
  MENTION_EXT,
  FILE_EXT,
  PASTE_EXT,
  ...ETA_MARKDOWN_EXTENSIONS,
];

// design-value: Colorful Markdown body prose stays 14px across desktop (14/22, 1.57x) and phone (14/21, 1.50x)
const nextBodyProseSize = 14;
// design-value: Colorful desktop/tablet high-density prose leading (14/22 = 1.57x)
const nextDesktopBodyProseLine = 22;
// design-value: Colorful phone narrow-column prose leading (14/21 = 1.50x)
const nextPhoneBodyProseLine = 21;
// design-value: Colorful small Markdown prose stays 12/18 (1.50x) across viewports
const nextSmallProseSize = 12;
// design-value: Colorful small Markdown prose line-height (12/18 = 1.50x)
const nextSmallProseLine = 18;
// design-value: Colorful Markdown H1/H2/H3 3:1 rhythm scale (18/24, 16/21, 14/20)
const nextH1Size = 18;
// design-value: Colorful Markdown H1 tight line-height (18/24 = 1.33x)
const nextH1Line = 24;
// design-value: Colorful Markdown H2 size (16/21)
const nextH2Size = 16;
// design-value: Colorful Markdown H2 tight line-height (16/21 = 1.31x)
const nextH2Line = 21;
// design-value: Colorful Markdown H3 size (14/20)
const nextH3Size = 14;
// design-value: Colorful Markdown H3 tight line-height (14/20 = 1.43x)
const nextH3Line = 20;
// design-value: Colorful Markdown heading tracking (-0.02em H1, -0.015em H2, -0.01em H3)
const nextH1LetterSpacing = -0.02 * nextH1Size;
// design-value: Colorful Markdown H2 tracking (-0.015em at 16px)
const nextH2LetterSpacing = -0.015 * nextH2Size;
// design-value: Colorful Markdown H3 tracking (-0.01em at 14px)
const nextH3LetterSpacing = -0.01 * nextH3Size;
// design-value: 3px compact vertical item gap in Colorful Markdown lists
const nextListItemGap = 3;

// Preceding blocks carry mb-2 (8px) in TextView's non-collapsing flex_col,
// so heading top margins add the delta to reach 18/4 (H1), 16/4 (H2), 12/2 (H3), and 8px block gaps.
const NEXT_MARKDOWN_CLASSES: TextViewClasses = {
  paragraph: "mt-0 mb-2 last:mb-0",
  heading1: "mt-[10px] mb-1 first:mt-0",
  heading2: "mt-2 mb-1 first:mt-0",
  heading3: "mt-1 mb-0.5 first:mt-0",
  list: "mt-0 mb-2 last:mb-0",
  blockquote: "mt-0 mb-2 last:mb-0",
  codeBlock: "mt-0 mb-2 last:mb-0",
  table: "mt-0 mb-2 last:mb-0",
};

/** Positional Tailwind block spacing classes for Colorful Markdown (`first:` / `last:`). */
export function buildNextMarkdownClasses(): TextViewClasses {
  return NEXT_MARKDOWN_CLASSES;
}

export function buildNextMarkdownStyles(
  c: ReturnType<ReturnType<typeof colors>>,
  sans: string,
  mono: string,
  _face: ReturnType<typeof textFaces>,
  variant: "body" | "small",
  options?: { phone?: boolean; proseMaxWidth?: number },
): TextViewStyles {
  const phone = Boolean(options?.phone);
  const proseSize =
    variant === "small" ? nextSmallProseSize : nextBodyProseSize;
  const proseLine =
    variant === "small"
      ? nextSmallProseLine
      : phone
        ? nextPhoneBodyProseLine
        : nextDesktopBodyProseLine;
  const proseCap =
    options?.proseMaxWidth !== undefined
      ? { maxWidth: options.proseMaxWidth }
      : {};
  const el = nextElevation(c);

  return {
    root: {
      color: c.ink,
      fontFamily: sans,
      // design-value: Colorful adaptive Markdown prose scale (14/22 desktop, 14/21 phone, 12/18 small)
      fontSize: proseSize,
      // design-value: Colorful adaptive Markdown prose leading (14/22 desktop, 14/21 phone, 12/18 small)
      lineHeight: proseLine,
      gap: 0,
    },
    paragraph: {
      ...proseCap,
    },
    heading1: {
      ...proseCap,
      // design-value: Colorful Markdown H1 size 18px
      fontSize: nextH1Size,
      // design-value: Colorful Markdown H1 tight line-height 24px
      lineHeight: nextH1Line,
      fontWeight: NEXT_TITLE_WEIGHT,
      letterSpacing: nextH1LetterSpacing,
    },
    heading2: {
      ...proseCap,
      // design-value: Colorful Markdown H2 size 16px
      fontSize: nextH2Size,
      // design-value: Colorful Markdown H2 tight line-height 21px
      lineHeight: nextH2Line,
      fontWeight: NEXT_TITLE_WEIGHT,
      letterSpacing: nextH2LetterSpacing,
    },
    heading3: {
      ...proseCap,
      // design-value: Colorful Markdown H3 size 14px
      fontSize: nextH3Size,
      // design-value: Colorful Markdown H3 tight line-height 20px
      lineHeight: nextH3Line,
      fontWeight: NEXT_TITLE_WEIGHT,
      letterSpacing: nextH3LetterSpacing,
    },
    blockquote: {
      ...proseCap,
      borderLeftWidth: border.thick,
      borderColor: el.isDark ? el.surfaceBorder : c.border,
      paddingVertical: space[2],
      paddingLeft: space[12],
      color: c.mutedInk,
      gap: 0,
    },
    list: {
      ...proseCap,
      gap: nextListItemGap,
      paddingLeft: 0,
    },
    listItem: {
      marginVertical: 0,
      gap: 0,
    },
    listItemContent: {
      gap: nextListItemGap,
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
    },
    codeBlockCode: {
      fontFamily: mono,
      // design-value: Colorful Markdown code block size 12px
      fontSize: nextSmallProseSize,
      // design-value: Colorful Markdown code block line-height 18px
      lineHeight: nextSmallProseLine,
      color: c.ink,
    },
    rule: {
      borderTopWidth: 1,
      borderColor: c.border,
      marginVertical: space[8],
    },
    strong: {
      fontWeight: NEXT_STRONG_WEIGHT,
    },
    emphasis: {
      fontStyle: "italic",
    },
    strikethrough: {
      textDecorationLine: "line-through",
    },
    code: {
      fontFamily: mono,
      // design-value: Colorful Markdown inline code size 12px
      fontSize: nextSmallProseSize,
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
      fontWeight: NEXT_STRONG_WEIGHT,
      borderRightColor: c.border,
      borderBottomColor: c.border,
    },
  };
}

/** Code block action handlers for Next UI `TextView`s: built-in Copy plus Share when available. */
export function useNextCodeBlockActions(
  fallbackAnchor?: () => ViewRef | undefined,
) {
  const canShare = useShareAvailable();
  let activeShareRef: ViewRef | undefined;
  let firstShareRef: ViewRef | undefined;
  const actions = (): TextViewCodeAction[] =>
    canShare()
      ? [
          { id: "copy", label: uiText("copyCode") },
          { id: "share", label: uiText("shareCode") },
        ]
      : [{ id: "copy", label: uiText("copyCode") }];
  const renderAction = (action: TextViewCodeAction) => {
    if (action.id !== "share") {
      return <NextText variant="caption">{action.label ?? action.id}</NextText>;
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
        <KubaiIcon name="share" sm tone="mutedInk" />
      </View>
    );
  };
  const onAction = ({ id, code }: TextViewCodeActionEvent) => {
    if (id !== "share" || !code.code.trim()) return;
    void showShare({
      title: code.language || undefined,
      text: code.code,
      anchor: activeShareRef ?? firstShareRef ?? fallbackAnchor?.(),
    }).catch(() => undefined);
  };
  return { actions, renderAction, onAction };
}

function NextFileTooltip(props: { name: string }) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <BaseTooltip
      delay={fileTooltipDelay}
      placement="top"
      align="start"
      offset={space[4]}
      margin={space[8]}
      style={{
        ...el().popoverStyle,
        borderRadius: radius.md,
        borderWidth: border.hair,
        borderColor: el().isDark ? el().popoverBorder : c().border,
        paddingHorizontal: space[8],
        paddingVertical: space[4],
        maxWidth: Math.max(
          0,
          Math.min(fileTooltipMaxWidth, windowSize().width - space[16]),
        ),
        overflow: "hidden",
        pointerEvents: "none",
      }}
    >
      <View
        testID="next-file-tooltip"
        style={{ minWidth: 0, pointerEvents: "none" }}
      >
        <NextText variant="caption" tone="ink" mono>
          {props.name}
        </NextText>
      </View>
    </BaseTooltip>
  );
}

/**
 * Rich Markdown & inline-block renderer for `src/next/` backed by `nsh/base` `TextView`
 * and pure helpers in `src/shared/markdown-view.ts`.
 */
export function NextMarkdown(props: {
  text: ShownText;
  label?: string;
  variant?: "body" | "small";
  mono?: boolean;
  streaming?: boolean;
  selectable?: boolean;
  onMentionPress?: (agentId: string) => void;
  onDraft?: (text: string) => void;
  onSelectionChange?: (event: TextSelection) => void;
  primaryRepo?: string;
  proseMaxWidth?: number;
  style?: ViewStyle;
}) {
  const c = colors();
  const fonts = Fonts();
  const face = textFaces();
  const local = useShownLocal();
  const pictureModes = PictureModes();
  const expandedPictures = () => pictureModes.mode() === "expanded";
  const host = Host();
  const attachmentFiles = AttachmentFiles();
  const ofFile = host ? useAttachmentPictures() : undefined;
  const openedPicture = signal<number | undefined>(undefined);
  const openedPastes = signal<ReadonlySet<string>>(new Set());
  const blockState = createMarkdownBlockStateStore();
  const knownPictures = new Map<string, NextShownPicture>();
  const inheritedRoom = LineRoom();
  const ownWidth = signal(0);
  const lineRoom = () => (inheritedRoom() > 0 ? inheritedRoom() : ownWidth());
  const chipMax = () => clampInlineChipMaxWidth(lineRoom(), editorChipMaxWidth);
  const chipWidths = new Map<symbol, number>();
  const maxChipWidth = signal(0);
  function recomputeMaxChipWidth() {
    let max = 0;
    for (const w of chipWidths.values()) {
      if (w > max) max = w;
    }
    if (maxChipWidth() !== max) maxChipWidth.set(max);
  }
  function trackChipWidth() {
    const key = Symbol("next-inline-chip");
    cleanup(() => {
      if (chipWidths.delete(key)) recomputeMaxChipWidth();
    });
    return (width: number) => {
      const prev = chipWidths.get(key);
      if (prev === width) return;
      chipWidths.set(key, width);
      recomputeMaxChipWidth();
    };
  }
  let rootRef: ViewRef | undefined;
  const codeActions = useNextCodeBlockActions(() => rootRef);

  function pictureOf(node: TextViewInline): NextShownPicture | undefined {
    if (node.type === "image") {
      const key = `image:${node.src}`;
      let picture = knownPictures.get(key);
      if (!picture) {
        const onMachine = local.pictureOf(node);
        if (onMachine) {
          knownPictures.set(key, onMachine);
          knownPictures.set(onMachine.key, onMachine);
          return onMachine;
        }
      }
      if (!picture) {
        const name = node.alt || node.title || uiText("pictureUnnamed");
        const src = node.src;
        picture = {
          key,
          name,
          caption: name,
          src: () => src,
          failed: () => false,
          load: () => {},
        };
        knownPictures.set(key, picture);
      }
      return picture;
    }
    if (node.type !== "custom" || node.name !== DOC_NODES.file) {
      return undefined;
    }
    const attrs = node.attributes ?? {};
    if (!isPictureType(attrs.contentType)) return undefined;
    const key = attrs.id ?? "";
    let picture = knownPictures.get(key);
    if (!picture) {
      const named = {
        id: key,
        name: attrs.name ?? "",
        size: Number(attrs.size ?? 0),
      };
      picture = {
        key,
        name: named.name,
        src: () => undefined,
        failed: () => false,
        load: () => {},
        ...ofFile?.(named),
        caption: `${named.name} · ${fileSize(named.size)}`,
      };
      knownPictures.set(key, picture);
    }
    return picture;
  }

  const source = computed(() => viewSource(props.text), {
    equals: sameViewSource,
  });
  const hasPictures = computed(() => {
    const current = source();
    return (
      current.markdown.includes("![") ||
      current.stands.some(
        (stand) =>
          stand.type === DOC_NODES.file &&
          isPictureType(String(stand.attrs?.contentType ?? "")),
      )
    );
  });
  const hasPrLinks = computed(() => source().markdown.includes("/pull/"));
  const direct = computed(() => {
    const current = source();
    return (
      !hasPictures() &&
      !hasPrLinks() &&
      openedPastes().size === 0 &&
      readsDirectly(current.markdown, current.stands)
    );
  });
  const parsedDocument = computed(() => {
    if (direct()) return undefined;
    const { markdown, stands } = source();
    return viewDocument(
      TextView.parse(markdown, { html: false, streaming: props.streaming }, [
        lineEnds,
        ...neededExtensions(EXTENSIONS, stands, markdown),
      ]),
      stands,
    );
  });
  const pictures = computed<NextShownPicture[]>(() => {
    const doc = parsedDocument();
    if (!doc) return [];
    const out: NextShownPicture[] = [];
    someInline(doc, (node) => {
      const picture = pictureOf(node);
      if (picture && !out.includes(picture)) out.push(picture);
    });
    return out;
  });
  const document = computed(() => {
    const doc = parsedDocument();
    if (!doc) return undefined;
    const opened = openedPastes();
    const hasPics = pictures().length > 0;
    const expanded = expandedPictures();
    const hasPrs = hasPrLinks();
    if (!hasPics && !hasPrs && opened.size === 0) return doc;
    return swapInline(doc, (node) => {
      if (hasPics) {
        const picture = pictureOf(node);
        if (picture) {
          return expanded
            ? []
            : [
                {
                  type: "custom",
                  name: NEXT_PICTURE,
                  attributes: { key: picture.key },
                  text: picture.name,
                },
              ];
        }
      }
      if (hasPrs && node.type === "link") {
        const label = inlinePlainText(node.content);
        if (isBarePrLink(node.url, label)) {
          const parsed = parsePullRequestUrl(node.url);
          if (parsed) {
            const shortRef = formatPrShortRef(parsed, props.primaryRepo);
            return [
              {
                type: "custom",
                name: NEXT_PR_CHIP,
                attributes: {
                  url: parsed.url,
                  repo: parsed.repo,
                  number: String(parsed.number),
                  label: shortRef,
                },
                text: shortRef,
              },
            ];
          }
        }
      }
      if (hasPrs && node.type === "text") {
        const replaced = splitBarePrUrls(node.text, props.primaryRepo);
        if (replaced) return replaced;
      }
      if (
        opened.size > 0 &&
        node.type === "custom" &&
        node.name === DOC_NODES.paste &&
        opened.has(node.attributes?.id ?? "")
      ) {
        return asLines(node.text ?? "");
      }
      return undefined;
    });
  });
  const openPicture = (key: string) => {
    const at = pictures().findIndex((picture) => picture.key === key);
    if (at >= 0) openedPicture.set(at);
  };

  function readSelection(text: string) {
    const { markdown, stands } = source();
    const whole = direct()
      ? viewDocument(
          TextView.parse(
            markdown,
            { html: false },
            neededExtensions(EXTENSIONS, stands, markdown),
          ),
          stands,
        )
      : (document() ?? parsedDocument() ?? EMPTY);
    return selectedText(text, whole) ?? text;
  }

  const self = {};
  takeShownCopies(self);
  const handleSelectionChange = (event: TextViewSelectionEvent) => {
    const read = () => untracked(() => readSelection(event.text));
    selectShown(self, event.text, read);
    props.onSelectionChange?.({ ...event, read });
  };
  const selectionHook = MarkdownSelectionTestHook();
  if (selectionHook) selectionHook(handleSelectionChange, props.text.text);

  const styles = computed(() =>
    buildNextMarkdownStyles(
      c(),
      props.mono
        ? monoFontFamily(fonts(), nextMonoFont)
        : fontFamily(fonts().interface, nextSansFont),
      monoFontFamily(fonts(), nextMonoFont),
      face,
      props.variant ?? "body",
      {
        phone: windowSize().width < NEXT_PHONE_WIDTH,
        proseMaxWidth: props.proseMaxWidth,
      },
    ),
  );
  const markdownClasses = buildNextMarkdownClasses();

  const hasTextBody = () => direct() || (document()?.blocks.length ?? 0) > 0;

  const renderCustomNode = (read: TextViewCustomNode) => {
    const node = direct() ? standNode(read, untracked(source).stands) : read;
    const blockView = renderNextMarkdownBlock(node, {
      state: blockState,
      onDraft: props.onDraft,
      classes: markdownClasses,
      styles: styles(),
      selectable: props.selectable ?? true,
      streaming: props.streaming,
      onLinkPress: local.onLinkPress,
      renderImage: (image) => (
        <MarkdownPicture image={image} picture={local.pictureOf(image)} />
      ),
      onImagePress: ({ image }) => local.openImage(image),
      codeBlockActions: codeActions.actions(),
      renderCodeBlockAction: codeActions.renderAction,
      onCodeBlockAction: codeActions.onAction,
      renderCustom: renderCustomNode,
    });
    if (blockView) return blockView;
    if (node.name === DOC_NODES.mention) {
      const label = node.attributes?.label ?? "";
      const id = node.attributes?.id ?? "";
      const clickable = Boolean(props.onMentionPress && id);
      const reportWidth = trackChipWidth();
      return (
        <View
          role={clickable ? "button" : undefined}
          accessibilityLabel={`@${label}`}
          onLayout={({ bounds }) => reportWidth(bounds.size.width)}
          onPress={clickable ? () => props.onMentionPress?.(id) : undefined}
          focusVisibleStyle={clickable ? focusRing(c(), "inset") : undefined}
          style={{
            ...row,
            maxWidth: chipMax(),
            minWidth: 0,
            overflow: "hidden",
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
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {`@${label}`}
          </NextText>
        </View>
      );
    }
    if (node.name === NEXT_PR_CHIP) {
      const url = node.attributes?.url ?? "";
      const repo = node.attributes?.repo ?? "";
      const number = Number(node.attributes?.number ?? 0);
      const fallbackLabel =
        node.attributes?.label ?? (number > 0 ? `#${number}` : url);
      return (
        <NextPrChip
          url={url}
          repo={repo}
          number={Number.isSafeInteger(number) && number > 0 ? number : 0}
          fallbackLabel={fallbackLabel}
          onWidth={trackChipWidth()}
        />
      );
    }
    if (node.name === NEXT_PICTURE) {
      const picture = knownPictures.get(node.attributes?.key ?? "");
      return picture ? (
        <NextPictureChip
          picture={picture}
          onOpen={() => openPicture(picture.key)}
          onWidth={trackChipWidth()}
        />
      ) : (
        <Text style={{ color: c().ink }}>{node.text ?? ""}</Text>
      );
    }
    if (node.name === DOC_NODES.file) {
      const file = {
        id: node.attributes?.id ?? "",
        name: node.attributes?.name ?? node.text ?? "",
        contentType: node.attributes?.contentType ?? "",
        size: Number(node.attributes?.size ?? 0),
      };
      const clickable = Boolean(attachmentFiles && file.id);
      const saving = () =>
        Boolean(file.id && attachmentFiles?.busy() === file.id);
      const reportWidth = trackChipWidth();
      let fileChipRef: ViewRef | undefined;
      return (
        <View
          ref={(node) => {
            fileChipRef = node;
          }}
          testID="next-file-chip"
          role={clickable ? "button" : undefined}
          tooltip={file.name ? <NextFileTooltip name={file.name} /> : undefined}
          accessibilityLabel={
            file.size > 0
              ? uiText("saveFile", {
                  name: file.name,
                  size: fileSize(file.size),
                })
              : file.name
          }
          accessibilityState={clickable ? { busy: saving() } : undefined}
          onLayout={({ bounds }) => reportWidth(bounds.size.width)}
          onPress={
            clickable
              ? () => void attachmentFiles!.save(file, fileChipRef)
              : undefined
          }
          hoverStyle={
            clickable
              ? { backgroundColor: nextElevation(c()).cardHover }
              : undefined
          }
          focusVisibleStyle={clickable ? focusRing(c(), "inset") : undefined}
          style={{
            ...row,
            gap: space[4],
            maxWidth: chipMax(),
            minWidth: 0,
            overflow: "hidden",
            paddingHorizontal: space[8],
            paddingVertical: space[2],
            borderRadius: radius.sm,
            backgroundColor: c().selected,
            cursor: clickable ? "pointer" : "default",
          }}
        >
          <KubaiIcon name="file" sm />
          <NextText
            variant="caption"
            tone="ink"
            mono
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {file.name}
          </NextText>
          <If when={saving() || file.size > 0}>
            <NextText
              variant="caption"
              tone="muted"
              tabular
              lines={1}
              style={{ flexShrink: 0 }}
            >
              {saving() ? uiText("saving") : fileSize(file.size)}
            </NextText>
          </If>
        </View>
      );
    }
    if (node.name === DOC_NODES.paste) {
      const text = node.text ?? "";
      const count = lineCount(text);
      const id = node.attributes?.id ?? "";
      const reportWidth = trackChipWidth();
      return (
        <View
          testID="next-paste-chip"
          role="button"
          tooltip={<NextPastePreview text={text} />}
          accessibilityLabel={uiText("unfoldPaste", { count })}
          onLayout={({ bounds }) => reportWidth(bounds.size.width)}
          onPress={() => openedPastes.set(new Set([...openedPastes(), id]))}
          hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            gap: space[4],
            maxWidth: clampInlineChipMaxWidth(lineRoom(), pasteChipMaxWidth),
            minWidth: 0,
            overflow: "hidden",
            paddingHorizontal: space[8],
            paddingVertical: space[2],
            borderRadius: radius.sm,
            borderWidth: border.hair,
            borderColor: c().border,
            backgroundColor: c().selected,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="file" sm tone="muted" />
          <NextText
            variant="caption"
            tone="muted"
            lines={1}
            style={{ flexShrink: 0 }}
          >
            {uiText("pastedKind")}
          </NextText>
          <NextText
            variant="caption"
            tone="faint"
            lines={1}
            style={{ flexShrink: 0 }}
          >
            ·
          </NextText>
          <NextText
            variant="caption"
            tone="ink"
            weight={weight.strong}
            tabular
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {uiText("pastedLines", { count })}
          </NextText>
        </View>
      );
    }
    return <Text style={{ color: c().ink }}>{node.text ?? ""}</Text>;
  };

  return (
    <View
      ref={(node) => {
        rootRef = node;
      }}
      testID="next-markdown"
      accessibilityLabel={props.label}
      onLayout={({ bounds }) => ownWidth.set(bounds.size.width)}
      style={{
        minWidth:
          inheritedRoom() > 0 && maxChipWidth() > 0
            ? Math.min(maxChipWidth(), chipMax())
            : 0,
        ...props.style,
      }}
    >
      <LineRoom.Provider value={lineRoom}>
        <If when={hasTextBody()}>
          <TextView
            markdown={direct() ? source().markdown : undefined}
            document={document() ?? (direct() ? undefined : EMPTY)}
            extensions={
              direct()
                ? neededExtensions(
                    EXTENSIONS,
                    source().stands,
                    source().markdown,
                  )
                : undefined
            }
            options={{ html: false, streaming: props.streaming }}
            selectable={props.selectable ?? true}
            onSelectionChange={handleSelectionChange}
            links="report"
            onLinkPress={local.onLinkPress}
            renderImage={(image) => (
              <MarkdownPicture image={image} picture={local.pictureOf(image)} />
            )}
            onImagePress={({ image }) => local.openImage(image)}
            classes={markdownClasses}
            styles={styles()}
            codeBlockActions={codeActions.actions()}
            renderCodeBlockAction={codeActions.renderAction}
            onCodeBlockAction={codeActions.onAction}
            renderCustom={renderCustomNode}
          />
        </If>
        <If when={pictures().length > 0}>
          <If when={expandedPictures()}>
            <NextPictureCards
              pictures={pictures()}
              onOpen={openPicture}
              flush={!hasTextBody()}
            />
          </If>
          <NextPictureLightbox
            pictures={pictures}
            index={openedPicture}
            onIndex={openedPicture.set}
          />
        </If>
      </LineRoom.Provider>
    </View>
  );
}
