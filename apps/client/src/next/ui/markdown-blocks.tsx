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
import { Scroll, View, windowSize } from "nsh";
import { TextView } from "nsh/base";
import { renderSharedMarkdownBlock } from "../../app/markdown-blocks";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { mixHex } from "../../shared/palettes";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextIconHues,
  nextMonoFont,
  row,
} from "../../shared/theme";
import { border, control, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextCardSkeleton } from "./skeleton";
import { NextChromeText, NextText } from "./text";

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
    overflow: "hidden" as const,
  });
  const diffFrameStyle = () => ({
    alignSelf: "stretch" as const,
    minWidth: 0,
    borderRadius: radius.lg,
    backgroundColor: el().isDark ? el().recessed : c().canvas,
    borderWidth: border.hair,
    borderColor: el().isDark ? el().surfaceBorder : c().border,
    overflow: "hidden" as const,
  });

  return {
    testPrefix: "next",
    isPhone: () => windowSize().width < NEXT_PHONE_WIDTH,
    monoFont: () => monoFontFamily(fonts(), nextMonoFont),
    seriesPalette: () => {
      const hues = nextIconHues(el().isDark);
      if (el().isDark) {
        return [
          mixHex(c().blue, el().card, 0.82),
          mixHex(hues.teal, el().card, 0.78),
          mixHex(hues.indigo, el().card, 0.8),
          mixHex(c().warning, el().card, 0.8),
          mixHex(c().red, el().card, 0.76),
          mixHex(hues.violet, el().card, 0.76),
        ];
      }
      return [
        mixHex(c().blue, hues.slate, 0.72),
        mixHex(hues.teal, c().canvas, 0.78),
        mixHex(hues.indigo, c().canvas, 0.76),
        mixHex(c().warning, c().canvas, 0.8),
        mixHex(c().red, c().canvas, 0.72),
        mixHex(hues.violet, c().canvas, 0.72),
      ];
    },
    frameStyle,
    diffFrameStyle,
    headerBarStyle: () => ({
      ...row,
      justifyContent: "space-between",
      gap: space[8],
      paddingVertical: space[8],
      paddingHorizontal: space[12],
      borderBottomWidth: border.hair,
      borderColor: el().isDark ? el().surfaceBorder : c().border,
      backgroundColor: el().isDark ? el().card : c().surface,
      flexWrap: "wrap",
    }),
    cardStyle: () =>
      el().isDark
        ? { ...el().cardStyle, borderRadius: radius.lg }
        : { ...el().surfaceStyle, borderRadius: radius.lg },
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
      alignSelf: "stretch",
      minWidth: 0,
      gap: space[12],
    }),
    tabsPanelStyle: () => ({
      minWidth: 0,
    }),
    diffViewStyles: () => ({
      gutter: { backgroundColor: el().isDark ? el().recessed : c().canvas },
      lineNumber: { color: c().faint },
      lineNumberAdded: { color: c().green },
      lineNumberDeleted: { color: c().red },
      lineAdded: { backgroundColor: c().greenFill },
      lineDeleted: { backgroundColor: c().redFill },
      wordAdded: { backgroundColor: c().greenFill },
      wordDeleted: { backgroundColor: c().redFill },
      indicatorAdded: { color: c().green },
      indicatorDeleted: { color: c().red },
      separator: {
        backgroundColor: el().isDark ? el().card : c().surface,
        color: c().muted,
      },
      fileHeader: {
        backgroundColor: el().isDark ? el().card : c().surface,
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
        <View
          testID="next-tabs-control"
          role="tablist"
          style={{
            ...row,
            minWidth: "100%",
            gap: space[4],
            borderBottomWidth: border.hair,
            borderColor: el().isDark ? el().surfaceBorder : c().border,
          }}
        >
          <Each of={panels} key={(panel, index) => `${index}:${panel.label}`}>
            {(panel, index) => {
              const selected = () => activeIndex() === index();
              return (
                <View
                  testID={`next-tab-${index()}`}
                  role="tab"
                  accessibilityLabel={panel().label}
                  accessibilityState={{ selected: selected() }}
                  onPress={() => onChange(index())}
                  hoverStyle={
                    canHover && !selected()
                      ? { backgroundColor: c().selectedSoft }
                      : undefined
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.lg,
                    paddingHorizontal: space[12],
                    borderTopLeftRadius: radius.md,
                    borderTopRightRadius: radius.md,
                    borderBottomWidth: border.thick,
                    borderColor: selected() ? c().ink : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="small"
                      tone={selected() ? "ink" : "muted"}
                      weight={selected() ? weight.strong : weight.medium}
                      lines={1}
                    >
                      {panel().label}
                    </NextText>
                  </NextChromeText>
                </View>
              );
            }}
          </Each>
        </View>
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
