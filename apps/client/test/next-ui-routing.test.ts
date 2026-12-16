import { expect, test } from "nsh/test";
import { isNextUiActive } from "../src/shared/appearance-types";

test("Next UI activates across desktop, tablet, phone, and mobile OS when uiVersion === 'next'", () => {
  expect(
    isNextUiActive({ layout: "desktop", os: "web", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "desktop", os: "macos", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "desktop", os: "linux", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "desktop", os: "windows", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "tablet", os: "web", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "tablet", os: "macos", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "phone", os: "web", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "desktop", os: "ios", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "tablet", os: "ios", uiVersion: "next" }),
  ).toBe(true);
  expect(
    isNextUiActive({ layout: "desktop", os: "android", uiVersion: "next" }),
  ).toBe(true);
});

test("Legacy UI stays active when uiVersion is 'legacy'", () => {
  expect(
    isNextUiActive({ layout: "desktop", os: "web", uiVersion: "legacy" }),
  ).toBe(false);
  expect(
    isNextUiActive({ layout: "phone", os: "web", uiVersion: "legacy" }),
  ).toBe(false);
  expect(
    isNextUiActive({ layout: "desktop", os: "ios", uiVersion: "legacy" }),
  ).toBe(false);
});
