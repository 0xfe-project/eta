import type { JSX } from "nsh";
import type {
  TextViewCodeAction,
  TextViewCodeActionEvent,
  TextViewCustomNode,
  TextViewImage,
  TextViewImageContext,
  TextViewLinkPressEvent,
  TextViewStyles,
} from "nsh/base";
import type { MarkdownBlocksSkin } from "../../app/markdown-blocks";
import type {
  CardTone,
  MarkdownBlockStateStore,
} from "../../shared/markdown-blocks";
import { Scroll, windowSize } from "nsh";
import { TextView } from "nsh/base";
import { renderSharedMarkdownBlock } from "../../app/markdown-blocks";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import {
  colors,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextIconHues,
  nextMonoFont,
  row,
} from "../../shared/theme";
import { border, radius, space } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { SegControl } from "./seg-control";
import { NextCardSkeleton } from "./skeleton";
import { NextText } from "./text";

function toneColors(tone: CardTone, c: ReturnType<ReturnType<typeof colors>>) {
  switch (tone) {
    case "positive":
      return { bg: c.greenFill, fg: "green" as const };
    case "negative":
      return { bg: c.redFill, fg: "red" as const };
    case "warning":
      return { bg: c.warningFill, fg: "warningInk" as const };
    case "info":
      return { bg: c.blueFill, fg: "blue" as const };
    default:
      return { bg: c.selected, fg: "mutedInk" as const };
  }
}

function createNextSkin(): MarkdownBlocksSkin {
  const c = colors();
  const fonts = Fonts();
  const el = () => nextElevation(c());
  const frameStyle = () => ({
    alignSelf: "stretch" as const,
    minWidth: 0,
    borderRadius: radius.lg,
    ...el().surfaceStyle,
    marginVertical: space[4],
    overflow: "hidden" as const,
  });

  return {
    testPrefix: "next",
    isPhone: () => windowSize().width < NEXT_PHONE_WIDTH,
    monoFont: () => monoFontFamily(fonts(), nextMonoFont),
    seriesPalette: () => {
      const hues = nextIconHues(el().isDark);
      return [
        c().blue,
        hues.teal,
        hues.violet,
        c().warning,
        c().green,
        c().red,
        hues.indigo,
      ];
    },
    frameStyle,
    headerBarStyle: () => ({
      ...row,
      justifyContent: "space-between",
      gap: space[8],
      paddingVertical: space[8],
      paddingHorizontal: space[12],
      borderBottomWidth: border.hair,
      borderColor: el().isDark ? el().surfaceBorder : c().border,
      backgroundColor: el().isDark ? el().card : c().canvas,
      flexWrap: "wrap",
    }),
    cardStyle: () => ({
      ...el().cardStyle,
      borderRadius: radius.lg,
    }),
    chipActiveStyle: () => el().cardStyle,
    chipIdleStyle: () => el().cardGhostStyle,
    chipHoverBg: () => el().cardHover,
    chipRadius: radius.md,
    swatchRadius: radius.sm,
    barCornerRadius: radius.sm,
    pieStrokeColor: () => el().recessed,
    tooltipBoxStyle: () => ({
      ...el().popoverStyle,
      borderRadius: radius.md,
    }),
    toneStyle: (tone) => toneColors(tone, c()),
    promptButtonStyle: () => ({
      paddingVertical: space[2],
      paddingHorizontal: space[8],
      borderRadius: radius.sm,
      backgroundColor: c().selectedSoft,
    }),
    promptButtonHoverBg: () => el().cardHover,
    promptButtonTone: "blue",
    promptIconTone: "blue",
    cardLabelUppercase: false,
    deltaRadius: radius.sm,
    buttonRadius: radius.sm,
    tabsFrameStyle: () => ({
      ...frameStyle(),
      padding: space[12],
      gap: space[12],
    }),
    tabsPanelStyle: () => ({
      paddingTop: space[4],
      borderTopWidth: border.hair,
      borderColor: el().isDark ? el().surfaceBorder : c().border,
    }),
    diffViewStyles: () => ({
      gutter: { backgroundColor: el().isDark ? el().card : c().canvas },
      lineNumber: { color: c().faint },
      lineNumberAdded: { color: c().green },
      lineNumberDeleted: { color: c().red },
      lineAdded: { backgroundColor: c().greenFill },
      lineDeleted: { backgroundColor: c().redFill },
      wordAdded: { backgroundColor: c().greenFill },
      wordDeleted: { backgroundColor: c().redFill },
      indicatorAdded: { color: c().green },
      indicatorDeleted: { color: c().red },
      separator: { backgroundColor: c().selectedSoft, color: c().muted },
      fileHeader: {
        backgroundColor: el().isDark ? el().card : c().selectedSoft,
        color: c().ink,
      },
    }),
    renderText: (p) => (
      <NextText
        variant={p.variant}
        tone={p.tone}
        weight={p.weight}
        mono={p.mono}
        tabular={p.tabular}
        lines={p.lines}
        style={p.style}
      >
        {p.children}
      </NextText>
    ),
    renderIcon: (p) => <KubaiIcon name={p.name} sm tone={p.tone} />,
    renderSkeleton: (p) => (
      <NextCardSkeleton
        label={p.label}
        count={1}
        style={{ height: p.height }}
      />
    ),
    renderTabStrip: ({ panels, activeIndex, onChange }) => (
      <Scroll horizontal scrollbar={false}>
        <SegControl
          testID="next-tabs-control"
          value={activeIndex()}
          options={panels.map((panel, index) => ({
            value: index,
            label: panel.label,
          }))}
          onChange={onChange}
        />
      </Scroll>
    ),
  };
}

/** Dispatches custom Eta Markdown UI block nodes in Next UI (Colorful). */
export function renderNextMarkdownBlock(
  node: TextViewCustomNode,
  ctx: {
    state: MarkdownBlockStateStore;
    onDraft?: (text: string) => void;
    styles: TextViewStyles;
    selectable: boolean;
    streaming?: boolean;
    onLinkPress?: (event: TextViewLinkPressEvent) => void;
    renderImage?: (
      value: TextViewImage,
      context: TextViewImageContext,
    ) => JSX.Element;
    onImagePress?: (event: { image: TextViewImage }) => void;
    codeBlockActions?: TextViewCodeAction[];
    renderCodeBlockAction?: (value: TextViewCodeAction) => JSX.Element;
    onCodeBlockAction?: (event: TextViewCodeActionEvent) => void;
    renderCustom: (node: TextViewCustomNode) => JSX.Element;
  },
): JSX.Element | undefined {
  return renderSharedMarkdownBlock(node, {
    skin: createNextSkin(),
    state: ctx.state,
    onDraft: ctx.onDraft,
    renderNestedBlocks: (blocks) => (
      <TextView
        document={{ blocks }}
        options={{ html: false, streaming: ctx.streaming }}
        selectable={ctx.selectable}
        links="report"
        onLinkPress={ctx.onLinkPress}
        renderImage={ctx.renderImage}
        onImagePress={ctx.onImagePress}
        styles={ctx.styles}
        codeBlockActions={ctx.codeBlockActions}
        renderCodeBlockAction={ctx.renderCodeBlockAction}
        onCodeBlockAction={ctx.onCodeBlockAction}
        renderCustom={ctx.renderCustom}
      />
    ),
  });
}
