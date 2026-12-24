import type { JSX } from "nsh";
import type { TextViewBlock, TextViewCustomNode } from "nsh/base";
import type { MarkdownBlocksSkin } from "../../../app/markdown-blocks";
import type {
  CardTone,
  MarkdownBlockStateStore,
} from "../../../shared/markdown-blocks";
import type { TextPlugin } from "../plugin";
import { Scroll, View, windowSize } from "nsh";
import { renderSharedMarkdownBlock } from "../../../app/markdown-blocks";
import {
  createMarkdownBlockStateStore,
  ETA_BLOCK_NAMES,
  ETA_MARKDOWN_EXTENSIONS,
} from "../../../shared/markdown-blocks";
import { mixHex } from "../../../shared/palettes";
import { ChromeText, Icon, Label } from "../../../ui/text";
import { SkeletonBar } from "../../loading-skeleton";
import { canHover } from "../../menu";
import {
  colors,
  focusRing,
  Fonts,
  monoFontFamily,
  row,
  Screen,
} from "../../theme";
import { border, control, icon, shadow, space, weight } from "../../tokens";

const phoneBreakpoint = 600;

function legacyToneStyle(
  tone: CardTone,
  c: ReturnType<ReturnType<typeof colors>>,
) {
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
      return { bg: c.selected, fg: "muted" as const };
  }
}

function createLegacySkin(): MarkdownBlocksSkin {
  const c = colors();
  const fonts = Fonts();
  const screen = Screen();
  const frameStyle = () => ({
    alignSelf: "stretch" as const,
    minWidth: 0,
    borderWidth: border.hair,
    borderColor: c().border,
    borderRadius: 0,
    backgroundColor: c().canvas,
  });

  return {
    testPrefix: "legacy",
    isPhone: () => screen() === "phone" || windowSize().width < phoneBreakpoint,
    monoFont: () => monoFontFamily(fonts()),
    seriesPalette: () => [
      mixHex(c().ink, c().canvas, 0.74),
      mixHex(c().blue, c().muted, 0.45),
      mixHex(c().ink, c().canvas, 0.36),
      mixHex(c().green, c().muted, 0.45),
      mixHex(c().warning, c().muted, 0.48),
      mixHex(c().red, c().muted, 0.45),
    ],
    frameStyle,
    diffFrameStyle: frameStyle,
    headerBarStyle: () => ({
      ...row,
      justifyContent: "space-between",
      gap: space[8],
      paddingVertical: space[8],
      paddingHorizontal: space[12],
      borderBottomWidth: border.hair,
      borderColor: c().border,
      backgroundColor: c().surface,
      flexWrap: "wrap",
    }),
    cardStyle: () => ({
      borderWidth: border.hair,
      borderColor: c().border,
      borderRadius: 0,
      backgroundColor: c().canvas,
    }),
    chipActiveStyle: () => ({
      borderWidth: border.hair,
      borderColor: c().strong,
      backgroundColor: c().canvas,
    }),
    chipIdleStyle: () => ({
      borderWidth: border.hair,
      borderColor: c().border,
      backgroundColor: c().surface,
    }),
    chipHoverBg: () => c().selected,
    chipRadius: 0,
    swatchRadius: 0,
    barCornerRadius: 0,
    pieStrokeColor: () => c().canvas,
    tooltipBoxStyle: () => ({
      backgroundColor: c().canvas,
      borderWidth: border.hair,
      borderColor: c().border,
      borderRadius: 0,
      boxShadow: [shadow.popover],
    }),
    toneStyle: (tone) => legacyToneStyle(tone, c()),
    promptButtonStyle: () => ({
      height: control.sm,
      paddingHorizontal: space[8],
      borderWidth: border.hair,
      borderColor: c().strong,
      backgroundColor: c().canvas,
    }),
    promptButtonHoverBg: () => c().selected,
    promptButtonTone: "ink",
    promptIconTone: "muted",
    cardLabelUppercase: false,
    deltaRadius: 0,
    buttonRadius: 0,
    tabsFrameStyle: () => ({
      alignSelf: "stretch",
      minWidth: 0,
      gap: space[12],
    }),
    tabsPanelStyle: () => ({ minWidth: 0 }),
    diffViewStyles: () => ({
      gutter: { backgroundColor: c().canvas },
      lineNumber: { color: c().faint },
      lineNumberAdded: { color: c().green },
      lineNumberDeleted: { color: c().red },
      lineAdded: { backgroundColor: c().greenFill },
      lineDeleted: { backgroundColor: c().redFill },
      wordAdded: { backgroundColor: c().greenFill },
      wordDeleted: { backgroundColor: c().redFill },
      indicatorAdded: { color: c().green },
      indicatorDeleted: { color: c().red },
      separator: { backgroundColor: c().surface, color: c().muted },
      fileHeader: { backgroundColor: c().surface, color: c().ink },
    }),
    renderText: (p) => (
      <Label
        variant={p.variant}
        tone={p.tone}
        weight={p.weight}
        mono={p.mono}
        tabular={p.tabular}
        lines={p.lines}
        tracking={p.trackingCaps ? "caps" : undefined}
        style={p.style}
      >
        {p.children}
      </Label>
    ),
    renderIcon: (p) => <Icon name={p.name} size={icon.sm} tone={p.tone} />,
    renderSkeleton: (p) => <SkeletonBar width="100%" height={p.height} />,
    renderTabStrip: ({ panels, activeIndex, onChange }) => (
      <Scroll horizontal scrollbar={false}>
        <View
          testID="legacy-tabs-control"
          role="tablist"
          style={{
            ...row,
            minWidth: "100%",
            gap: space[16],
            borderBottomWidth: border.hair,
            borderColor: c().border,
          }}
        >
          <Each of={panels} key={(panel, index) => `${index}:${panel.label}`}>
            {(panel, index) => {
              const selected = () => activeIndex() === index();
              return (
                <View
                  testID={`legacy-tab-${index()}`}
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
                    paddingHorizontal: space[4],
                    borderBottomWidth: border.thick,
                    borderColor: selected() ? c().ink : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <ChromeText>
                    <Label
                      variant="small"
                      tone={selected() ? "ink" : "muted"}
                      weight={selected() ? weight.strong : weight.regular}
                    >
                      {panel().label}
                    </Label>
                  </ChromeText>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
    ),
  };
}

/** Dispatches custom Eta Markdown UI block nodes in Minimalist Legacy UI. */
export function renderLegacyMarkdownCustomBlock(
  node: TextViewCustomNode,
  ctx: {
    state: MarkdownBlockStateStore;
    onDraft?: (text: string) => void;
    renderNestedBlocks: (blocks: TextViewBlock[]) => JSX.Element;
  },
): JSX.Element | undefined {
  return renderSharedMarkdownBlock(node, {
    skin: createLegacySkin(),
    state: ctx.state,
    onDraft: ctx.onDraft,
    renderNestedBlocks: ctx.renderNestedBlocks,
  });
}

/** `TextPlugin` wiring `plot`, `diff`, `metrics`/`cards`, and `:::tabs` into Legacy `createTextSystem`. */
export function markdownBlocks(): TextPlugin {
  return {
    name: "markdownBlocks",
    view: {
      extensions: [...ETA_MARKDOWN_EXTENSIONS],
      shown(view) {
        const state = createMarkdownBlockStateStore();
        const draw = (node: TextViewCustomNode) =>
          renderLegacyMarkdownCustomBlock(node, {
            state,
            onDraft: view.onDraft,
            renderNestedBlocks: (blocks) =>
              view.renderNestedBlocks?.(blocks) ?? <View />,
          }) ?? <View />;
        return {
          renderCustom: {
            [ETA_BLOCK_NAMES.plot]: draw,
            [ETA_BLOCK_NAMES.diff]: draw,
            [ETA_BLOCK_NAMES.metrics]: draw,
            [ETA_BLOCK_NAMES.cards]: draw,
            [ETA_BLOCK_NAMES.tabs]: draw,
            [ETA_BLOCK_NAMES.tab]: draw,
          },
        };
      },
    },
  };
}
