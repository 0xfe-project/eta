import { expect, test } from "nsh/test";
import { isColorfulUiActive } from "../src/shared/appearance-types";

test("Colorful is available on every layout and platform", () => {
  expect(
    isColorfulUiActive({ layout: "desktop", os: "web", uiVersion: "colorful" }),
  ).toBe(true);
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "macos",
      uiVersion: "colorful",
    }),
  ).toBe(true);
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "linux",
      uiVersion: "colorful",
    }),
  ).toBe(true);
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "windows",
      uiVersion: "colorful",
    }),
  ).toBe(true);
  expect(
    isColorfulUiActive({ layout: "tablet", os: "web", uiVersion: "colorful" }),
  ).toBe(true);
  expect(
    isColorfulUiActive({
      layout: "tablet",
      os: "macos",
      uiVersion: "colorful",
    }),
  ).toBe(true);
  expect(
    isColorfulUiActive({ layout: "phone", os: "web", uiVersion: "colorful" }),
  ).toBe(true);
  expect(
    isColorfulUiActive({ layout: "desktop", os: "ios", uiVersion: "colorful" }),
  ).toBe(true);
  expect(
    isColorfulUiActive({ layout: "tablet", os: "ios", uiVersion: "colorful" }),
  ).toBe(true);
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "android",
      uiVersion: "colorful",
    }),
  ).toBe(true);
});

test("Minimalist stays active when selected", () => {
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "web",
      uiVersion: "minimalist",
    }),
  ).toBe(false);
  expect(
    isColorfulUiActive({ layout: "phone", os: "web", uiVersion: "minimalist" }),
  ).toBe(false);
  expect(
    isColorfulUiActive({
      layout: "desktop",
      os: "ios",
      uiVersion: "minimalist",
    }),
  ).toBe(false);
});
