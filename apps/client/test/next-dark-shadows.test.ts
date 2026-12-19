import { themeIds } from "@eta/client-contracts/themes";
import { expect, test } from "nsh/test";
import { flavors, mixHex } from "../src/shared/palettes";
import { nextElevation, nextShadowFor, palette } from "../src/shared/theme";
import { nextShadow } from "../src/shared/tokens";

function expectedRgb(surfaceHex: string): [number, number, number] {
  const darkened = mixHex("#000000", surfaceHex, 0.5).replace("#", "");
  return [
    Number.parseInt(darkened.slice(0, 2), 16),
    Number.parseInt(darkened.slice(2, 4), 16),
    Number.parseInt(darkened.slice(4, 6), 16),
  ];
}

function parseAlpha(rgba: string): number {
  const match = rgba.match(/rgba\(\d+,\s*\d+,\s*\d+,\s*([\d.]+)\)/);
  return match ? Number.parseFloat(match[1]) : Number.NaN;
}

test("Default Light and light palettes keep exact nextShadow.light and c.scrim", () => {
  const defaultLight = palette("light");
  expect(nextShadowFor(defaultLight)).toBe(nextShadow.light);
  expect(nextElevation(defaultLight).shadow).toBe(nextShadow.light);
  expect(nextElevation(defaultLight).scrim).toBe(defaultLight.scrim);

  for (const id of ["catppuccin", ...themeIds] as const) {
    const c = palette("light", id);
    expect(nextShadowFor(c)).toBe(nextShadow.light);
    expect(nextElevation(c).shadow).toBe(nextShadow.light);
    expect(nextElevation(c).scrim).toBe(c.scrim);
  }
});

test("Default Dark (#0c0c0d) keeps exact nextShadow.dark and 0.64 black scrim", () => {
  const defaultDark = palette("dark");
  expect(defaultDark.canvas.toLowerCase()).toBe("#0c0c0d");
  expect(nextShadowFor(defaultDark)).toBe(nextShadow.dark);
  expect(nextElevation(defaultDark).shadow).toBe(nextShadow.dark);
  expect(nextElevation(defaultDark).scrim).toBe("rgba(0, 0, 0, 0.64)");
});

test("non-default dark palettes emit hue-tinted, softer-opacity shadows and scrims", () => {
  const palettes = [
    ...themeIds.map((id) => palette("dark", id)),
    ...flavors.map((flavor) => palette("dark", "catppuccin", flavor)),
  ];

  for (const c of palettes) {
    const [r, g, b] = expectedRgb(c.surface);
    const expectedColor = (alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

    const shadow = nextShadowFor(c);
    const el = nextElevation(c);

    expect(el.isDark).toBe(true);
    expect(el.shadow).toEqual(shadow);

    // Hue-tinted (not pure black) with restrained opacities and tighter blur radii
    expect(r + g + b).toBeGreaterThan(0);
    expect(shadow.btn[0]).toEqual({
      x: 0,
      y: 1,
      blur: 4,
      spread: -1,
      color: expectedColor(0.11),
    });
    expect(shadow.btn[1]).toEqual({
      x: 0,
      y: 1,
      blur: 2,
      color: expectedColor(0.08),
    });
    expect(shadow.primary[0]).toEqual({
      x: 0,
      y: 1,
      blur: 4,
      color: expectedColor(0.12),
    });
    expect(shadow.float[0]).toEqual({
      x: 0,
      y: 12,
      blur: 28,
      spread: -6,
      color: expectedColor(0.24),
    });
    expect(shadow.float[1]).toEqual({
      x: 0,
      y: 4,
      blur: 10,
      spread: -2,
      color: expectedColor(0.14),
    });
    expect(shadow.composer[0]).toEqual({
      x: 0,
      y: 1,
      blur: 5,
      color: expectedColor(0.11),
    });
    expect(shadow.boardDetail[0]).toEqual({
      x: -6,
      y: 0,
      blur: 18,
      color: expectedColor(0.14),
    });

    // Softer opacity and tighter blur than Default Dark
    expect(parseAlpha(shadow.btn[0].color)).toBeLessThan(
      parseAlpha(nextShadow.dark.btn[0].color),
    );
    expect(parseAlpha(shadow.float[0].color)).toBeLessThan(
      parseAlpha(nextShadow.dark.float[0].color),
    );
    expect(shadow.float[0].blur).toBeLessThan(nextShadow.dark.float[0].blur);
    expect(shadow.boardDetail[0].blur).toBeLessThan(
      nextShadow.dark.boardDetail[0].blur,
    );

    // Harmonized scrim
    expect(el.scrim).toBe(expectedColor(0.46));
  }
});
