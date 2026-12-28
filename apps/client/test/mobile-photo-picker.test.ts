import { expect, test } from "nsh/test";
import { isMobilePhotoPickerPlatform } from "../src/shared/mobile-photo-picker";

test("photo-library platform helper only allows native iOS and Android", () => {
  expect(isMobilePhotoPickerPlatform("ios")).toBe(true);
  expect(isMobilePhotoPickerPlatform("android")).toBe(true);
  expect(isMobilePhotoPickerPlatform("macos")).toBe(false);
  expect(isMobilePhotoPickerPlatform("windows")).toBe(false);
  expect(isMobilePhotoPickerPlatform("web")).toBe(false);
});
