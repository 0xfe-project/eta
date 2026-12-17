import { expect, open, test } from "nsh/test";
import { filterFontFamilies } from "../src/shared/system-fonts";

const noNativeFonts = {
  "nsh-fonts": {
    "Fonts.available": false,
    "Fonts.families": [],
  },
};

const zh = {
  width: 960,
  height: 820,
  locale: "zh-CN",
  modules: noNativeFonts,
};

const fallbackLine = "text:无法列出本机字体，可手动输入字体名称。";

test("filterFontFamilies filters case-insensitively and trims query", () => {
  const all = ["Arial", "Inter", "JetBrains Mono", "Menlo"];
  expect(filterFontFamilies(all, "")).toEqual(all);
  expect(filterFontFamilies(all, "  ")).toEqual(all);
  expect(filterFontFamilies(all, "nl")).toEqual(["Menlo"]);
  expect(filterFontFamilies(all, "MONO")).toEqual(["JetBrains Mono"]);
  expect(filterFontFamilies(all, "missing")).toEqual([]);
});

test("NextFontPicker falls back to manual SetInput and validates via validateFontName when enumeration is unavailable", async () => {
  const app = await open("./fixtures/next-font-picker-unavailable.tsx", zh);
  expect(app.shows("id:next-font-interface-trigger")).toBe(false);
  expect(app.shows("id:next-font-mono-trigger")).toBe(false);
  expect(app.shows("id:next-font-interface-input")).toBe(true);
  expect(app.shows("id:next-font-mono-input")).toBe(true);

  await app.type("id:next-font-interface-input", "Bad/Font!");
  await app.submit("id:next-font-interface-input");
  await app.waitFor("text:请输入一个字体名称，最多 64 个字符。");
  expect(app.shows("text:fonts:/")).toBe(true);

  await app.clear("id:next-font-interface-input");
  await app.type("id:next-font-interface-input", "Inter");
  await app.submit("id:next-font-interface-input");
  await app.waitFor("text:fonts:Inter/");

  await app.type("id:next-font-mono-input", "JetBrains Mono");
  await app.submit("id:next-font-mono-input");
  await app.waitFor("text:fonts:Inter/JetBrains Mono");
});

test("NextFontPicker falls back to manual input when Local Font Access is denied", async () => {
  const app = await open("./fixtures/next-font-picker-denied.tsx", zh);
  await app.press("id:next-font-interface-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:next-font-interface-trigger")).toBe(false);
  expect(app.shows("id:next-font-interface-input")).toBe(true);

  await app.type("id:next-font-interface-input", "思源黑体");
  await app.submit("id:next-font-interface-input");
  await app.waitFor("text:fonts:思源黑体/");
});

test("NextFontPicker falls back to manual input when no fonts are listed", async () => {
  const app = await open("./fixtures/next-font-picker-empty.tsx", zh);
  await app.press("id:next-font-mono-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:next-font-mono-trigger")).toBe(false);
  expect(app.shows("id:next-font-mono-input")).toBe(true);
});

test("NextFontPicker enumerates, searches, selects, and clears interface and mono fonts", async () => {
  const app = await open("./fixtures/next-font-picker-listed.tsx", zh);
  await app.press("id:next-font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.waitFor("id:next-font-interface-list");

  expect(app.count("label:Arial")).toBe(1);
  const at = (family: string) => app.texts().indexOf(family);
  expect(at("Arial")).toBeLessThan(at("Menlo"));
  expect(at("Menlo")).toBeLessThan(at("Zapfino"));
  expect(at("Zapfino")).toBeLessThan(at("思源黑体"));

  await app.type("id:next-font-interface-search", "nl");
  expect(app.shows("label:Menlo")).toBe(true);
  expect(app.shows("label:Arial")).toBe(false);
  expect(app.shows("label:默认（Eta Sans）")).toBe(true);

  await app.type("id:next-font-interface-search", "zzzzz");
  await app.waitFor("text:没有匹配的字体");
  expect(app.shows("label:默认（Eta Sans）")).toBe(true);

  await app.clear("id:next-font-interface-search");
  await app.waitFor("label:思源黑体");
  await app.press("label:思源黑体");
  await app.waitFor("text:fonts:思源黑体/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  await app.press("id:next-font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.press("label:默认（Eta Sans）");
  await app.waitFor("text:fonts:/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  await app.press("id:next-font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:Menlo");
  await app.waitFor("text:fonts:/Menlo");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));

  await app.press("id:next-font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:跟随界面字体");
  await app.waitFor("text:fonts:/");
});

test("NextFontPicker virtualizes 320+ native nsh-fonts families, filters, selects, and resets", async () => {
  const families = Array.from(
    { length: 320 },
    (_, i) => `System Font ${String(i).padStart(3, "0")}`,
  );
  const app = await open("./fixtures/next-font-picker-unavailable.tsx", {
    width: 960,
    // The unscrolled fixture includes the desktop transparency row above Fonts.
    height: 960,
    locale: "zh-CN",
    platform: "windows",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => families,
      },
    },
  });

  await app.waitFor("id:next-font-interface-trigger");
  await app.press("id:next-font-interface-trigger");
  await app.waitFor("id:next-font-interface-list");
  await app.waitFor("label:默认（Eta Sans）");

  await app.type("id:next-font-interface-search", "250");
  await app.waitFor("label:System Font 250");
  await app.press("label:System Font 250");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));
  await app.waitFor("text:System Font 250");
  await app.waitFor("text:fonts:System Font 250/");

  await app.press("id:next-font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.press("label:默认（Eta Sans）");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));
  await app.waitFor("text:Plus Jakarta Sans / MiSans VF");
  await app.waitFor("text:fonts:/");
});
