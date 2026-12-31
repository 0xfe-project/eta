import type { JSX } from "nsh";
import type { Flavor, PaletteId } from "../../components/palettes";
import type {
  ChatWidth,
  Theme,
  UiVersion,
} from "../../shared/appearance-types";
import {
  cleanup,
  colorScheme,
  effect,
  List,
  platform,
  signal,
  View,
} from "nsh";
import { useNextLineEnabled } from "../../app/next-line";
import {
  ActionItem,
  ActionMenu,
  colors,
  Field,
  focusRing,
  fontFamily,
  Fonts,
  grow,
  Icon,
  Label,
  monoFontFamily,
  palette,
  row,
  SmoothScroll,
  textFaces,
  textStyle,
} from "../../components";
import { pickerTarget } from "../../components/element-picker";
import {
  canHover,
  MenuFrame,
  MenuRule,
  touchRow,
  touchScreen,
} from "../../components/menu";
import { flavors, paletteIds } from "../../components/palettes";
import { ToggleSwitch } from "../../components/toggle-switch";
import { control, icon, space } from "../../components/tokens";
import {
  desktopWindow,
  setWindowTransparency,
  transparentNavigation,
} from "../../desktop/material";
import { languageChoices, LanguageSettings, uiText, useText } from "../../i18n";
import { pictureModes, PictureModes } from "../../services/picture-mode";
import { processDetails, ProcessDetails } from "../../services/process-detail";
import {
  formatBrowserName,
  listInstalledBrowsers,
  preferredBrowser,
  setPreferredBrowser,
  SYSTEM_BROWSER_ID,
} from "../../shared/browsers";
import {
  autoCollapseLongReplies,
  setAutoCollapseLongReplies,
} from "../../shared/reply-collapse";
import { validateFontName } from "../../shared/settings-builders";
import {
  checkNativeFontsAvailable,
  enumerateSystemFontFamilies,
  filterFontFamilies,
  localFontAccess,
  localFontFamilies,
  normalizeFontFamilies,
} from "../../shared/system-fonts";

export { localFontFamilies, normalizeFontFamilies };

/** A choice's menu and a typed value, beside their label off phones. */
const menuWidth = 160;
const fieldWidth = 200;
/** How wide a font menu is, so long family names have room. */
const fontMenuWidth = 280;
/** Row heights matching `ActionItem` in desktop popups and phone sheets. */
const fontRowHeight = 32;
const fontSheetRowHeight = 52;
/** Cap on the virtualized font list height inside the picker popup / sheet. */
const fontListMaxHeight = 280;
const fontSheetListMaxHeight = 320;

export type { ChatWidth, Theme };

const themeLabels = {
  system: "system",
  light: "light",
  dark: "dark",
} as const;
const widthLabels = {
  "extra-narrow": "extraNarrow",
  compact: "narrow",
  standard: "standard",
  wide: "full",
} as const;
const uiVersionLabels = {
  colorful: "uiVersionColorful",
  minimalist: "uiVersionMinimalist",
} as const;
const processDetailLabels = {
  brief: "processBrief",
  standard: "standard",
  detailed: "processDetailed",
} as const;
const paletteLabels = {
  default: "paletteDefault",
  catppuccin: "paletteCatppuccin",
  dracula: "paletteDracula",
  nord: "paletteNord",
  gruvbox: "paletteGruvbox",
  tokyoNight: "paletteTokyoNight",
  solarized: "paletteSolarized",
  rosePine: "paletteRosePine",
  one: "paletteOne",
} as const;
const flavorNames = {
  frappe: "Frappé",
  macchiato: "Macchiato",
  mocha: "Mocha",
} as const;

export interface AppearanceProps {
  theme: Theme;
  onTheme: (mode: Theme) => void;
  paletteId: PaletteId;
  onPalette: (id: PaletteId) => void;
  flavor: Flavor;
  onFlavor: (flavor: Flavor) => void;
  chatWidth: ChatWidth;
  onChatWidth: (width: ChatWidth) => void;
  chatRail: boolean;
  onChatRail: (on: boolean) => void;
  scrollableTiling?: boolean;
  onScrollableTiling?: (on: boolean) => void;
  onFonts: (fonts: { interface: string; mono: string }) => void;
  uiVersion?: UiVersion;
  onUiVersion?: (version: UiVersion) => void;
}

function AppearanceRow(props: {
  title: string;
  hint?: string;
  error?: string;
  stack?: boolean;
  phone: boolean;
  children?: JSX.Element;
}) {
  const c = colors();
  const picker = pickerTarget(
    "AppearanceRow",
    "apps/client/src/pages/settings/appearance.tsx",
  );
  return (
    <View
      {...picker}
      style={{
        ...(props.stack
          ? { gap: space[8] }
          : { ...row, gap: props.phone ? space[24] : space[16] }),
        minHeight: props.phone ? control.touch : space[40],
        paddingHorizontal: space[16],
        paddingVertical: space[8],
        flexShrink: 0,
        borderBottomWidth: 1,
        borderColor: c().border,
      }}
    >
      <View
        style={
          props.stack ? undefined : { flex: 1, minWidth: 0, gap: space[2] }
        }
      >
        <Label>{props.title}</Label>
        <If when={props.error}>
          <Label variant="small" tone="red">
            {props.error}
          </Label>
        </If>
        <If when={!props.error && props.hint}>
          <Label variant="small" tone="muted">
            {props.hint}
          </Label>
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** A palette's ink, accents and canvas as small squares, to choose by sight. */
function Swatches(props: { colors: ReturnType<typeof palette> }) {
  return (
    <View style={{ ...row, gap: space[4] }}>
      <Each
        of={
          [
            props.colors.canvas,
            props.colors.ink,
            props.colors.blue,
            props.colors.green,
            props.colors.warning,
            props.colors.red,
          ] as const
        }
      >
        {(color) => (
          <View
            style={{
              width: space[12],
              height: space[12],
              borderRadius: 2,
              borderWidth: 1,
              borderColor: props.colors.strong,
              backgroundColor: color(),
            }}
          />
        )}
      </Each>
    </View>
  );
}

function ChoiceRow<T extends string>(props: {
  title: string;
  hint?: string;
  phone: boolean;
  choices: readonly T[];
  value: T;
  name: (choice: T) => string;
  displayValue?: string;
  swatches?: ReturnType<typeof palette>;
  set: (choice: T) => void;
}) {
  return (
    <AppearanceRow
      title={props.title}
      hint={props.phone ? undefined : props.hint}
      phone={props.phone}
      stack={props.phone}
    >
      <View style={{ ...row, gap: space[8] }}>
        <If when={props.swatches}>
          {(colors) => <Swatches colors={colors()} />}
        </If>
        <ActionMenu
          label={props.title}
          value={props.displayValue ?? props.name(props.value)}
          triggerStyle={{
            width: props.phone ? "100%" : menuWidth,
            height: props.phone ? space[32] : space[24],
            paddingLeft: space[12],
            paddingRight: props.phone ? space[12] : space[8],
          }}
        >
          <Each of={props.choices}>
            {(option) => (
              <ActionItem
                label={props.name(option())}
                checked={option() === props.value}
                onSelect={() => props.set(option())}
              />
            )}
          </Each>
        </ActionMenu>
      </View>
    </AppearanceRow>
  );
}

export function FontRow(props: {
  kind: "interface" | "mono";
  phone: boolean;
  onFonts: AppearanceProps["onFonts"];
}) {
  const text = useText();
  const c = colors();
  const type = textFaces();
  const fonts = Fonts();
  const name = () => fonts()[props.kind];
  const draft = signal(name());
  const invalid = signal(false);
  const mono = () => props.kind === "mono";
  const optionFontFamily = (choice: string) =>
    mono()
      ? monoFontFamily({ interface: fonts().interface, mono: choice })
      : fontFamily(choice);
  const title = () => text(mono() ? "monoFont" : "interfaceFont");
  const placeholder = () => (mono() ? text("sameAsInterface") : "Eta Sans");
  effect(() => draft.set(name()));

  // Native enumeration (`nsh-fonts`) runs on desktop and mobile; on web/wasm
  // `checkNativeFontsAvailable()` is false and the row falls back to the
  // browser's Local Font Access API (asking when pressed) or the manual input.
  const query = localFontAccess();
  const nativeProbe = checkNativeFontsAvailable();
  const nativeAvailable = signal(
    typeof nativeProbe === "boolean" ? nativeProbe : false,
  );
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  if (typeof nativeProbe !== "boolean") {
    void nativeProbe.then((ok) => {
      if (mounted) nativeAvailable.set(ok);
    });
  }
  const canList = () => nativeAvailable() || Boolean(query);
  const families = signal<string[] | undefined>(undefined);
  const listing = signal(false);
  const open = signal(false);
  const unavailable = signal(false);
  const manual = () => !canList() || unavailable();
  /** What the menu's search field holds; every opening starts over. */
  const search = signal("");
  /** Tracks the latest open/close intent so an in-flight font query cannot race a close. */
  let openRequest = 0;

  /** The families the search keeps: a case-insensitive substring of the name. */
  const matched = () => filterFontFamilies(families() ?? [], search());
  const rowHeight = () =>
    props.phone ? fontSheetRowHeight : touchScreen ? touchRow : fontRowHeight;
  const listHeight = () =>
    Math.min(
      matched().length * rowHeight(),
      props.phone ? fontSheetListMaxHeight : fontListMaxHeight,
    );

  function commit() {
    const value = draft().trim();
    if (!validateFontName(value)) {
      invalid.set(true);
      return;
    }
    invalid.set(false);
    draft.set(value);
    if (value !== name()) props.onFonts({ ...fonts(), [props.kind]: value });
  }

  function choose(family: string) {
    invalid.set(false);
    // A choice is a dismissal: put the menu away here, not just through the
    // engine's own close, so the row is ready for its next press at once.
    openRequest += 1;
    open.set(false);
    if (family !== name()) props.onFonts({ ...fonts(), [props.kind]: family });
  }

  async function listFonts() {
    if (!canList() || listing()) return;
    const request = ++openRequest;
    if (families()) {
      open.set(true);
      return;
    }
    listing.set(true);
    try {
      const found = await enumerateSystemFontFamilies({
        nativeAvailable: nativeAvailable(),
        queryLocalFonts: query,
      });
      if (!mounted || request !== openRequest) return;
      families.set(found);
      // Yield a turn before opening the controlled popover so populating
      // `families` and flipping `open` do not race in the same tick.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (!mounted || request !== openRequest) return;
      open.set(true);
    } catch {
      if (mounted && request === openRequest) unavailable.set(true);
    } finally {
      if (mounted) listing.set(false);
    }
  }

  return (
    <AppearanceRow
      title={title()}
      hint={
        props.phone
          ? undefined
          : text(mono() ? "monoFontHint" : "interfaceFontHint")
      }
      error={
        invalid()
          ? text("invalidFont")
          : canList() && unavailable()
            ? text("fontListUnavailable")
            : undefined
      }
      phone={props.phone}
      stack={props.phone}
    >
      <If
        when={manual()}
        else={
          <MenuFrame
            align="end"
            native={false}
            scroll={false}
            open={open()}
            onOpenChange={(next) => {
              // A fresh menu each time: the search starts over whatever the
              // last opening left in the field.
              search.set("");
              if (next) {
                void listFonts();
              } else {
                openRequest += 1;
                open.set(false);
              }
            }}
            popupStyle={{
              width: fontMenuWidth,
              paddingVertical: space[4],
              borderWidth: 1,
              borderColor: c().strong,
              backgroundColor: c().canvas,
            }}
            trigger={
              <View
                testID={`font-${props.kind}-trigger`}
                accessibilityLabel={title()}
                accessibilityValue={{ text: name() || placeholder() }}
                hoverStyle={
                  canHover
                    ? { backgroundColor: c().selected, borderColor: c().strong }
                    : undefined
                }
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  width: props.phone ? "100%" : fieldWidth,
                  height: props.phone ? space[32] : space[24],
                  gap: space[8],
                  paddingHorizontal: space[12],
                  borderWidth: 1,
                  borderColor: invalid() ? c().red : c().strong,
                  backgroundColor: c().canvas,
                  cursor: "pointer",
                }}
              >
                <Label
                  variant="small"
                  lines={1}
                  tone={name() && !listing() ? undefined : "muted"}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    ...(name() && !listing()
                      ? { fontFamily: optionFontFamily(name()) }
                      : {}),
                  }}
                >
                  {listing() ? text("listingFonts") : name() || placeholder()}
                </Label>
                <Icon name="down" size={icon.sm} tone="muted" />
              </View>
            }
          >
            <View style={{ paddingHorizontal: space[8], paddingTop: space[4] }}>
              <Field
                label={text("fontSearch")}
                value={search()}
                placeholder={text("fontSearch")}
                compact
                onChange={(value) => search.set(value)}
                style={{
                  borderWidth: 0,
                  borderBottomWidth: 1,
                  borderColor: c().border,
                  borderRadius: 0,
                }}
              />
            </View>
            <MenuRule style={{ height: 1, backgroundColor: c().border }} />
            <ActionItem
              label={mono() ? text("sameAsInterface") : text("defaultFonts")}
              lines={1}
              fontFamily={optionFontFamily("")}
              checked={name() === ""}
              onSelect={() => choose("")}
            />
            <If when={matched().length > 0}>
              <List
                testID={`font-${props.kind}-list`}
                each={matched()}
                keyExtractor={(family) => family}
                estimatedItemSize={rowHeight()}
                scrollbar={platform.desktop}
                style={{ height: listHeight(), flexShrink: 1 }}
              >
                {(family) => (
                  <ActionItem
                    label={family()}
                    lines={1}
                    fontFamily={optionFontFamily(family())}
                    checked={family() === name()}
                    onSelect={() => choose(family())}
                  />
                )}
              </List>
            </If>
            <If
              when={
                families() !== undefined &&
                families()!.length > 0 &&
                matched().length === 0
              }
            >
              <Label
                variant="small"
                tone="muted"
                style={{
                  paddingHorizontal: space[12],
                  paddingVertical: space[8],
                }}
              >
                {text("fontSearchEmpty")}
              </Label>
            </If>
          </MenuFrame>
        }
      >
        <Field
          label={title()}
          placeholder={placeholder()}
          value={draft()}
          maxLength={128}
          onChange={(value) => {
            draft.set(value);
            invalid.set(false);
          }}
          onBlur={commit}
          onSubmit={commit}
          style={{
            width: props.phone ? "100%" : fieldWidth,
            height: props.phone ? space[32] : space[24],
            ...textStyle(type("small")),
            ...(mono() ? { fontFamily: monoFontFamily(fonts()) } : {}),
            paddingHorizontal: space[12],
            paddingVertical: space[2],
            borderColor: invalid() ? c().red : c().strong,
          }}
        />
      </If>
    </AppearanceRow>
  );
}

function ToggleRow(props: {
  title: string;
  hint?: string;
  checked: boolean;
  phone: boolean;
  set: (checked: boolean) => void;
}) {
  return (
    <AppearanceRow title={props.title} hint={props.hint} phone={props.phone}>
      <ToggleSwitch
        label={props.title}
        checked={props.checked}
        onChange={props.set}
      />
    </AppearanceRow>
  );
}

export function Appearance(
  props: AppearanceProps & { phone: boolean; showUiVersion?: boolean },
) {
  const text = useText();
  const nextLine = useNextLineEnabled();
  const language = LanguageSettings();
  const pictures = PictureModes();
  const process = ProcessDetails();
  const browsers = listInstalledBrowsers();
  const browserChoices = [SYSTEM_BROWSER_ID, ...browsers.map((b) => b.id)];
  const selectedBrowserId = () => {
    const current = preferredBrowser();
    return browserChoices.includes(current) ? current : SYSTEM_BROWSER_ID;
  };
  const browserName = (id: string) => {
    if (id === SYSTEM_BROWSER_ID) return uiText("browserSystemDefault");
    const found = browsers.find((b) => b.id === id);
    return found ? formatBrowserName(found, browsers) : id;
  };
  return (
    <SmoothScroll style={grow} scrollbar={false}>
      <ChoiceRow
        title={text("colorMode")}
        phone={props.phone}
        choices={["system", "light", "dark"] as const}
        value={props.theme}
        name={(mode) => text(themeLabels[mode])}
        set={props.onTheme}
      />
      <ChoiceRow
        title={text("palette")}
        phone={props.phone}
        choices={paletteIds}
        value={props.paletteId}
        name={(id) => text(paletteLabels[id])}
        swatches={palette(colorScheme(), props.paletteId, props.flavor)}
        set={props.onPalette}
      />
      <If when={props.paletteId === "catppuccin"}>
        <ChoiceRow
          title={text("flavor")}
          hint={text("flavorHint")}
          phone={props.phone}
          choices={flavors}
          value={props.flavor}
          name={(name) => flavorNames[name]}
          swatches={palette("dark", props.paletteId, props.flavor)}
          set={props.onFlavor}
        />
      </If>
      <If when={language}>
        {(setting) => (
          <ChoiceRow
            title={text("language")}
            phone={props.phone}
            choices={languageChoices}
            value={setting().preference()}
            name={(choice) =>
              choice === "system"
                ? text("languageSystem")
                : choice === "zh"
                  ? "简体中文"
                  : "English"
            }
            displayValue={
              setting().language() === "en" ? "English" : "简体中文"
            }
            set={setting().set}
          />
        )}
      </If>
      <If when={browsers.length > 0}>
        <AppearanceRow
          title={uiText("preferredBrowser")}
          hint={props.phone ? undefined : uiText("preferredBrowserHint")}
          phone={props.phone}
          stack={props.phone}
        >
          <ActionMenu
            label={uiText("preferredBrowser")}
            value={browserName(selectedBrowserId())}
            triggerStyle={{
              width: props.phone ? "100%" : menuWidth,
              height: props.phone ? space[32] : space[24],
              paddingLeft: space[12],
              paddingRight: props.phone ? space[12] : space[8],
            }}
          >
            <ActionItem
              label={uiText("browserSystemDefault")}
              checked={selectedBrowserId() === SYSTEM_BROWSER_ID}
              onSelect={() => setPreferredBrowser(SYSTEM_BROWSER_ID)}
            />
            <Each of={browsers}>
              {(browser) => (
                <ActionItem
                  label={formatBrowserName(browser(), browsers)}
                  detail={
                    browser().isDefault
                      ? uiText("browserDefaultBadge")
                      : undefined
                  }
                  checked={selectedBrowserId() === browser().id}
                  onSelect={() => setPreferredBrowser(browser().id)}
                />
              )}
            </Each>
          </ActionMenu>
        </AppearanceRow>
      </If>
      <ChoiceRow
        title={text("chatWidth")}
        hint={text("chatWidthHint")}
        phone={props.phone}
        choices={["extra-narrow", "compact", "standard", "wide"] as const}
        value={props.chatWidth}
        name={(width) => text(widthLabels[width])}
        set={props.onChatWidth}
      />
      <ChoiceRow
        title={text("picturesInMessages")}
        hint={text("picturesInMessagesHint")}
        phone={props.phone}
        choices={pictureModes}
        value={pictures.mode()}
        name={(mode) =>
          text(mode === "compact" ? "picturesCompact" : "picturesExpanded")
        }
        set={pictures.set}
      />
      <ToggleRow
        title={text("autoCollapseLongReplies")}
        hint={text("autoCollapseLongRepliesHint")}
        checked={autoCollapseLongReplies()}
        phone={props.phone}
        set={setAutoCollapseLongReplies}
      />
      <ChoiceRow
        title={text("processDetail")}
        hint={text("processDetailHint")}
        phone={props.phone}
        choices={processDetails}
        value={process.detail()}
        name={(detail) => text(processDetailLabels[detail])}
        set={process.set}
      />
      <FontRow kind="interface" phone={props.phone} onFonts={props.onFonts} />
      <FontRow kind="mono" phone={props.phone} onFonts={props.onFonts} />
      <ToggleRow
        title={text("conversationRail")}
        hint={props.phone ? undefined : text("conversationRailHint")}
        checked={props.chatRail}
        phone={props.phone}
        set={props.onChatRail}
      />
      <If when={props.phone ? undefined : props.onScrollableTiling}>
        {(onToggle) => (
          <ToggleRow
            title={text("scrollableTiling")}
            hint={text("scrollableTilingHint")}
            checked={Boolean(props.scrollableTiling)}
            phone={props.phone}
            set={onToggle()}
          />
        )}
      </If>
      <If when={desktopWindow && props.showUiVersion}>
        <ToggleRow
          title={text("windowMaterial")}
          hint={text(
            platform.os === "linux"
              ? "linuxMaterialHint"
              : "windowMaterialHint",
          )}
          phone={props.phone}
          checked={transparentNavigation()}
          set={setWindowTransparency}
        />
      </If>
      <If when={props.showUiVersion && props.uiVersion && props.onUiVersion}>
        <ChoiceRow
          title={text("uiVersion")}
          hint={text("uiVersionHint")}
          phone={props.phone}
          choices={["colorful", "minimalist"] as const}
          value={props.uiVersion!}
          name={(version) => text(uiVersionLabels[version])}
          set={props.onUiVersion!}
        />
      </If>
      <ToggleRow
        title={uiText("nextLine")}
        hint={uiText("nextLineHint")}
        checked={nextLine.enabled()}
        phone={props.phone}
        set={nextLine.setEnabled}
      />
    </SmoothScroll>
  );
}
