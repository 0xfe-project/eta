import type { TextStyle, ViewStyle } from "nsh";
import type { Flavor, PaletteId } from "./palettes";
import type { DensityName } from "./tokens";
import { context } from "nsh";
import inter from "../../assets/InterVariable.woff2";
import { catppuccin, mixHex, shared } from "./palettes";
import { border, densities, focus, nextShadow } from "./tokens";

/** The family name inside every AKRDWGSCNFM file, the whole faces and their common-character cuts
 * alike (`fonts/app-fonts.ts` registers them before the app mounts; scripts/subset-fonts.ts checks
 * the name). */
const dwg = "AKR DWG SC NFM";

export const light = {
  canvas: "#ffffff",
  surface: "#f6f6f7",
  selected: "#ededef",
  /** The line of a focused or chosen thing: the box being typed in, the selected chip. Never a
   * resting line (that is `border`). */
  ink: "#121214",
  muted: "#5f5f66",
  mutedInk: "#45454a",
  faint: "#6e6e76",
  /** The resting line of a container: a box, a row, a chip. One line round the surfaces of a group,
   * so they read as one column and not as unrelated boxes. */
  border: "#e3e3e6",
  /** The line of a hovered container, or of a small control (a checkbox square, an icon button).
   * Never a resting container's line: one step darker at rest makes that box the odd one out of
   * its group. */
  strong: "#c8c8ce",
  button: "#161618",
  buttonInk: "#ffffff",
  blue: "#0969da",
  blueFill: "#e8f3ff",
  green: "#0a7a3e",
  greenFill: "#e6f6ec",
  /** The design's state-warning: a warning's border, mark or line of text. */
  warning: "#9a5b00",
  /** The design's state-warning-ink: text on or beside a warning. */
  warningInk: "#824b00",
  /** The ground of a warning (a status chip, a draft that lost its connection). */
  warningFill: "#fef4e0",
  /** The border of a warning bar (state-warning at 40%). */
  warningLine: "#b46d0066",
  red: "#c81e2c",
  redFill: "#fdecee",
  /** The design's --color-ring: the keyboard focus ring. */
  ring: "#6e6e76",
  /** A row's ground between `canvas` and `selected`: hovered or pressed in a list. */
  selectedSoft: "#ededef99",
  /** The design's --color-overlay: the foreground at 3%, a faint wash over a part. */
  overlay: "#12121408",
  /** The scrim of a desktop dialog (12%). */
  scrim: "#0c0c0d1f",
  /** The foreground at 16%: the scrim of phone sheets, tablet drawers and
   * tablet dialogs. Desktop dialogs use `scrim`. */
  sheetScrim: "#12121429",
  /** The design's --color-highlight: what a search matched, marked. */
  highlight: "#fce99f",
};

const dark: typeof light = {
  canvas: "#0c0c0d",
  surface: "#151517",
  selected: "#222226",
  ink: "#f5f5f7",
  muted: "#9e9ea6",
  mutedInk: "#ccccd1",
  faint: "#87878f",
  border: "#2a2a2e",
  strong: "#52525a",
  button: "#f5f5f7",
  buttonInk: "#0e0e10",
  blue: "#6cb6ff",
  blueFill: "#132942",
  green: "#56d388",
  greenFill: "#132c1f",
  warning: "#eab354",
  warningInk: "#f2c16b",
  warningFill: "#2e2313",
  warningLine: "#eab35466",
  red: "#ff7b86",
  redFill: "#381a21",
  ring: "#9e9ea6",
  selectedSoft: "#22222699",
  overlay: "#f5f5f708",
  scrim: "#00000052",
  sheetScrim: "#050506a6",
  highlight: "#5e4d16",
};

export const Palette = context<() => typeof light>(() => light);

/** The colors of `mode` in a palette: `default` is the app's own; Catppuccin is Latte in light and
 * the chosen `flavor` in dark; the other palettes have one light and one dark. */
export const palette = (
  mode: "light" | "dark",
  paletteId: PaletteId = "default",
  flavor: Flavor = "mocha",
) =>
  paletteId === "catppuccin"
    ? mode === "dark"
      ? catppuccin.dark[flavor]
      : catppuccin.light
    : paletteId === "default"
      ? mode === "dark"
        ? dark
        : light
      : shared[paletteId][mode];

export function colors() {
  return Palette();
}

/** Whether the active palette has a dark canvas (used to select light/dark surface shadows and duotone mix). */
export function isDarkCanvas(canvasHex: string): boolean {
  const hex = canvasHex.replace("#", "");
  if (hex.length < 6) return false;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

/** Semantic accent hues for `KubaiIcon` across light and dark modes. */
export interface NextIconHues {
  violet: string;
  teal: string;
  indigo: string;
  slate: string;
  darkSlate: string;
}

const nextIconHuesLight: NextIconHues = {
  violet: "#7c3aed",
  teal: "#0d9488",
  indigo: "#6366f1",
  slate: "#64748b",
  darkSlate: "#475569",
};

const nextIconHuesDark: NextIconHues = {
  violet: "#a78bfa",
  teal: "#2dd4bf",
  indigo: "#818cf8",
  slate: "#94a3b8",
  darkSlate: "#a1a1aa",
};

/** Returns light-mode or dark-mode legible Kubai semantic icon hues. */
export function nextIconHues(isDark: boolean): NextIconHues {
  return isDark ? nextIconHuesDark : nextIconHuesLight;
}

interface NextShadowEntry {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread?: number;
  readonly color: string;
}

interface NextShadowSet {
  readonly btn: readonly NextShadowEntry[];
  readonly primary: readonly NextShadowEntry[];
  readonly float: readonly NextShadowEntry[];
  readonly composer: readonly NextShadowEntry[];
  readonly boardDetail: readonly NextShadowEntry[];
}

function darkPaletteRgba(c: typeof light, alpha: number): string {
  const hex = mixHex("#000000", c.surface, 0.5).replace("#", "");
  if (hex.length < 6) return `rgba(0, 0, 0, ${alpha})`;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Palette-aware shadow tokens for Next UI (`src/next/`).
 *
 * - Light palettes and Default Dark (`#0c0c0d`) keep `nextShadow.light` / `nextShadow.dark` 100% unchanged.
 * - Non-default dark palettes derive a palette-harmonized hue from `c.surface` with restrained opacities
 *   and tighter blur radii, since cards, buttons, and popovers already use tonal elevation + 1px borders.
 */
export function nextShadowFor(c: typeof light): NextShadowSet {
  if (!isDarkCanvas(c.canvas)) return nextShadow.light;
  if (c.canvas.toLowerCase() === "#0c0c0d") return nextShadow.dark;
  const rgba = (alpha: number) => darkPaletteRgba(c, alpha);
  return {
    btn: [
      { x: 0, y: 1, blur: 4, spread: -1, color: rgba(0.11) },
      { x: 0, y: 1, blur: 2, color: rgba(0.08) },
    ],
    primary: [{ x: 0, y: 1, blur: 4, color: rgba(0.12) }],
    float: [
      { x: 0, y: 12, blur: 28, spread: -6, color: rgba(0.24) },
      { x: 0, y: 4, blur: 10, spread: -2, color: rgba(0.14) },
    ],
    composer: [{ x: 0, y: 1, blur: 5, color: rgba(0.11) }],
    boardDetail: [{ x: -6, y: 0, blur: 18, color: rgba(0.14) }],
  };
}

/**
 * Multi-step tonal elevation tokens for Next UI (`src/next/`).
 *
 * - Light mode keeps every surface, border, and shadow 100% identical to `light` / `nextShadow.light`.
 * - Dark mode establishes a clear tonal elevation ladder (`canvas` < `recessed` < `card` < `popover` < `cardHover`)
 *   with crisp subtle 1px borders and ambient drop shadows, supporting both the default dark palette
 *   and custom dark palettes (Catppuccin, Nord, Tokyo Night, etc.).
 */
export interface NextElevation {
  isDark: boolean;
  canvas: string;
  recessed: string;
  card: string;
  cardHover: string;
  cardActive: string;
  popover: string;
  input: string;
  cardBorder: string;
  cardBorderHover: string;
  surfaceBorder: string;
  popoverBorder: string;
  railBorder: string;
  scrim: string;
  badgeInk: string;
  shadow: NextShadowSet;
  cardStyle: ViewStyle;
  /** Border-matched transparent style for inactive controls that toggle `cardStyle`. */
  cardGhostStyle: ViewStyle;
  surfaceStyle: ViewStyle;
  popoverStyle: ViewStyle;
  composerStyle: ViewStyle;
}

/** Compute Next UI tonal elevation surfaces, borders, and shadows from the active palette. */
export function nextElevation(c: typeof light): NextElevation {
  const isDark = isDarkCanvas(c.canvas);
  if (!isDark) {
    const shadow = nextShadow.light;
    return {
      isDark: false,
      canvas: c.canvas,
      recessed: c.surface,
      card: c.canvas,
      cardHover: c.selectedSoft,
      cardActive: c.selected,
      popover: c.canvas,
      input: c.surface,
      cardBorder: "transparent",
      cardBorderHover: c.strong,
      surfaceBorder: "transparent",
      popoverBorder: "transparent",
      railBorder: "transparent",
      scrim: c.scrim,
      badgeInk: "#ffffff",
      shadow,
      cardStyle: {
        backgroundColor: c.canvas,
        boxShadow: [...shadow.btn],
      },
      cardGhostStyle: {
        backgroundColor: "transparent",
      },
      surfaceStyle: {
        backgroundColor: c.surface,
      },
      popoverStyle: {
        backgroundColor: c.canvas,
        boxShadow: [...shadow.float],
      },
      composerStyle: {
        backgroundColor: c.canvas,
        borderWidth: border.hair,
        borderColor: c.border,
        boxShadow: [...shadow.composer],
      },
    };
  }

  const isDefaultDark = c.canvas.toLowerCase() === "#0c0c0d";
  const shadow = nextShadowFor(c);
  const recessed = isDefaultDark ? "#131315" : mixHex(c.ink, c.canvas, 0.05);
  const card = isDefaultDark ? "#1b1b1e" : mixHex(c.ink, c.canvas, 0.09);
  const cardHover = isDefaultDark ? "#252529" : mixHex(c.ink, c.canvas, 0.14);
  const cardActive = isDefaultDark ? "#2d2d32" : mixHex(c.ink, c.canvas, 0.18);
  const popover = isDefaultDark ? "#212125" : mixHex(c.ink, c.canvas, 0.12);
  const input = isDefaultDark ? "#151517" : mixHex(c.ink, c.canvas, 0.06);
  const cardBorder = isDefaultDark ? "#333338" : c.border;
  const cardBorderHover = isDefaultDark ? "#47474e" : c.strong;
  const surfaceBorder = isDefaultDark
    ? "#252529"
    : mixHex(c.border, c.canvas, 0.65);
  const popoverBorder = isDefaultDark ? "#3c3c42" : c.strong;
  const railBorder = isDefaultDark ? "#212124" : c.border;

  return {
    isDark: true,
    canvas: c.canvas,
    recessed,
    card,
    cardHover,
    cardActive,
    popover,
    input,
    cardBorder,
    cardBorderHover,
    surfaceBorder,
    popoverBorder,
    railBorder,
    scrim: isDefaultDark ? "rgba(0, 0, 0, 0.64)" : darkPaletteRgba(c, 0.46),
    badgeInk: isDefaultDark ? "#0a0a0a" : c.canvas,
    shadow,
    cardStyle: {
      backgroundColor: card,
      borderWidth: border.hair,
      borderColor: cardBorder,
      boxShadow: [...shadow.btn],
    },
    cardGhostStyle: {
      backgroundColor: "transparent",
      borderWidth: border.hair,
      borderColor: "transparent",
    },
    surfaceStyle: {
      backgroundColor: recessed,
      borderWidth: border.hair,
      borderColor: surfaceBorder,
    },
    popoverStyle: {
      backgroundColor: popover,
      borderWidth: border.hair,
      borderColor: popoverBorder,
      boxShadow: [...shadow.float],
    },
    composerStyle: {
      backgroundColor: popover,
      borderWidth: border.hair,
      borderColor: popoverBorder,
      boxShadow: [...shadow.composer],
    },
  };
}

/** The design's keyboard focus, in `ring`: 2px outside the view, or `inset` 1px inside it for a
 * row against an edge that would cut a ring outside it off (tokens.ts `focus`).
 * Only keyboard focus shows it (`focusVisibleStyle`); a press shows none. */
export function focusRing(
  c: typeof light,
  kind: "ring" | "inset" = "ring",
): ViewStyle {
  return {
    ...(kind === "inset"
      ? { ...focus.ringInset, borderColor: c.ring }
      : focus.ring),
    outlineColor: c.ring,
  };
}

export const row: ViewStyle = { flexDirection: "row", alignItems: "center" };

export const grow: ViewStyle = { flex: 1, minWidth: 0, minHeight: 0 };

export const fill: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

/** The face the app ships, AKR DWG SC NFM (THIRD_PARTY_NOTICES.md), first in both stacks as
 * in the web app: interface text and monospace text alike. A font chosen in Appearance goes in
 * front of it (`fontFamily`). */
export const appFont = dwg;

const defaultFont = `${dwg}, ${inter}, system-ui, sans-serif`;

/** The fallback of every monospace surface: the shipped face, then the system's monospace. */
const defaultMonoFont = `${dwg}, ui-monospace, monospace`;

/** Next UI (Colorful) typography stacks (Plus Jakarta Sans + MiSans VF + Commit Mono). */
export const nextSansFont =
  '"Plus Jakarta Sans", "MiSans VF", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
export const nextMonoFont =
  '"Commit Mono", "MiSans VF", ui-monospace, SFMono-Regular, Menlo, monospace';

export const Fonts = context<() => { interface: string; mono: string }>(() => ({
  interface: "",
  mono: "",
}));

export function fontFamily(family: string, fallback = defaultFont) {
  if (!family.trim()) return fallback;
  return `${JSON.stringify(family.trim())}, ${fallback}`;
}

/** A monospace surface's stack: the monospace font chosen in Appearance, then the interface font
 * (an empty monospace setting follows it, as Settings says and as the web app does), then
 * `fallback` (defaults to `defaultMonoFont`). */
export function monoFontFamily(
  fonts: { interface: string; mono: string },
  fallback = defaultMonoFont,
) {
  return fontFamily(fonts.mono, fontFamily(fonts.interface, fallback));
}

export type Layout = "desktop" | "tablet" | "phone";

/** The layout the app is drawn in, for what follows it everywhere (the type scale). */
export const Screen = context<() => Layout>(() => "desktop");

/**
 * How tightly the part of the app around is drawn (tokens.ts `densities`): `regular` unless a
 * part says `compact` at its root. `Label`, `Button`, `Icon`, `AgentFace` and the editors take
 * their defaults from it.
 * @public
 */
export const Density = context<() => DensityName>(() => "regular");

/** The defaults of the density around, inside a reactive scope: `const d = densityDefaults();`
 * then `props.size ?? d().icon`. */
export function densityDefaults() {
  const density = Density();
  return () => densities[density()];
}

/** A role of text. Text takes one of these, never a number: each role's size
 * and line height per layout are set once, in `typeScale`. */
export type TextVariant =
  | "caption"
  | "small"
  | "body"
  | "subtitle"
  | "title"
  | "display";

/** `line` is the line height of interface text (labels, rows, buttons);
 * `prose` the roomier one of running text (Markdown: messages, descriptions). */
export interface TextFace {
  size: number;
  line: number;
  prose: number;
}

const face = (size: number, line: number, prose: number): TextFace => ({
  size,
  line,
  prose,
});

/** The type scale. Phones read one step larger in the three smallest roles.
 * - caption: times, counts, badges, metadata
 * - small: list rows, secondary text, help
 * - body: running text, buttons, inputs
 * - subtitle: section and dialog titles, Markdown headings
 * - title: page and detail titles
 * - display: only the connection page's and empty states' artwork */
const typeScale: Record<TextVariant, Record<Layout, TextFace>> = {
  caption: {
    desktop: face(10, 14, 16),
    tablet: face(10, 14, 16),
    phone: face(11, 15, 16),
  },
  small: {
    desktop: face(12, 16, 18),
    tablet: face(12, 16, 18),
    phone: face(13, 18, 20),
  },
  body: {
    desktop: face(14, 20, 22),
    tablet: face(14, 20, 22),
    phone: face(15, 21, 22),
  },
  subtitle: {
    desktop: face(16, 22, 24),
    tablet: face(16, 22, 24),
    phone: face(16, 22, 24),
  },
  title: {
    desktop: face(20, 26, 28),
    tablet: face(20, 26, 28),
    phone: face(20, 26, 28),
  },
  display: {
    desktop: face(30, 36, 36),
    tablet: face(30, 36, 36),
    phone: face(30, 36, 36),
  },
};

/** Whether the part of the app around is compact, inside a reactive scope, for a component whose
 * regular look is not the regular defaults (a 28px control): `const compact = inCompact();`. */
export function inCompact() {
  const density = Density();
  return () => density() === "compact";
}

/** The type scale in the current layout: `const type = textFaces();` then
 * `fontSize: type("small").size`, inside a reactive scope. */
export function textFaces() {
  const layout = Screen();
  return (variant: TextVariant): TextFace => typeScale[variant][layout()];
}

/** `{ fontSize, lineHeight }` of a role, for a style that is not a `Label`
 * (a text input, a TextView's styles). */
export function textStyle(face: TextFace, leading: "line" | "prose" = "line") {
  return { fontSize: face.size, lineHeight: face[leading] };
}

/** The text style of a grouped `Select`'s group header. NSH draws its own text there, so without
 * the style it falls back to the platform default font; this gives a group title the client's
 * interface font and a section label's colour and size (`Label variant="caption" tone="muted"`).
 * Shared by `LayoutSelect` and `ModelSelect` so every grouped select inherits it. */
export function groupHeaderStyle(
  face: TextFace,
  fonts: { interface: string; mono: string },
  c: typeof light,
): TextStyle {
  return {
    fontFamily: fontFamily(fonts.interface),
    color: c.muted,
    fontSize: face.size,
    lineHeight: face.line,
  };
}
