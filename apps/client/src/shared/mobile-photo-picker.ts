import { platform } from "nsh";

/** Native platforms with a system photo library picker. */
export function isMobilePhotoPickerPlatform(os: string): boolean {
  return os === "ios" || os === "android";
}

/** Photo-library entry points are phone-only; iPad/tablet layouts keep the compact composer. */
export function shouldShowMobilePhotoPicker(phone: boolean): boolean {
  return phone && isMobilePhotoPickerPlatform(platform.os);
}
