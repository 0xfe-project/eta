import { expect, open, test } from "nsh/test";
import { localFontFamilies } from "../src/pages/settings/appearance";

const zh = { width: 600, height: 480, locale: "zh-CN" };
const webZh = { ...zh, platform: "web" as const };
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
