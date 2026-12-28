import { platform } from "nsh";

/** Native platforms with a system photo library picker. */
export function isMobilePhotoPickerPlatform(os: string): boolean {
  return os === "ios" || os === "android";
}

/** Photo-library entry points are available on every native mobile OS size. */
export function shouldShowMobilePhotoPicker(): boolean {
  return isMobilePhotoPickerPlatform(platform.os);
}
