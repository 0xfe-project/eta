import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../shared/appearance-types";
import type { Flavor, PaletteId } from "../shared/palettes";
import { setColorScheme, signal, Storage } from "nsh";
import { flavors, paletteIds } from "../shared/palettes";

const themeKey = "eta.appearance";

const chatWidthKey = "eta.chat.width";

const chatRailKey = "eta.chat.rail";

const scrollableTilingKey = "eta.appearance.scrollableTiling";

const fontsKey = "eta.appearance.fonts";

const paletteKey = "eta.appearance.palette";

const flavorKey = "eta.appearance.flavor";

const uiVersionKey = "eta.appearance.uiVersion";

const iconVariantKey = "eta.appearance.iconVariant";

const activeIconVariant = signal<IconVariant>("colorful");

/** Reactive accessor for the active Next UI icon variant, readable by `KubaiIcon` without prop drilling. */
export function iconVariantPreference(): IconVariant {
  return activeIconVariant();
}

/** Update the shared reactive icon variant signal directly (used by preferences & workspace sync). */
export function setActiveIconVariant(next: IconVariant): void {
  activeIconVariant.set(next);
}

function isIconVariant(value: string | null | undefined): value is IconVariant {
  return value === "colorful" || value === "duotone" || value === "mono";
}

export function createAppearancePreferences() {
  const theme = signal<Theme>("system");
  const chatRail = signal(false);
  const scrollableTiling = signal(false);
  const paletteId = signal<PaletteId>("default");
  const flavor = signal<Flavor>("mocha");
  const uiVersion = signal<UiVersion>("minimalist");
  const iconVariant = signal<IconVariant>("colorful");
  let iconVariantChanged = false;
  activeIconVariant.set("colorful");
  void Storage.getItem(iconVariantKey)
    .then((stored) => {
      if (!iconVariantChanged && isIconVariant(stored)) {
        iconVariant.set(stored);
        activeIconVariant.set(stored);
      }
    })
    .catch(() => {});
  function changeIconVariant(next: IconVariant) {
    iconVariantChanged = true;
    iconVariant.set(next);
    activeIconVariant.set(next);
    void Storage.setItem(iconVariantKey, next).catch(() => {});
  }
  // Keep the stored values readable by older clients sharing this profile.
  let styleChanged = false;
  void Storage.getItem(uiVersionKey)
    .then((stored) => {
      if (!styleChanged)
        uiVersion.set(stored === "next" ? "colorful" : "minimalist");
    })
    .catch(() => {});
  function changeUiVersion(next: UiVersion) {
    styleChanged = true;
    uiVersion.set(next);
    void Storage.setItem(
      uiVersionKey,
      next === "colorful" ? "next" : "legacy",
    ).catch(() => {});
  }
  void Storage.getItem(paletteKey)
    .then((stored) => {
      const id = paletteIds.find((candidate) => candidate === stored);
      if (id) paletteId.set(id);
    })
    .catch(() => {});
  void Storage.getItem(flavorKey)
    .then((stored) => {
      const name = flavors.find((candidate) => candidate === stored);
      if (name) flavor.set(name);
    })
    .catch(() => {});
  function changePalette(next: PaletteId) {
    paletteId.set(next);
    void Storage.setItem(paletteKey, next).catch(() => {});
  }
  function changeFlavor(next: Flavor) {
    flavor.set(next);
    void Storage.setItem(flavorKey, next).catch(() => {});
  }
  const fonts = signal({ interface: "", mono: "" });
  void Storage.getItem(chatRailKey)
    .then((value) => chatRail.set(value === "true"))
    .catch(() => {});
  let tilingChanged = false;
  void Storage.getItem(scrollableTilingKey)
    .then((value) => {
      if (!tilingChanged) scrollableTiling.set(value === "true");
    })
    .catch(() => {});
  void Storage.getItem(fontsKey)
    .then((value) => {
      if (!value) return;
      const saved = JSON.parse(value);
      if (typeof saved.interface === "string" && typeof saved.mono === "string")
        fonts.set({
          interface: saved.interface.slice(0, 100),
          mono: saved.mono.slice(0, 100),
        });
    })
    .catch(() => {});
  function changeChatRail(next: boolean) {
    chatRail.set(next);
    void Storage.setItem(chatRailKey, String(next)).catch(() => {});
  }
  function changeScrollableTiling(next: boolean) {
    tilingChanged = true;
    scrollableTiling.set(next);
    void Storage.setItem(scrollableTilingKey, String(next)).catch(() => {});
  }
  function changeFonts(next: { interface: string; mono: string }) {
    const normalized = {
      interface: next.interface.slice(0, 100),
      mono: next.mono.slice(0, 100),
    };
    fonts.set(normalized);
    void Storage.setItem(fontsKey, JSON.stringify(normalized)).catch(() => {});
  }
  const chatWidth = signal<ChatWidth>("standard");
  void Storage.getItem(chatWidthKey)
    .then((stored) => {
      if (
        stored === "extra-narrow" ||
        stored === "compact" ||
        stored === "wide" ||
        stored === "standard"
      )
        chatWidth.set(stored);
    })
    .catch(() => {});
  function changeChatWidth(width: ChatWidth) {
    chatWidth.set(width);
    void Storage.setItem(chatWidthKey, width).catch(() => {});
  }
  void Storage.getItem(themeKey)
    .then((stored) => {
      if (stored === "dark" || stored === "light") {
        theme.set(stored);
        setColorScheme(stored);
      }
    })
    .catch(() => {});
  function changeTheme(next: Theme) {
    theme.set(next);
    setColorScheme(next);
    void Storage.setItem(themeKey, next).catch(() => {});
  }
  return {
    theme,
    fonts,
    chatWidth,
    chatRail,
    scrollableTiling,
    paletteId,
    flavor,
    uiVersion,
    iconVariant,
    changeTheme,
    changePalette,
    changeFlavor,
    changeFonts,
    changeChatWidth,
    changeChatRail,
    changeScrollableTiling,
    changeUiVersion,
    changeIconVariant,
  };
}
