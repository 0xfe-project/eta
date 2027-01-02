import { expect, open, test } from "nsh/test";
import {
  firstGraphemeLength,
  lastGraphemeLength,
  wordBackwardLength,
} from "../src/components/eta-editor/editing-keys";
import { editorSelectionColor } from "../src/components/eta-editor/editor";
import { nextElevation, palette } from "../src/shared/theme";

const input = "id:eta-editor";
const fixture = () =>
  open("./composer-fixture.tsx", {
    platform: "macos",
    width: 720,
    height: 700,
    clock: { time: 1000 },
  });

const editorText = (app: Awaited<ReturnType<typeof fixture>>) =>
  app.texts().join("\n");

test("editorSelectionColor is clearly distinct from composer backgrounds in light and dark modes", () => {
  const light = palette("light");
  const dark = palette("dark");
  const lightSel = editorSelectionColor(light);
  const darkSel = editorSelectionColor(dark);

  expect(lightSel).toBe(`${light.blue}33`);
  expect(darkSel).toBe(`${dark.blue}44`);
  expect(darkSel).not.toBe(dark.selected);
  expect(darkSel).not.toBe(nextElevation(dark).popover);
});

test("wordBackwardLength and grapheme helpers handle ASCII, CJK, and emoji", () => {
  expect(wordBackwardLength("hello world")).toBe(5);
  expect(wordBackwardLength("hello world   ")).toBe(8);
  expect(wordBackwardLength("   ")).toBe(3);
  expect(wordBackwardLength("你好 世界")).toBe(2);
  expect(lastGraphemeLength("abc😀")).toBe(2);
  expect(firstGraphemeLength("😀abc")).toBe(2);
});

test("Mod+A + Backspace, Mod+Backspace, and Alt+Backspace delete text in EtaEditor", async () => {
  const app = await fixture();

  await app.type(input, "123123123123123");
  expect(editorText(app)).toContain("123123123123123");
  await app.keyboard.press("mod+a");
  await app.keyboard.press("backspace");
  expect(editorText(app)).not.toContain("123");

  await app.type(input, "first second");
  await app.keyboard.press("alt+backspace");
  expect(editorText(app)).toContain("first ");
  expect(editorText(app)).not.toContain("second");

  await app.keyboard.press("mod+backspace");
  expect(editorText(app)).not.toContain("first");
});

test("macOS Ctrl+U, Ctrl+K, Ctrl+W, Ctrl+H, and Ctrl+D delete text in EtaEditor", async () => {
  const app = await fixture();

  // Ctrl+W deletes word backward
  await app.type(input, "hello world");
  await app.keyboard.press("ctrl+w");
  expect(editorText(app)).toContain("hello ");
  expect(editorText(app)).not.toContain("world");

  // Ctrl+U deletes to start of line
  await app.keyboard.press("ctrl+u");
  expect(editorText(app)).not.toContain("hello");

  // Ctrl+H deletes character backward
  await app.type(input, "abc");
  await app.keyboard.press("ctrl+h");
  expect(editorText(app)).toContain("ab");
  expect(editorText(app)).not.toContain("abc");

  // Ctrl+A moves to start of line; Ctrl+D deletes character forward
  await app.keyboard.press("ctrl+a");
  await app.keyboard.press("ctrl+d");
  expect(editorText(app)).not.toContain("ab");
  expect(editorText(app)).toContain("b");

  // Ctrl+K deletes to end of line
  await app.type(input, "prefix ");
  await app.keyboard.press("ctrl+a");
  await app.keyboard.press("ctrl+k");
  expect(editorText(app)).not.toContain("prefix");
  expect(editorText(app)).not.toContain("b");
});
