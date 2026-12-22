import type { RunImage } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { RenderMessageKey } from "./messages";

const KIB = 1024;
const MIB = 1024 * 1024;
const TAB_SPACES = "    ";

export function countLines(text: string): number {
  if (text === "") return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

export function linesLabel(
  count: number,
  t: Translate<RenderMessageKey>,
): string {
  return count === 1 ? t("oneLine") : t("lines", { count });
}

export function formatSize(bytes: number): string {
  const [value, unit] = bytes < MIB ? [bytes / KIB, "KB"] : [bytes / MIB, "MB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}

export function expandTabs(text: string): string {
  return text.replaceAll("\t", TAB_SPACES);
}

export function imageLabel(
  image: RunImage,
  t: Translate<RenderMessageKey>,
): string {
  const size = image.bytes === undefined ? "" : ` · ${formatSize(image.bytes)}`;
  return `${t("image")} ${image.mimeType}${size}`;
}
