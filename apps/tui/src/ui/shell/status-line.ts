import type { VersionWarning } from "../../connection/types";
import type { Translate } from "../../i18n/messages";
import type { Styles } from "../styles";
import type { shellMessages } from "./messages";
import type { Notice } from "./session";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { oneLine } from "../text-width";

const SEPARATOR = "  ";
const FOOTER_INDENT = 2;

export interface LastingFacts {
  url: string;
  temporary: boolean;
  fallback: boolean;
  versionWarning: VersionWarning | undefined;
}

export interface Passing {
  notice: Notice | undefined;
  quitHint: string | undefined;
  lost?: string | undefined;
  failure?: string | undefined;
  underway?: string | undefined;
}

export function passingText(
  styles: Styles,
  { notice, quitHint, lost, failure, underway }: Passing,
): string {
  if (quitHint !== undefined) return styles.warning(quitHint);
  const paint = {
    info: styles.text,
    warning: styles.warning,
    error: styles.error,
  };
  return [
    ...(lost === undefined ? [] : [styles.warning(lost)]),
    ...(failure === undefined ? [] : [styles.error(failure)]),
    ...(underway === undefined ? [] : [styles.muted(underway)]),
    ...(notice === undefined
      ? []
      : [paint[notice.tone](oneLine(notice.text).trim())]),
  ].join(SEPARATOR);
}

export function lastingLine(
  styles: Styles,
  t: Translate<keyof (typeof shellMessages)["en"]>,
  { url, temporary, fallback, versionWarning }: LastingFacts,
  width: number,
): string | undefined {
  const parts = [
    ...(fallback ? [t("fallbackWarning", { url })] : []),
    ...(temporary ? [t("temporaryWarning")] : []),
    ...(versionWarning === undefined
      ? []
      : [
          t("versionWarning", {
            host: versionWarning.host,
            tui: versionWarning.tui,
          }),
        ]),
  ];
  if (parts.length === 0) return undefined;
  return truncateToWidth(
    parts.map((part) => styles.warning(part)).join(SEPARATOR),
    width,
    "…",
  );
}

export function footerLine(
  styles: Styles,
  shown: Passing,
  width: number,
): string {
  const text = passingText(styles, shown);
  return text === ""
    ? ""
    : `${" ".repeat(FOOTER_INDENT)}${truncateToWidth(text, Math.max(1, width - FOOTER_INDENT * 2), "…")}`;
}
