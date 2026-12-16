import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const bannersFixture = "./fixtures/next-status-banners.tsx";
const tasksFixture = "./fixtures/next-tasks-tab.tsx";

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

function assertNoPastelFill(
  bg: string | null | undefined,
  scheme: "light" | "dark",
  label: string,
) {
  const pal = palette(scheme);
  const pastelFills = [
    rgbaHex(pal.greenFill),
    rgbaHex(pal.redFill),
    rgbaHex(pal.blueFill),
    rgbaHex(pal.warningFill),
  ];
  expect({
    label,
    scheme,
    bg,
    isPastel: pastelFills.includes((bg ?? "").toLowerCase()),
  }).toEqual({
    label,
    scheme,
    bg,
    isPastel: false,
  });
}

function assertAlignedWithBanner(
  app: Awaited<ReturnType<typeof open>>,
  baselineSelector: string,
  targetSelector: string,
) {
  const base = app.layout(baselineSelector);
  const target = app.layout(targetSelector);
  expect(base).not.toBeNull();
  expect(target).not.toBeNull();
  expect(Math.abs(target!.x - base!.x)).toBeLessThan(0.5);
  expect(Math.abs(target!.width - base!.width)).toBeLessThan(0.5);
}

for (const scheme of ["light", "dark"] as const)
  test(`NextStatusBanner, SetStatusBanner, live run strips, plugins, automations, and notices render neutral surfaces in ${scheme}`, async () => {
    const pal = palette(scheme);
    const el = nextElevation(pal);
    const app = await open(bannersFixture, {
      width: 1280,
      height: 800,
      locale: "en-US",
      colorScheme: scheme,
    });

    await app.waitFor("id:banner-info");
    await app.waitFor("id:host-error-banner");

    // 1. Unified NextStatusBanner primitives use neutral surfaces & zero pastel fills
    for (const id of [
      "banner-info",
      "banner-success",
      "banner-warning",
      "banner-danger",
      "banner-neutral",
      "banner-flush",
    ]) {
      const bg = app.viewStyle(`id:${id}`)?.backgroundColor;
      assertNoPastelFill(bg, scheme, id);
      expect(bg).toBe(rgbaHex(el.recessed));
      assertAlignedWithBanner(app, "id:set-banner-muted", `id:${id}`);
    }

    const canvasBannerBg = app.viewStyle("id:banner-canvas")?.backgroundColor;
    assertNoPastelFill(canvasBannerBg, scheme, "banner-canvas");
    expect(canvasBannerBg).toBe(rgbaHex(el.isDark ? el.card : pal.canvas));
    expect(app.texts()).toContain("Blocked · Missing API credentials");
    assertAlignedWithBanner(app, "id:banner-info", "id:banner-warning");
    assertAlignedWithBanner(app, "id:banner-info", "id:banner-danger");
    assertAlignedWithBanner(app, "id:banner-info", "id:banner-canvas");

    // 2. Settings SetStatusBanner delegates to neutral surfaces across all tones
    for (const id of [
      "set-banner-muted",
      "set-banner-green",
      "set-banner-warning",
      "set-banner-red",
    ]) {
      const bg = app.viewStyle(`id:${id}`)?.backgroundColor;
      assertNoPastelFill(bg, scheme, id);
      expect(bg).toBe(rgbaHex(el.recessed));
      assertAlignedWithBanner(app, "id:set-banner-muted", `id:${id}`);
    }

    // 3. NextTaskLiveRunStrip renders neutral card/transparent surface with zero blueFill
    const compactBg = app.viewStyle(
      "id:live-strip-compact >> id:next-task-live-run-run-compact",
    )?.backgroundColor;
    assertNoPastelFill(compactBg, scheme, "next-task-live-run compact");
    expect(compactBg).toBe(rgbaHex(el.card));

    const fullBg =
      app.viewStyle("id:live-strip-full >> id:next-task-live-run-run-full")
        ?.backgroundColor ?? "#00000000";
    assertNoPastelFill(fullBg, scheme, "next-task-live-run full");
    expect(fullBg).toBe("#00000000");

    // 4. Desktop compatibility notice uses top-flush neutral recessed surface
    const compatBg = app.viewStyle(
      "id:next-desktop-compatibility-notice",
    )?.backgroundColor;
    assertNoPastelFill(compatBg, scheme, "next-desktop-compatibility-notice");
    expect(compatBg).toBe(rgbaHex(el.recessed));

    // 5. Captain thinking-unsupported warning renders neutral recessed banner
    await app.press("id:next-captain-model-edit");
    await app.waitFor("id:next-captain-model-select");
    await app.press("id:next-captain-model-select");
    await app.waitFor("id:next-captain-model-select-popup");
    await app.press("id:next-captain-model-select-popup >> label:Tiny");
    await app.waitFor("id:next-captain-thinking-warning");
    const captainWarnBg = app.viewStyle(
      "id:next-captain-thinking-warning",
    )?.backgroundColor;
    assertNoPastelFill(captainWarnBg, scheme, "next-captain-thinking-warning");
    expect(captainWarnBg).toBe(rgbaHex(el.recessed));

    // 6. Floating host error banner keeps neutral elevated popover chrome
    const hostErrBg = app.viewStyle("id:host-error-banner")?.backgroundColor;
    assertNoPastelFill(hostErrBg, scheme, "host-error-banner");

    // 7. Plugins enabled summary bar renders neutral recessed banner
    await app.press("id:banner-view-plugins");
    await app.waitFor("id:next-plugin-status-banner:code-review-kit");
    const pluginBg = app.viewStyle(
      "id:next-plugin-status-banner:code-review-kit",
    )?.backgroundColor;
    assertNoPastelFill(
      pluginBg,
      scheme,
      "next-plugin-status-banner:code-review-kit",
    );
    expect(pluginBg).toBe(rgbaHex(el.recessed));

    // 8. Automations captain-off & error banners render neutral recessed callouts
    await app.press("id:banner-view-automations");
    await app.waitFor("id:next-auto-captain-off-banner");
    const captainOffBg = app.viewStyle(
      "id:next-auto-captain-off-banner",
    )?.backgroundColor;
    assertNoPastelFill(captainOffBg, scheme, "next-auto-captain-off-banner");
    expect(captainOffBg).toBe(rgbaHex(el.recessed));

    await app.press("id:next-auto-toggle-r1");
    await app.waitFor("id:next-auto-error-banner");
    const autoErrBg = app.viewStyle(
      "id:next-auto-error-banner",
    )?.backgroundColor;
    assertNoPastelFill(autoErrBg, scheme, "next-auto-error-banner");
    expect(autoErrBg).toBe(rgbaHex(el.recessed));
    assertAlignedWithBanner(
      app,
      "id:next-auto-captain-off-banner",
      "id:next-auto-error-banner",
    );
  });

test("Real docked task blocked and external wait banners render neutral surfaces across Light and Dark", async () => {
  const tasksApp = await open(tasksFixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
    colorScheme: "light",
  });
  await tasksApp.waitFor("id:test-open-task-blocked");
  await tasksApp.press("id:test-open-task-blocked");
  await tasksApp.waitFor("id:next-docked-blocked");

  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") await tasksApp.setColorScheme("dark");
    await tasksApp.waitFor("id:next-docked-blocked");
    const el = nextElevation(palette(scheme));
    const blockedBg = tasksApp.viewStyle(
      "id:next-docked-blocked",
    )?.backgroundColor;
    assertNoPastelFill(blockedBg, scheme, "next-docked-blocked");
    expect(blockedBg).toBe(
      rgbaHex(el.isDark ? el.card : palette(scheme).canvas),
    );
  }

  await tasksApp.press("id:test-open-task-wait-active");
  await tasksApp.waitFor("id:next-docked-external-wait");
  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") await tasksApp.setColorScheme("light");
    await tasksApp.waitFor("id:next-docked-external-wait");
    const el = nextElevation(palette(scheme));
    const waitBg = tasksApp.viewStyle(
      "id:next-docked-external-wait",
    )?.backgroundColor;
    assertNoPastelFill(waitBg, scheme, "next-docked-external-wait");
    expect(waitBg).toBe(rgbaHex(el.isDark ? el.card : palette(scheme).canvas));
  }
});
