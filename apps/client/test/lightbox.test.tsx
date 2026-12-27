import { expect, open, test } from "nsh/test";

for (const skin of ["legacy", "next"]) {
  for (const platform of ["linux", "ios", "android"] as const) {
    test(`${skin} on ${platform}: zoom the image, dismiss in fitted and scrolled margins, ignore drags`, async () => {
      const app = await open("./fixtures/lightbox.tsx", {
        urlScheme: `eta://${skin}`,
        platform,
        locale: "en-US",
        ...(platform === "linux"
          ? { width: 1280, height: 800 }
          : { width: 390, height: 844 }),
      });
      const stage = "id:picture-stage";
      const image = "id:picture-image";
      const gone = () => app.waitFor(stage, { state: "gone" });
      await app.waitFor(image);
      const box = app.layout(stage)!;
      expect(app.layout(image)!.width).toBe(box.width);
      await app.drag(stage, { x: 100 });
      expect(app.shows(stage)).toBe(true);
      await app.press(image);
      expect(app.accessibility(stage)?.selected).toBe(true);
      expect(app.layout(image)!.width).toBe(1600);
      await app.press(stage, { position: { x: 50, y: box.height - 10 } });
      await gone();
      await app.press("id:underneath");
      await app.press("label:Next");
      expect(app.layout(image)!.height).toBe(box.height);
      await app.press(stage, { position: { x: 4, y: box.height / 2 } });
      await gone();
      if (platform === "android") {
        await app.press("id:underneath");
        await app.waitFor(image);
        await app.back();
        await gone();
      }
      if (skin === "next") {
        await app.press("id:underneath");
        await app.press("id:next-lightbox", { position: { x: 4, y: 4 } });
        await gone();
      }
    });
  }
}
