import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import {
  createAppearancePreferences,
  iconVariantPreference,
} from "../src/app/appearance-preferences";
import { resolveKubaiSvg } from "../src/next/ui/kubai-icon";
import { mixHex } from "../src/shared/palettes";
import { light } from "../src/shared/theme";

const iconVariantKey = "eta.appearance.iconVariant";

test("appearance preferences default iconVariant to 'colorful', persist 'duotone'/'mono', and ignore invalid stored values", async () => {
  await Storage.removeItem(iconVariantKey);
  const prefs = createAppearancePreferences();
  expect(prefs.iconVariant()).toBe("colorful");
  expect(iconVariantPreference()).toBe("colorful");

  prefs.changeIconVariant("duotone");
  expect(prefs.iconVariant()).toBe("duotone");
  expect(iconVariantPreference()).toBe("duotone");
  expect(await Storage.getItem(iconVariantKey)).toBe("duotone");

  prefs.changeIconVariant("mono");
  expect(prefs.iconVariant()).toBe("mono");
  expect(iconVariantPreference()).toBe("mono");
  expect(await Storage.getItem(iconVariantKey)).toBe("mono");

  // Reload with valid stored value
  await Storage.setItem(iconVariantKey, "duotone");
  const reloaded = createAppearancePreferences();
  await new Promise((r) => setTimeout(r, 10));
  expect(reloaded.iconVariant()).toBe("duotone");
  expect(iconVariantPreference()).toBe("duotone");

  // Reload with invalid stored value -> stays at default "colorful"
  await Storage.setItem(iconVariantKey, "neon-glow");
  const invalidReload = createAppearancePreferences();
  await new Promise((r) => setTimeout(r, 10));
  expect(invalidReload.iconVariant()).toBe("colorful");
  expect(iconVariantPreference()).toBe("colorful");

  await Storage.removeItem(iconVariantKey);
});

test("KubaiIcon renders colorful duotone in 'colorful', neutral duotone in 'duotone', and neutral single-color line in 'mono'", () => {
  // 'chat' has spec.hue = { token: "blue" }
  const colorful = resolveKubaiSvg({
    name: "chat",
    size: 16,
    pal: light,
    variant: "colorful",
  });
  expect(colorful.primary).toBe(light.blue);
  expect(colorful.secondary).toBe(mixHex(light.blue, "#ffffff", 0.36));
  expect(colorful.svg).toContain(`fill="${colorful.secondary}"`);
  expect(colorful.svg).toContain(`fill="${light.blue}"`);

  const duotone = resolveKubaiSvg({
    name: "chat",
    size: 16,
    pal: light,
    variant: "duotone",
  });
  expect(duotone.primary).toBe(light.mutedInk);
  expect(duotone.secondary).toBe(mixHex(light.mutedInk, "#ffffff", 0.36));
  expect(duotone.svg).toContain(`fill="${duotone.secondary}"`);
  expect(duotone.svg).toContain(`fill="${light.mutedInk}"`);

  const mono = resolveKubaiSvg({
    name: "chat",
    size: 16,
    pal: light,
    variant: "mono",
  });
  expect(mono.primary).toBe(light.mutedInk);
  expect(mono.svg).toContain(`stroke="${light.mutedInk}"`);
  expect(mono.svg).toContain('fill="none"');
  expect(mono.svg).not.toContain(`fill="${mono.secondary}"`);
  expect(mono.svg).toContain('viewBox="0 0 24 24"');
});

test("KubaiIcon preserves explicit status tone overrides ('red', 'warning', 'green', 'blue') in 'duotone' and 'mono'", () => {
  const tones = ["red", "warning", "green", "blue"] as const;
  for (const tone of tones) {
    const duotone = resolveKubaiSvg({
      name: "warning",
      size: 16,
      pal: light,
      variant: "duotone",
      tone,
    });
    expect(duotone.primary).toBe(light[tone]);
    expect(duotone.secondary).toBe(mixHex(light[tone], "#ffffff", 0.36));
    expect(duotone.svg).toContain(`fill="${duotone.secondary}"`);
    expect(duotone.svg).toContain(`fill="${light[tone]}"`);

    const mono = resolveKubaiSvg({
      name: "warning",
      size: 16,
      pal: light,
      variant: "mono",
      tone,
    });
    expect(mono.primary).toBe(light[tone]);
    expect(mono.svg).toContain(`stroke="${light[tone]}"`);
    expect(mono.svg).toContain('fill="none"');
    expect(mono.svg).not.toContain(`fill="${mono.secondary}"`);
  }
});

test("KubaiIcon keeps hover animation CSS in all 3 variants", () => {
  for (const variant of ["colorful", "duotone", "mono"] as const) {
    const res = resolveKubaiSvg({
      name: "refresh",
      size: 16,
      pal: light,
      variant,
      hovered: true,
      playSeq: 1,
    });
    expect(res.svg).toContain("<style>@keyframes");
  }
});

test("KubaiIcon renders compact single-stroke loader arc cleanly", () => {
  const res = resolveKubaiSvg({
    name: "loader",
    size: 12,
    pal: light,
    variant: "colorful",
    tone: "buttonInk",
  });
  expect(res.primary).toBe(light.buttonInk);
  expect(res.svg).toContain('viewBox="0 0 24 24"');
  expect(res.svg).toContain('width="12" height="12"');
  expect(res.svg).toContain(`stroke="${light.buttonInk}"`);
});
