import type { Platform } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/popover-layers.tsx";
const skins = ["next", "legacy"] as const;
const exit = 500;

async function start(
  storage: Record<string, string>,
  platform: Platform = "linux",
) {
  const phone = platform === "android";
  const app = await open(fixture, {
    platform,
    storage,
    width: phone ? 390 : 800,
    height: phone ? 844 : 600,
  });
  await app.waitFor("label:Toggle popover");
  return app;
}

for (const skin of skins) {
  for (const platform of ["linux", "macos"] as const) {
    for (const dialog of ["outside", "inside"] as const) {
      test(`${skin} on ${platform}: Escape closes a dialog opened ${dialog} the popover before the popover`, async () => {
        const app = await start({ skin, dialog }, platform);
        await app.press("label:Toggle popover");
        await app.press("label:Open dialog");
        await app.waitFor("text:dialog open");

        await app.keyboard.press("escape");
        await app.waitUntil(() => !app.shows("text:dialog open"));
        expect(app.shows("text:popover body")).toBe(true);

        await app.keyboard.press("escape");
        await app.waitUntil(() => !app.shows("text:popover body"));
      });
    }
  }

  test(`${skin} on android: back closes a dialog opened from the popover before the popover`, async () => {
    const app = await start({ skin }, "android");
    await app.press("label:Toggle popover");
    await app.press("label:Open dialog");
    await app.waitFor("text:dialog open");

    await app.back();
    await app.waitUntil(() => !app.shows("text:dialog open"));
    expect(app.shows("text:popover body")).toBe(true);

    await app.back();
    await app.waitUntil(() => !app.shows("text:popover body"));
  });

  test(`${skin}: says why it opened and closed`, async () => {
    const app = await start({ skin });
    await app.press("label:Toggle popover");
    await app.keyboard.press("escape");
    await app.press("label:Toggle popover");
    await app.press("label:Outside");
    await app.press("label:Toggle popover");
    await app.press("label:Toggle popover");

    await app.waitUntil(() => !app.shows("text:popover body"));
    expect(app.texts()).toContain(
      "reasons: true:trigger-press false:escape-key true:trigger-press false:press-outside true:trigger-press false:trigger-press",
    );
  });

  test(`${skin}: stays open after every ask an owner refuses, and closes once allowed`, async () => {
    const app = await start({ skin });
    await app.press("label:Refuse closing");
    await app.press("label:Toggle popover");

    await app.keyboard.press("escape");
    await app.wait(exit);
    expect(app.shows("text:popover body")).toBe(true);

    await app.press("label:Toggle popover");
    await app.wait(exit);
    expect(app.shows("text:popover body")).toBe(true);

    await app.press("label:Refuse closing");
    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("text:popover body"));
  });

  test(`${skin}: Escape closes the popover before the layer under it`, async () => {
    const app = await start({ skin });
    await app.press("label:Open lower");
    await app.press("label:Toggle popover");

    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("text:popover body"));
    expect(app.shows("text:lower layer open")).toBe(true);

    await app.keyboard.press("escape");
    expect(app.shows("text:lower layer open")).toBe(false);
  });

  test(`${skin}: a busy layer above the popover keeps both open`, async () => {
    const app = await start({ skin });
    await app.press("label:Toggle popover");
    await app.press("label:Open busy layer");

    await app.keyboard.press("escape");
    await app.press("label:Dismiss top");
    await app.wait(exit);
    expect(app.shows("text:popover body")).toBe(true);
    expect(app.shows("text:busy layer open")).toBe(true);
  });

  for (const platform of ["linux", "android"] as const) {
    test(`${skin} on ${platform}: a popover inside a popover closes one at a time`, async () => {
      const app = await start({ skin, nest: "on" }, platform);
      const dismiss = () =>
        platform === "android" ? app.back() : app.keyboard.press("escape");
      await app.press("label:Toggle popover");
      await app.press("label:Toggle inner");
      await app.waitFor("text:inner body");

      await dismiss();
      await app.waitUntil(() => !app.shows("text:inner body"));
      expect(app.shows("text:popover body")).toBe(true);

      await dismiss();
      await app.waitUntil(() => !app.shows("text:popover body"));
    });
  }

  test(`${skin} on android: a second back while the dialog is leaving stays with the popover`, async () => {
    const app = await start({ skin }, "android");
    await app.press("label:Toggle popover");
    await app.press("label:Open dialog");
    await app.waitFor("text:dialog open");

    await app.press("label:Back twice");
    await app.waitUntil(() => !app.shows("text:dialog open"));
    await app.wait(exit);
    expect(app.shows("text:popover body")).toBe(true);
    expect(app.shows("text:page backs: 0")).toBe(true);
  });

  test(`${skin}: Escape after opening by keyboard and tabbing in returns focus to the trigger`, async () => {
    const app = await start({ skin });
    for (let step = 0; step < 6; step++) {
      if (app.shows("text:focused: trigger")) break;
      await app.keyboard.press("tab");
    }
    expect(app.shows("text:focused: trigger")).toBe(true);

    await app.keyboard.press("enter");
    await app.waitFor("text:popover body");
    for (let step = 0; step < 4; step++) {
      if (app.shows("text:focused: inner")) break;
      await app.keyboard.press("tab");
    }
    expect(app.shows("text:focused: inner")).toBe(true);

    await app.keyboard.press("escape");
    await app.waitUntil(() => !app.shows("text:popover body"));
    expect(app.shows("text:focused: trigger")).toBe(true);
  });
}

for (const platform of ["linux", "macos", "android"] as const) {
  test(`closeOnEscape={false} on ${platform}: neither the popover nor the layer under it closes`, async () => {
    const app = await start({ escape: "off" }, platform);
    await app.press("label:Open lower");
    await app.press("label:Toggle popover");

    if (platform === "android") await app.back();
    else await app.keyboard.press("escape");
    await app.press("label:Dismiss top");

    expect(app.shows("text:popover body")).toBe(true);
    expect(app.shows("text:lower layer open")).toBe(true);
  });
}
