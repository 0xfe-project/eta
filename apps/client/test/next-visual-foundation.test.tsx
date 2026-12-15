import type { NextTransitionKind } from "../src/shared/motion";
import { expect, open, test } from "nsh/test";
import { nextTransition } from "../src/shared/motion";
import { nextElevation, palette } from "../src/shared/theme";
import { radius } from "../src/shared/tokens";

const fixture = "./fixtures/next-visual-foundation.tsx";

function luminance(hex: string): number {
  const clean = hex.replace("#", "");
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgba(hex: string): string {
  return hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();
}

test("VIS-01 & VIS-02: Light 4-step grayscale ladder, Catppuccin Latte, Dark contrast, and concentric radii", () => {
  const lightEl = nextElevation(palette("light"));
  expect(lightEl.isDark).toBe(false);
  expect(lightEl.canvas).toBe("#ffffff");
  expect(lightEl.surface).toBe("#f5f6f8");
  expect(lightEl.recessed).toBe("#eef0f4");
  expect(lightEl.input).toBe("#e9ecf2");
  expect(lightEl.railBorder).toBe("#e2e5ec");
  expect(lightEl.cardStyle.borderWidth).toBeUndefined();
  expect(luminance(lightEl.canvas)).toBeGreaterThan(luminance(lightEl.surface));
  expect(luminance(lightEl.surface)).toBeGreaterThan(
    luminance(lightEl.recessed),
  );
  expect(luminance(lightEl.recessed)).toBeGreaterThan(luminance(lightEl.input));

  const latteEl = nextElevation(palette("light", "catppuccin", "mocha"));
  expect(latteEl.isDark).toBe(false);
  const latteSteps = new Set([
    latteEl.canvas,
    latteEl.surface,
    latteEl.recessed,
    latteEl.input,
  ]);
  expect(latteSteps.size).toBe(4);
  expect(luminance(latteEl.canvas)).toBeGreaterThan(luminance(latteEl.surface));
  expect(luminance(latteEl.surface)).toBeGreaterThan(
    luminance(latteEl.recessed),
  );
  expect(luminance(latteEl.recessed)).toBeGreaterThan(luminance(latteEl.input));

  const darkEl = nextElevation(palette("dark"));
  expect(darkEl.isDark).toBe(true);
  expect(luminance(darkEl.card)).toBeGreaterThan(luminance(darkEl.recessed));
  expect(luminance(darkEl.recessed)).toBeGreaterThan(luminance(darkEl.canvas));

  expect(radius).toEqual({
    none: 0,
    xs: 4,
    sm: 6,
    md: 8,
    lg: 12,
    pill: 99,
  });
  expect(radius.none).toBeLessThan(radius.xs);
  expect(radius.xs).toBeLessThan(radius.sm);
  expect(radius.sm).toBeLessThan(radius.md);
  expect(radius.md).toBeLessThan(radius.lg);
  expect(radius.lg).toBeLessThan(radius.pill);
});

test("MOT-01 & MOT-02: nextTransition honors 180-220ms budget and reduceMotion()", () => {
  const kinds: NextTransitionKind[] = [
    "hover",
    "control",
    "seg",
    "toggle",
    "toggleTrack",
    "chevron",
  ];
  for (const kind of kinds) {
    const active = nextTransition(kind, false);
    expect(typeof active.transitionDuration).toBe("number");
    expect(active.transitionDuration as number).toBeGreaterThanOrEqual(180);
    expect(active.transitionDuration as number).toBeLessThanOrEqual(220);
    expect(typeof active.transitionProperty).toBe("string");
    expect(active.transitionProperty).not.toContain("width");
    expect(nextTransition(kind, true)).toEqual({});
  }
});

test("CHR-03, CHR-04, MOT-01, MOT-02: NextButton, NextIconButton, NextToggle, SegControl, NextCollapsible & localized NextModal", async () => {
  const app = await open(fixture, {
    width: 800,
    height: 640,
    locale: "zh-CN",
    colorScheme: "light",
  });

  await app.waitFor("id:vf-root");
  await app.waitFor("id:vf-seg-indicator");

  // Busy button displays spinner and disables interaction
  expect(app.shows("id:vf-btn-busy-spinner")).toBe(true);
  expect(app.enabled("id:vf-btn-busy")).toBe(false);
  await app.press("id:vf-icon-btn");
  expect(app.texts()).toContain("busy:0 icon:1 seg:alpha");

  // SegControl indicator tracks active tab dimensions without shifting outer track width
  const segBefore = app.layout("id:vf-seg")!;
  const alphaTab = app.layout("role:tab[Alpha]")!;
  const betaTab = app.layout("role:tab[Beta Longer]")!;
  expect(Math.round(app.layout("id:vf-seg-indicator")!.width)).toBe(
    Math.round(alphaTab.width),
  );
  await app.press("role:tab[Beta Longer]");
  await app.waitUntil(
    () =>
      Math.round(app.layout("id:vf-seg-indicator")!.width) ===
      Math.round(betaTab.width),
  );
  expect(app.accessibility("role:tab[Beta Longer]")?.selected).toBe(true);
  expect(app.layout("id:vf-seg")!.width).toBe(segBefore.width);
  await app.press("role:tab[Alpha]");
  await app.waitUntil(
    () =>
      Math.round(app.layout("id:vf-seg-indicator")!.width) ===
      Math.round(alphaTab.width),
  );

  // NextToggle sm (28x16 / 12x12 knob) and md (36x20 / 16x16 knob) toggle checked state & track fill
  const light = palette("light");
  expect(app.layout("id:vf-toggle-sm")?.width).toBe(28);
  expect(app.layout("id:vf-toggle-sm")?.height).toBe(16);
  expect(app.layout("id:vf-toggle-sm-knob")?.width).toBe(12);
  expect(app.layout("id:vf-toggle-md")?.width).toBe(36);
  expect(app.layout("id:vf-toggle-md")?.height).toBe(20);
  expect(app.layout("id:vf-toggle-md-knob")?.width).toBe(16);
  expect(app.viewStyle("id:vf-toggle-sm")?.backgroundColor).toBe(
    rgba(light.strong),
  );
  await app.press("id:vf-toggle-sm");
  await app.waitUntil(
    () => app.accessibility("id:vf-toggle-sm")?.checked === "true",
  );
  expect(app.viewStyle("id:vf-toggle-sm")?.backgroundColor).toBe(
    rgba(light.button),
  );
  await app.press("id:vf-toggle-md");
  await app.waitUntil(
    () => app.accessibility("id:vf-toggle-md")?.checked === "true",
  );
  expect(app.viewStyle("id:vf-toggle-md")?.backgroundColor).toBe(
    rgba(light.button),
  );

  // NextCollapsible mounts when open and unmounts when closed
  expect(app.shows("id:vf-collapsible-child")).toBe(false);
  await app.press("id:vf-btn-danger");
  await app.waitFor("id:vf-collapsible-child");
  await app.press("id:vf-btn-danger");
  await app.waitUntil(() => !app.shows("id:vf-collapsible-child"));

  // NextModal close button uses localized zh-CN accessibility label ("关闭", never "Close")
  await app.press("id:vf-btn-secondary");
  await app.waitFor("id:vf-modal");
  expect(app.shows("label:Close")).toBe(false);
  expect(app.shows("label:关闭")).toBe(true);
  await app.press("label:关闭");
  await app.waitUntil(() => !app.shows("id:vf-modal"));
});
