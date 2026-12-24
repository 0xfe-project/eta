import { cleanup, effect, List, platform, signal, View } from "nsh";
import { useText } from "../../../i18n";
import { validateFontName } from "../../../shared/settings-builders";
import {
  checkNativeFontsAvailable,
  enumerateSystemFontFamilies,
  filterFontFamilies,
  localFontAccess,
} from "../../../shared/system-fonts";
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
} from "../../../shared/theme";
import { control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextPopover, NextText } from "../../ui";
import { SetInput } from "./settings-primitives";

const fontTriggerWidth = 180;
const fontMenuWidth = 280;
const fontRowHeight = 32;
const fontListMaxHeight = 280;

export interface NextFontPickerProps {
  kind: "interface" | "mono";
  value: string;
  onChange: (family: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
  onUnavailableChange?: (unavailable: boolean) => void;
  testID?: string;
}

/**
 * Searchable, virtualized System Font Picker for Next UI Settings → Appearance.
 * Uses `NextPopover` + virtualized `<List>` when native `nsh-fonts` or browser
 * Local Font Access enumeration is available, and falls back gracefully to
 * manual `<SetInput>` entry otherwise.
 */
export function NextFontPicker(props: NextFontPickerProps) {
  const text = useText();
  const c = colors();
  const el = () => nextElevation(c());
  const fonts = Fonts();

  const mono = () => props.kind === "mono";
  const optionFontFamily = (choice: string) =>
    mono()
      ? monoFontFamily(
          { interface: fonts().interface, mono: choice },
          nextMonoFont,
        )
      : fontFamily(choice, nextSansFont);
  const title = () => text(mono() ? "monoFont" : "interfaceFont");
  const placeholder = () =>
    mono() ? text("sameAsInterface") : "Plus Jakarta Sans / MiSans VF";
  const defaultLabel = () =>
    mono() ? text("sameAsInterface") : text("defaultFonts");

  const draft = signal(props.value);
  const invalid = signal(false);
  effect(() => {
    draft.set(props.value);
  });

  function setInvalid(next: boolean) {
    invalid.set(next);
    props.onInvalidChange?.(next);
  }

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
  const search = signal("");
  const availableHeight = signal<number | undefined>(undefined);
  let openRequest = 0;

  const matched = () => filterFontFamilies(families() ?? [], search());

  const listMaxHeight = () => {
    const avail = availableHeight();
    // Reserve space for search input, divider, default row, and popover padding.
    const chrome = fontRowHeight * 2 + space[24];
    if (!avail || avail <= chrome) return fontListMaxHeight;
    return Math.min(fontListMaxHeight, Math.max(fontRowHeight, avail - chrome));
  };

  const listHeight = () =>
    Math.min(matched().length * fontRowHeight, listMaxHeight());

  function commit() {
    const value = draft().trim();
    if (!validateFontName(value)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    draft.set(value);
    if (value !== props.value) props.onChange(value);
  }

  function choose(family: string) {
    setInvalid(false);
    openRequest += 1;
    open.set(false);
    if (family !== props.value) props.onChange(family);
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
      if (mounted && request === openRequest) {
        unavailable.set(true);
        props.onUnavailableChange?.(true);
      }
    } finally {
      if (mounted) listing.set(false);
    }
  }

  const baseId = () => props.testID ?? `next-font-${props.kind}`;

  function FontOptionRow(optionProps: {
    label: string;
    fontFamily: string;
    selected: boolean;
    onPress: () => void;
  }) {
    return (
      <View
        role="option"
        accessibilityLabel={optionProps.label}
        accessibilityState={{ selected: optionProps.selected }}
        onPress={optionProps.onPress}
        hoverStyle={{ backgroundColor: el().cardHover }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[8],
          height: fontRowHeight,
          paddingHorizontal: space[8],
          borderRadius: radius.sm,
          backgroundColor: optionProps.selected
            ? el().cardActive
            : "transparent",
          cursor: "pointer",
        }}
      >
        <NextText
          variant="small"
          weight={weight.medium}
          lines={1}
          style={{ flex: 1, minWidth: 0, fontFamily: optionProps.fontFamily }}
        >
          {optionProps.label}
        </NextText>
        <View style={{ opacity: optionProps.selected ? 1 : 0, flexShrink: 0 }}>
          <KubaiIcon name="check" sm />
        </View>
      </View>
    );
  }

  return (
    <If
      when={manual()}
      else={
        <NextPopover
          open={open()}
          placement="bottom"
          align="end"
          onOpenChange={(next) => {
            search.set("");
            if (next) {
              void listFonts();
            } else {
              openRequest += 1;
              open.set(false);
            }
          }}
          onPosition={(event) => {
            availableHeight.set(event.available.height);
          }}
          popupStyle={{
            width: fontMenuWidth,
            padding: space[4],
          }}
          trigger={
            <View
              testID={`${baseId()}-trigger`}
              role="button"
              accessibilityLabel={title()}
              accessibilityValue={{ text: props.value || placeholder() }}
              accessibilityState={{ expanded: open() }}
              hoverStyle={{ backgroundColor: el().cardHover }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                width: fontTriggerWidth,
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                ...el().cardStyle,
                ...(invalid() ? { borderColor: c().red } : {}),
                cursor: "pointer",
              }}
            >
              <NextText
                variant="small"
                tone={props.value && !listing() ? undefined : "muted"}
                mono={mono() && Boolean(props.value) && !listing()}
                lines={1}
                style={{
                  flex: 1,
                  minWidth: 0,
                  ...(props.value && !listing()
                    ? { fontFamily: optionFontFamily(props.value) }
                    : {}),
                }}
              >
                {listing()
                  ? text("listingFonts")
                  : props.value || placeholder()}
              </NextText>
              <KubaiIcon name="down" sm rotateDeg={open() ? 180 : 0} />
            </View>
          }
        >
          <View style={{ padding: space[4] }}>
            <SetInput
              testID={`${baseId()}-search`}
              label={text("fontSearch")}
              placeholder={text("fontSearch")}
              value={search()}
              onChange={(value) => search.set(value)}
            />
          </View>
          <View
            style={{
              height: 1,
              backgroundColor: c().border,
              marginVertical: space[4],
            }}
          />
          <FontOptionRow
            label={defaultLabel()}
            fontFamily={optionFontFamily("")}
            selected={props.value === ""}
            onPress={() => choose("")}
          />
          <If when={matched().length > 0}>
            <List
              testID={`${baseId()}-list`}
              each={matched()}
              keyExtractor={(family) => family}
              estimatedItemSize={fontRowHeight}
              scrollbar={platform.desktop}
              style={{ height: listHeight(), flexShrink: 1 }}
            >
              {(family) => (
                <FontOptionRow
                  label={family()}
                  fontFamily={optionFontFamily(family())}
                  selected={family() === props.value}
                  onPress={() => choose(family())}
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
            <NextText
              variant="small"
              tone="muted"
              style={{
                paddingHorizontal: space[8],
                paddingVertical: space[8],
              }}
            >
              {text("fontSearchEmpty")}
            </NextText>
          </If>
        </NextPopover>
      }
    >
      <SetInput
        testID={`${baseId()}-input`}
        label={title()}
        value={draft()}
        placeholder={placeholder()}
        mono={mono()}
        invalid={invalid()}
        onChange={(value) => {
          draft.set(value);
          setInvalid(false);
        }}
        onBlur={commit}
        onSubmit={commit}
        style={{ width: fontTriggerWidth }}
      />
    </If>
  );
}
