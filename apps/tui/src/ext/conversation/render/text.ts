import type { RunImage } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { RenderMessageKey } from "./messages";

const KIB = 1024;
const MIB = 1024 * 1024;
const TAB_SPACES = "    ";

/** How many lines a text has; one newline at the end does not start another. */
export function countLines(text: string): number {
  if (text === "") return 0;
  return text.replace(/\n$/, "").split("\n").length;
}

/** "1 line", "3 lines", in the reader's language. */
export function linesLabel(
  count: number,
  t: Translate<RenderMessageKey>,
): string {
  return count === 1 ? t("oneLine") : t("lines", { count });
}

/** A byte count in KB below a megabyte and in MB from there, with at most one decimal. */
export function formatSize(bytes: number): string {
  const [value, unit] = bytes < MIB ? [bytes / KIB, "KB"] : [bytes / MIB, "MB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}

export function expandTabs(text: string): string {
  return text.replaceAll("\t", TAB_SPACES);
}

/** `[image] <type> · <size>`; the size only when the view says it. */
export function imageLabel(
  image: RunImage,
  t: Translate<RenderMessageKey>,
): string {
  const size = image.bytes === undefined ? "" : ` · ${formatSize(image.bytes)}`;
  return `${t("image")} ${image.mimeType}${size}`;
}
