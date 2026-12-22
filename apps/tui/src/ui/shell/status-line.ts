import type { VersionWarning } from "../../connection/types";
import type { Translate } from "../../i18n/messages";
import type { Styles } from "../styles";
import type { shellMessages } from "./messages";
import type { Notice } from "./session";
import { truncateToWidth } from "@earendil-works/pi-tui";
import { oneLine } from "../text-width";

const SEPARATOR = "  ";
const FOOTER_INDENT = 2;

export interface StatusFacts {
  url: string;
  temporary: boolean;
  fallback: boolean;
  versionWarning: VersionWarning | undefined;
}

export interface Passing {
  notice: Notice | undefined;
  quitHint: string | undefined;
}

function passing(styles: Styles, { notice, quitHint }: Passing): string {
  if (quitHint !== undefined) return styles.warning(quitHint);
  if (notice === undefined) return "";
  const paint = {
    info: styles.text,
    warning: styles.warning,
    error: styles.error,
  }[notice.tone];
  return paint(oneLine(notice.text).trim());
}

export function statusLine(
  styles: Styles,
  t: Translate<keyof (typeof shellMessages)["en"]>,
  facts: StatusFacts,
  shown: Passing,
  width: number,
): string {
  const { url, temporary, fallback, versionWarning } = facts;
  const first = passing(styles, shown);
  const parts = [
    ...(first === "" ? [] : [first]),
    styles.muted(t("connected", { url })),
    ...(fallback ? [styles.warning(t("fallbackWarning", { url }))] : []),
    ...(temporary ? [styles.warning(t("temporaryWarning"))] : []),
    ...(versionWarning === undefined
      ? []
      : [
          styles.warning(
            t("versionWarning", {
              host: versionWarning.host,
              tui: versionWarning.tui,
            }),
          ),
        ]),
  ];
  return truncateToWidth(parts.join(SEPARATOR), width, "…");
}

export function footerLine(
  styles: Styles,
  shown: Passing,
  width: number,
): string {
  const text = passing(styles, shown);
  return text === ""
    ? ""
    : `${" ".repeat(FOOTER_INDENT)}${truncateToWidth(text, Math.max(1, width - FOOTER_INDENT * 2), "…")}`;
}
