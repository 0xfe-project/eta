import { expect, open, test } from "nsh/test";
import {
  localFontFamilies,
  normalizeFontFamilies,
} from "../src/pages/settings/appearance";
import { fontFamily, monoFontFamily } from "../src/shared/theme";

const noNativeFonts = {
  "nsh-fonts": {
    "Fonts.available": false,
    "Fonts.families": [],
  },
};
const zh = {
  width: 600,
  height: 480,
  locale: "zh-CN",
  modules: noNativeFonts,
};
const webZh = {
  width: 600,
  height: 480,
  locale: "zh-CN",
  platform: "web" as const,
};
const fallbackLine = "text:无法列出本机字体，可手动输入字体名称。";

test("local font families keeps one of each, by name", () => {
  expect(
    localFontFamilies([
      { family: "Zapfino" },
      { family: "Arial" },
      { family: "Menlo" },
      { family: "Arial" },
    ]),
  ).toEqual(["Arial", "Menlo", "Zapfino"]);
  expect(localFontFamilies([])).toEqual([]);
});

test("without Local Font Access the rows keep their inputs", async () => {
  const app = await open("./fixtures/font-row-unavailable.tsx", zh);
  expect(app.shows("id:font-interface-trigger")).toBe(false);
  expect(app.shows("id:font-mono-trigger")).toBe(false);
  await app.type("label:界面字体", "思源黑体");
  await app.submit("label:界面字体");
  await app.waitFor("text:fonts:思源黑体/");
  await app.type("label:等宽字体", "JetBrains Mono");
  await app.submit("label:等宽字体");
  await app.waitFor("text:fonts:思源黑体/JetBrains Mono");
});

test("a refused leave falls back to the input, with a word about it", async () => {
  const app = await open("./fixtures/font-row-denied.tsx", zh);
  await app.press("id:font-interface-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:font-interface-trigger")).toBe(false);
  await app.type("label:界面字体", "思源黑体");
  await app.submit("label:界面字体");
  await app.waitFor("text:fonts:思源黑体/");
});

test("nothing listed falls back to the input too", async () => {
  const app = await open("./fixtures/font-row-empty.tsx", zh);
  await app.press("id:font-mono-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:font-mono-trigger")).toBe(false);
});

test("a press lists the machine's fonts: one of each, by name, to choose", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", zh);
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  // One Arial, though the machine answered with two.
  expect(app.count("label:Arial")).toBe(1);
  const at = (family: string) => app.texts().indexOf(family);
  expect(at("Arial")).toBeLessThan(at("Menlo"));
  expect(at("Menlo")).toBeLessThan(at("Zapfino"));
  expect(at("Zapfino")).toBeLessThan(at("思源黑体"));

  await app.press("label:思源黑体");
  await app.waitFor("text:fonts:思源黑体/");
  // MenuFrame runs a 160ms exit transition before unmounting the popup.
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  // The empty value is its own choice: back to the default stack.
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.press("label:默认（Eta Sans）");
  await app.waitFor("text:fonts:/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  // The mono row's empty choice says it follows the interface font.
  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:Menlo");
  await app.waitFor("text:fonts:/Menlo");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));
});

test("the menu's search narrows the families, and the default row stays put", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", zh);
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  // A case-insensitive substring: "nl" keeps Menlo alone of these names.
  await app.type("label:搜索字体", "nl");
  expect(app.shows("label:Menlo")).toBe(true);
  expect(app.shows("label:Arial")).toBe(false);
  expect(app.shows("label:Zapfino")).toBe(false);
  expect(app.shows("label:思源黑体")).toBe(false);
  // The default row sits above the filtering, and still chooses.
  expect(app.shows("label:默认（Eta Sans）")).toBe(true);
  await app.press("label:默认（Eta Sans）");
  await app.waitFor("text:fonts:/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));
});

test("web: the desktop menu opens, searches, chooses, and closes before switching rows", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", webZh);
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.type("label:搜索字体", "nl");
  expect(app.shows("label:Menlo")).toBe(true);
  expect(app.shows("label:Arial")).toBe(false);
  await app.press("label:Menlo");
  await app.waitFor("text:fonts:Menlo/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:Zapfino");
  await app.waitFor("text:fonts:Menlo/Zapfino");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));
});

test("a search that matches nothing says so, and clearing brings the list back", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", zh);
  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.type("label:搜索字体", "Courier");
  await app.waitFor("text:没有匹配的字体");
  expect(app.shows("label:Menlo")).toBe(false);
  await app.clear("label:搜索字体");
  await app.waitFor("label:Menlo");
  expect(app.shows("text:没有匹配的字体")).toBe(false);
});

test("a family the menu chooses persists in the same shape, capped at 100", async () => {
  const app = await open("./fixtures/font-row-stored.tsx", zh);
  // The family the fixture's machine answers with (its name alone is longer
  // than the 100 characters the preferences keep of a font).
  const family = "A Long Font Family Name ".repeat(8).trim();
  const expected = JSON.stringify({
    interface: family.slice(0, 100),
    mono: "",
  });
  await app.press("id:font-interface-trigger");
  await app.waitFor(`label:${family}`);
  await app.press(`label:${family}`);
  await app.waitFor(`text:value:${expected}`);
  await app.waitFor(`text:stored:${expected}`);
});

test("normalizeFontFamilies trims, drops blanks, deduplicates, and sorts", () => {
  expect(
    normalizeFontFamilies([
      "  Inter ",
      "",
      "   ",
      "DejaVu Sans",
      "Inter",
      "Arial",
      "DejaVu Sans",
    ]),
  ).toEqual(["Arial", "DejaVu Sans", "Inter"]);
  expect(normalizeFontFamilies(["", "\t\n"])).toEqual([]);
});

test("native nsh-fonts enumeration lists, searches, chooses, and persists without Local Font Access", async () => {
  const app = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "macos",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => [
          "  Fira Code ",
          "SF Pro",
          "PingFang SC",
          "Fira Code",
          "",
          "Inter",
        ],
      },
    },
  });

  await app.waitFor("id:font-interface-trigger");
  await app.waitFor("id:font-mono-trigger");

  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  expect(app.count("label:Fira Code")).toBe(1);
  const at = (family: string) => app.texts().indexOf(family);
  expect(at("Fira Code")).toBeLessThan(at("Inter"));
  expect(at("Inter")).toBeLessThan(at("PingFang SC"));
  expect(at("PingFang SC")).toBeLessThan(at("SF Pro"));

  await app.type("label:搜索字体", "ping");
  expect(app.shows("label:PingFang SC")).toBe(true);
  expect(app.shows("label:Fira Code")).toBe(false);
  expect(app.shows("label:默认（Eta Sans）")).toBe(true);

  await app.press("label:PingFang SC");
  await app.waitFor("text:fonts:PingFang SC/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:Fira Code");
  await app.waitFor("text:fonts:PingFang SC/Fira Code");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));

  const expected = JSON.stringify({
    interface: "PingFang SC",
    mono: "Fira Code",
  });
  await app.waitFor(`text:value:${expected}`);
  await app.waitFor(`text:stored:${expected}`);
});

test("native nsh-fonts failure falls back to manual input without crashing", async () => {
  const app = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "linux",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => {
          throw new Error("fontconfig failed");
        },
      },
    },
  });

  await app.waitFor("id:font-interface-trigger");
  await app.press("id:font-interface-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:font-interface-trigger")).toBe(false);

  await app.type("label:界面字体", "JetBrains Mono");
  await app.submit("label:界面字体");
  await app.waitFor("text:fonts:JetBrains Mono/");
});

test("native nsh-fonts empty list falls back to manual input", async () => {
  const app = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "windows",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => [],
      },
    },
  });

  await app.waitFor("id:font-mono-trigger");
  await app.press("id:font-mono-trigger");
  await app.waitFor(fallbackLine);
  expect(app.shows("id:font-mono-trigger")).toBe(false);
});

test("native nsh-fonts availability probe error falls back to manual input cleanly", async () => {
  const app = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "linux",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => {
          throw new Error("unavailable");
        },
        "Fonts.families": () => ["Should Not Appear"],
      },
    },
  });

  expect(app.shows("id:font-interface-trigger")).toBe(false);
  expect(app.shows("id:font-mono-trigger")).toBe(false);
  await app.type("label:界面字体", "Inter");
  await app.submit("label:界面字体");
  await app.waitFor("text:fonts:Inter/");
});

test("negative control: native nsh-fonts takes precedence over Local Font Access when available", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "macos",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => ["Native Only Sans", "Native Mono"],
      },
    },
  });

  await app.waitFor("id:font-interface-trigger");
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:Native Only Sans");
  expect(app.shows("label:Native Mono")).toBe(true);
  expect(app.shows("label:Zapfino")).toBe(false);
  expect(app.shows("label:Menlo")).toBe(false);
});

test("negative control: web platform ignores nsh-fonts and preserves browser-only and fallback paths", async () => {
  let nativeCalls = 0;
  const listedWeb = await open("./fixtures/font-row-listed.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "web",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => {
          nativeCalls += 1;
          return true;
        },
        "Fonts.families": () => {
          nativeCalls += 1;
          return ["Native Only Sans"];
        },
      },
    },
  });

  await listedWeb.press("id:font-interface-trigger");
  await listedWeb.waitFor("label:Zapfino");
  expect(listedWeb.shows("label:Menlo")).toBe(true);
  expect(listedWeb.shows("label:Native Only Sans")).toBe(false);
  expect(nativeCalls).toBe(0);
  listedWeb.dispose();

  const plainWeb = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "web",
  });
  expect(plainWeb.shows("id:font-interface-trigger")).toBe(false);
  expect(plainWeb.shows("id:font-mono-trigger")).toBe(false);
  await plainWeb.type("label:界面字体", "Inter");
  await plainWeb.submit("label:界面字体");
  await plainWeb.waitFor("text:fonts:Inter/");
});

test("hybrid fallback: native enumeration error falls back to Local Font Access when present", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "macos",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => {
          throw new Error("native failed");
        },
      },
    },
  });

  await app.waitFor("id:font-interface-trigger");
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:Menlo");
  expect(app.shows("label:Zapfino")).toBe(true);
});

test("windows desktop: 320+ system fonts open in a non-native virtualized picker, filter, scroll, select, and reset", async () => {
  const manyFamilies = Array.from(
    { length: 320 },
    (_, index) => `Font Family ${String(index + 1).padStart(3, "0")}`,
  );
  const app = await open("./fixtures/font-row-unavailable.tsx", {
    width: 600,
    height: 480,
    locale: "zh-CN",
    platform: "windows",
    modules: {
      "nsh-fonts": {
        "Fonts.available": () => true,
        "Fonts.families": () => manyFamilies,
      },
    },
  });

  await app.waitFor("id:font-interface-trigger");
  await app.waitFor("id:font-mono-trigger");

  // Open Interface Font picker with 320 system fonts.
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.waitFor("id:font-interface-list");
  await app.waitFor("label:Font Family 001");
  // Non-native popover + virtualized List: does not mount the native Menu scroll
  // container or all 320 rows in one frame.
  expect(app.shows("id:menu-scroll")).toBe(false);
  expect(app.shows("label:Font Family 320")).toBe(false);

  // Scrolling the virtualized list brings later fonts into view. The harness scrolls 10px a real
  // frame: 800 (25 rows of 32) is enough, and a longer way outlasts the test on a slow machine.
  expect(app.shows("label:Font Family 028")).toBe(false);
  await app.scroll("id:font-interface-list", 800);
  await app.waitUntil(() => !app.shows("label:Font Family 001"));
  expect(app.shows("label:Font Family 028")).toBe(true);

  // Filtering narrows the 320 fonts while keeping the default option pinned.
  await app.type("label:搜索字体", "280");
  await app.waitFor("label:Font Family 280");
  expect(app.shows("label:默认（Eta Sans）")).toBe(true);
  expect(app.shows("label:Font Family 001")).toBe(false);

  // Selecting applies, persists, and closes the popover.
  await app.press("label:Font Family 280");
  await app.waitFor("text:fonts:Font Family 280/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  // Re-opening starts with a cleared search and resets to default cleanly.
  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.waitFor("label:Font Family 001");
  await app.press("label:默认（Eta Sans）");
  await app.waitFor("text:fonts:/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  // Mono Font picker also handles 320+ fonts: open, search, select, and reset.
  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.waitFor("id:font-mono-list");
  expect(app.shows("label:Font Family 320")).toBe(false);

  await app.type("label:搜索字体", "315");
  await app.waitFor("label:Font Family 315");
  await app.press("label:Font Family 315");
  await app.waitFor("text:fonts:/Font Family 315");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));

  const expectedSelected = JSON.stringify({
    interface: "",
    mono: "Font Family 315",
  });
  await app.waitFor(`text:value:${expectedSelected}`);
  await app.waitFor(`text:stored:${expectedSelected}`);

  // Reset Mono Font back to following the interface font.
  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  await app.press("label:跟随界面字体");
  await app.waitFor("text:fonts:/");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));
});

test("FontRow previews each option and selected trigger in its own fontFamily without layout jitter", async () => {
  const app = await open("./fixtures/font-row-listed.tsx", zh);
  const triggerHeightBefore = app.layout("id:font-interface-trigger")!.height;

  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  await app.waitFor("id:font-interface-list");

  expect(
    app.spanStyle("label:默认（Eta Sans） >> text:默认（Eta Sans）").fontFamily,
  ).toBe(fontFamily(""));
  for (const family of ["Arial", "Menlo", "Zapfino", "思源黑体"]) {
    expect(app.spanStyle(`label:${family} >> text:${family}`).fontFamily).toBe(
      fontFamily(family),
    );
  }
  expect(
    Math.abs(
      app.layout("label:Arial")!.height - app.layout("label:Zapfino")!.height,
    ),
  ).toBeLessThan(0.5);
  expect(
    Math.abs(
      app.layout("label:默认（Eta Sans）")!.height -
        app.layout("label:思源黑体")!.height,
    ),
  ).toBeLessThan(0.5);

  await app.press("label:Zapfino");
  await app.waitFor("text:fonts:Zapfino/");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));
  expect(
    app.spanStyle("id:font-interface-trigger >> text:Zapfino").fontFamily,
  ).toBe(fontFamily("Zapfino"));
  expect(
    Math.abs(
      app.layout("id:font-interface-trigger")!.height - triggerHeightBefore,
    ),
  ).toBeLessThan(0.5);

  await app.press("id:font-interface-trigger");
  await app.waitFor("label:默认（Eta Sans）");
  expect(
    app.spanStyle("label:默认（Eta Sans） >> text:默认（Eta Sans）").fontFamily,
  ).toBe(fontFamily(""));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("label:默认（Eta Sans）"));

  await app.press("id:font-mono-trigger");
  await app.waitFor("label:跟随界面字体");
  expect(
    app.spanStyle("label:跟随界面字体 >> text:跟随界面字体").fontFamily,
  ).toBe(monoFontFamily({ interface: "Zapfino", mono: "" }));
  expect(app.spanStyle("label:Menlo >> text:Menlo").fontFamily).toBe(
    monoFontFamily({ interface: "Zapfino", mono: "Menlo" }),
  );
  await app.press("label:Menlo");
  await app.waitFor("text:fonts:Zapfino/Menlo");
  await app.waitUntil(() => !app.shows("label:跟随界面字体"));
  expect(app.spanStyle("id:font-mono-trigger >> text:Menlo").fontFamily).toBe(
    monoFontFamily({ interface: "Zapfino", mono: "Menlo" }),
  );
});
