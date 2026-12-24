import type { Theme, UiVersion } from "../../shared/appearance-types";
import { colorScheme, View } from "nsh";
import {
  ChromeText,
  colors,
  focusRing,
  Icon,
  Label,
  palette,
  row,
} from "../../components";
import { icon, radius, space, weight } from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { nextShadowFor } from "../../shared/theme";

// design-value: mini preview frame dimensions for side-by-side onboarding style comparison
const previewHeight = 148;
// design-value: mini sidebar width inside the onboarding preview card
const previewSidebarWidth = 68;
// design-value: mini avatar size inside the colorful preview mockup
const previewAvatarSize = 14;
// design-value: mini skeleton line height inside the onboarding preview mockup
const previewBarHeight = 6;
// design-value: mini composer height inside the onboarding preview mockup
const previewComposerHeight = 22;
// design-value: mini pill height inside the onboarding preview mockup
const previewPillHeight = 10;
// design-value: mini badge dot size inside the onboarding preview mockup
const previewDotSize = 6;
// design-value: proportional skeleton bar widths in the mini onboarding style previews
const previewBarWide = "85%";
// design-value: proportional skeleton bar widths in the mini onboarding style previews
const previewBarMedium = "70%";
// design-value: proportional skeleton bar widths in the mini onboarding style previews
const previewBarShort = "60%";
// design-value: proportional skeleton bar widths in the mini onboarding style previews
const previewBarLineLong = "88%";
// design-value: proportional skeleton bar widths in the mini onboarding style previews
const previewBarLineShort = "64%";

function PreviewAvatar(props: { bg: string; dot: string }) {
  return (
    <View
      style={{
        width: previewAvatarSize,
        height: previewAvatarSize,
        borderRadius: radius.pill,
        backgroundColor: props.bg,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: previewDotSize,
          height: previewDotSize,
          borderRadius: radius.pill,
          backgroundColor: props.dot,
        }}
      />
    </View>
  );
}

function resolvedMode(theme: Theme): "light" | "dark" {
  if (theme === "light" || theme === "dark") return theme;
  return colorScheme();
}

/** Mini window preview illustrating the Colorful interface aesthetic. */
function ColorfulPreview(props: { mode: "light" | "dark" }) {
  const p = () => palette(props.mode);
  const shadowSet = () => nextShadowFor(p());

  return (
    <View
      testID="onboarding-preview-colorful"
      style={{
        ...row,
        alignItems: "stretch",
        height: previewHeight,
        borderRadius: radius.lg,
        overflow: "hidden",
        backgroundColor: p().canvas,
        borderWidth: 1,
        borderColor: p().border,
      }}
    >
      {/* Tonal sidebar */}
      <View
        style={{
          width: previewSidebarWidth,
          backgroundColor: p().surface,
          padding: space[8],
          gap: space[8],
          flexShrink: 0,
        }}
      >
        <View
          style={{
            ...row,
            gap: space[4],
            padding: space[4],
            borderRadius: radius.md,
            backgroundColor: p().canvas,
            boxShadow: [...shadowSet().btn],
          }}
        >
          <PreviewAvatar bg={p().greenFill} dot={p().green} />
          <View
            style={{
              flex: 1,
              height: previewBarHeight,
              borderRadius: radius.pill,
              backgroundColor: p().ink,
            }}
          />
        </View>
        <View style={{ gap: space[4] }}>
          <View
            style={{
              ...row,
              gap: space[4],
              paddingHorizontal: space[4],
              paddingVertical: space[2],
              borderRadius: radius.sm,
              backgroundColor: p().canvas,
              boxShadow: [...shadowSet().btn],
            }}
          >
            <View
              style={{
                width: previewDotSize,
                height: previewDotSize,
                borderRadius: radius.pill,
                backgroundColor: p().blue,
              }}
            />
            <View
              style={{
                flex: 1,
                height: previewBarHeight,
                borderRadius: radius.pill,
                backgroundColor: p().mutedInk,
              }}
            />
          </View>
          <View
            style={{
              ...row,
              gap: space[4],
              paddingHorizontal: space[4],
              paddingVertical: space[2],
            }}
          >
            <View
              style={{
                width: previewDotSize,
                height: previewDotSize,
                borderRadius: radius.pill,
                backgroundColor: p().green,
              }}
            />
            <View
              style={{
                flex: 1,
                height: previewBarHeight,
                borderRadius: radius.pill,
                backgroundColor: p().faint,
              }}
            />
          </View>
        </View>
      </View>

      {/* Main chat canvas */}
      <View
        style={{
          flex: 1,
          padding: space[8],
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ gap: space[8] }}>
          <View
            style={{ ...row, justifyContent: "space-between", gap: space[4] }}
          >
            <View
              style={{
                width: space[40],
                height: previewBarHeight,
                borderRadius: radius.pill,
                backgroundColor: p().ink,
              }}
            />
            <View
              style={{
                width: space[24],
                height: previewPillHeight,
                borderRadius: radius.pill,
                backgroundColor: p().blueFill,
              }}
            />
          </View>
          <View style={{ ...row, gap: space[4], alignItems: "flex-start" }}>
            <PreviewAvatar bg={p().blueFill} dot={p().blue} />
            <View style={{ flex: 1, gap: space[4] }}>
              <View
                style={{
                  width: previewBarWide,
                  height: previewBarHeight,
                  borderRadius: radius.pill,
                  backgroundColor: p().mutedInk,
                }}
              />
              <View
                style={{
                  width: previewBarShort,
                  height: previewBarHeight,
                  borderRadius: radius.pill,
                  backgroundColor: p().faint,
                }}
              />
            </View>
          </View>
          <View style={{ ...row, gap: space[4] }}>
            <View
              style={{
                width: space[32],
                height: previewPillHeight,
                borderRadius: radius.pill,
                backgroundColor: p().greenFill,
              }}
            />
            <View
              style={{
                width: space[32],
                height: previewPillHeight,
                borderRadius: radius.pill,
                backgroundColor: p().warningFill,
              }}
            />
          </View>
        </View>
        {/* Floating elevated composer */}
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            height: previewComposerHeight,
            paddingHorizontal: space[8],
            borderRadius: radius.md,
            backgroundColor: p().canvas,
            boxShadow: [...shadowSet().btn],
          }}
        >
          <View
            style={{
              width: space[40],
              height: previewBarHeight,
              borderRadius: radius.pill,
              backgroundColor: p().faint,
            }}
          />
          <View
            style={{
              width: space[16],
              height: previewPillHeight,
              borderRadius: radius.sm,
              backgroundColor: p().button,
            }}
          />
        </View>
      </View>
    </View>
  );
}

/** Mini window preview illustrating the Minimalist flat Swiss-grid aesthetic. */
function MinimalistPreview(props: { mode: "light" | "dark" }) {
  const p = () => palette(props.mode);

  return (
    <View
      testID="onboarding-preview-minimalist"
      style={{
        ...row,
        alignItems: "stretch",
        height: previewHeight,
        borderRadius: radius.none,
        overflow: "hidden",
        backgroundColor: p().canvas,
        borderWidth: 1,
        borderColor: p().border,
      }}
    >
      {/* Flat bordered sidebar */}
      <View
        style={{
          width: previewSidebarWidth,
          backgroundColor: p().surface,
          borderRightWidth: 1,
          borderColor: p().border,
          flexShrink: 0,
        }}
      >
        <View
          style={{
            padding: space[8],
            borderBottomWidth: 1,
            borderColor: p().border,
          }}
        >
          <View
            style={{
              width: space[32],
              height: previewBarHeight,
              backgroundColor: p().ink,
            }}
          />
        </View>
        <View
          style={{
            padding: space[8],
            backgroundColor: p().selected,
            borderBottomWidth: 1,
            borderColor: p().border,
          }}
        >
          <View
            style={{
              width: previewBarWide,
              height: previewBarHeight,
              backgroundColor: p().ink,
            }}
          />
        </View>
        <View
          style={{
            padding: space[8],
            borderBottomWidth: 1,
            borderColor: p().border,
          }}
        >
          <View
            style={{
              width: previewBarMedium,
              height: previewBarHeight,
              backgroundColor: p().faint,
            }}
          />
        </View>
      </View>

      {/* Flat grid chat column */}
      <View style={{ flex: 1, justifyContent: "space-between" }}>
        <View
          style={{
            paddingHorizontal: space[8],
            paddingVertical: space[8],
            borderBottomWidth: 1,
            borderColor: p().border,
          }}
        >
          <View
            style={{
              width: space[48],
              height: previewBarHeight,
              backgroundColor: p().ink,
            }}
          />
        </View>
        <View style={{ flex: 1, padding: space[8], gap: space[8] }}>
          <View
            style={{
              width: previewBarLineLong,
              height: previewBarHeight,
              backgroundColor: p().mutedInk,
            }}
          />
          <View
            style={{
              width: previewBarLineShort,
              height: previewBarHeight,
              backgroundColor: p().faint,
            }}
          />
        </View>
        <View
          style={{
            padding: space[8],
            borderTopWidth: 1,
            borderColor: p().border,
          }}
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              height: previewComposerHeight,
              paddingHorizontal: space[8],
              borderWidth: 1,
              borderColor: p().strong,
            }}
          >
            <View
              style={{
                width: space[40],
                height: previewBarHeight,
                backgroundColor: p().faint,
              }}
            />
            <View
              style={{
                width: space[16],
                height: previewPillHeight,
                backgroundColor: p().button,
              }}
            />
          </View>
        </View>
      </View>
    </View>
  );
}

function StyleCard(props: {
  version: UiVersion;
  title: string;
  description: string;
  selected: boolean;
  previewMode: "light" | "dark";
  onSelect: () => void;
}) {
  const c = colors();
  return (
    <View
      testID={`onboarding-style-${props.version}`}
      role="radio"
      accessibilityLabel={props.title}
      accessibilityState={{ checked: props.selected }}
      onPress={props.onSelect}
      hoverStyle={{ backgroundColor: c().selectedSoft }}
      focusVisibleStyle={focusRing(c())}
      style={{
        flex: 1,
        minWidth: 0,
        padding: space[12],
        gap: space[12],
        borderWidth: 1,
        borderColor: props.selected ? c().ink : c().border,
        outlineWidth: props.selected ? 1 : 0,
        outlineColor: c().ink,
        outlineOffset: -1,
        backgroundColor: props.selected ? c().surface : c().canvas,
        cursor: "pointer",
      }}
    >
      <ChromeText>
        {props.version === "colorful" ? (
          <ColorfulPreview mode={props.previewMode} />
        ) : (
          <MinimalistPreview mode={props.previewMode} />
        )}
        <View style={{ gap: space[4] }}>
          <View
            style={{ ...row, justifyContent: "space-between", gap: space[8] }}
          >
            <Label weight={weight.strong}>{props.title}</Label>
            <If when={props.selected}>
              <Icon name="check" size={icon.sm} />
            </If>
          </View>
          <Label variant="small" tone="muted">
            {props.description}
          </Label>
        </View>
      </ChromeText>
    </View>
  );
}

export function AppearanceStep(props: {
  phone: boolean;
  uiVersion: UiVersion;
  onUiVersion: (version: UiVersion) => void;
  theme: Theme;
  onTheme: (mode: Theme) => void;
}) {
  const c = colors();
  const text = useText();
  const mode = () => resolvedMode(props.theme);
  const themeOptions: readonly { value: Theme; label: string }[] = [
    { value: "system", label: text("system") },
    { value: "light", label: text("light") },
    { value: "dark", label: text("dark") },
  ];

  return (
    <View
      testID="onboarding-appearance-step"
      style={{
        padding: space[16],
        paddingTop: space[24],
        paddingBottom: space[24],
        gap: space[16],
      }}
    >
      <View style={{ gap: space[4] }}>
        <Label variant="subtitle" weight={weight.strong}>
          {uiText("chooseInterfaceStylePrompt")}
        </Label>
        <Label tone="mutedInk">{uiText("chooseInterfaceStyleHint")}</Label>
      </View>

      <View
        role="radiogroup"
        accessibilityLabel={text("uiVersion")}
        style={{
          flexDirection: props.phone ? "column" : "row",
          gap: space[12],
        }}
      >
        <StyleCard
          version="colorful"
          title={text("uiVersionColorful")}
          description={uiText("colorfulStyleDesc")}
          selected={props.uiVersion === "colorful"}
          previewMode={mode()}
          onSelect={() => props.onUiVersion("colorful")}
        />
        <StyleCard
          version="minimalist"
          title={text("uiVersionMinimalist")}
          description={uiText("minimalistStyleDesc")}
          selected={props.uiVersion === "minimalist"}
          previewMode={colorScheme()}
          onSelect={() => props.onUiVersion("minimalist")}
        />
      </View>

      <If when={props.uiVersion === "colorful"}>
        <View
          testID="onboarding-color-mode-section"
          style={{
            ...row,
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: space[12],
            padding: space[12],
            borderWidth: 1,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <View style={{ gap: space[2] }}>
            <Label variant="small" weight={weight.strong}>
              {text("colorMode")}
            </Label>
          </View>
          <View
            testID="onboarding-theme-options"
            role="radiogroup"
            accessibilityLabel={text("colorMode")}
            style={{ ...row, gap: space[4] }}
          >
            <Each of={themeOptions} key={(opt) => opt.value}>
              {(opt) => {
                const active = () => props.theme === opt().value;
                return (
                  <View
                    testID={`onboarding-theme-${opt().value}`}
                    role="radio"
                    accessibilityLabel={opt().label}
                    accessibilityState={{ checked: active() }}
                    onPress={() => props.onTheme(opt().value)}
                    hoverStyle={
                      active() ? undefined : { backgroundColor: c().selected }
                    }
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      paddingVertical: space[4],
                      paddingHorizontal: space[12],
                      borderWidth: 1,
                      borderColor: active() ? c().ink : c().border,
                      backgroundColor: active() ? c().button : c().canvas,
                      cursor: "pointer",
                    }}
                  >
                    <ChromeText>
                      <Label
                        variant="small"
                        tone={active() ? "buttonInk" : "mutedInk"}
                        weight={active() ? weight.strong : weight.regular}
                      >
                        {opt().label}
                      </Label>
                    </ChromeText>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}
