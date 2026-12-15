import { expect, test } from "nsh/test";
import { chatMaxWidth } from "../src/shared/appearance-types";

test("chatMaxWidth maps every ChatWidth value to the shared column maxWidth", () => {
  expect(chatMaxWidth("extra-narrow")).toBe(600);
  expect(chatMaxWidth("compact")).toBe(640);
  expect(chatMaxWidth("standard")).toBe(1040);
  expect(chatMaxWidth("wide")).toBeUndefined();
});

test("chatMaxWidth supports legacy narrow standard mode without affecting other widths", () => {
  expect(chatMaxWidth("extra-narrow", { narrow: true })).toBe(600);
  expect(chatMaxWidth("compact", { narrow: true })).toBe(640);
  expect(chatMaxWidth("standard", { narrow: true })).toBe(720);
  expect(chatMaxWidth("wide", { narrow: true })).toBeUndefined();
});
