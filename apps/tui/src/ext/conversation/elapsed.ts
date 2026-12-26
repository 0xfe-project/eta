import type { Locale } from "../../config/types";
import { translatorFor } from "../../i18n/messages";
import { conversationMessages } from "./messages";

const MINUTE = 60;
const HOUR = 3600;

const two = (value: number) => String(value).padStart(2, "0");

export function elapsed(
  ms: number,
  locale: Locale,
  precision: "seconds" | "minutes",
): string {
  const t = translatorFor(conversationMessages, locale);
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < MINUTE) return t("seconds", { s: total });
  const m = Math.floor(total / MINUTE);
  if (total >= HOUR)
    return t("hoursMinutes", {
      h: Math.floor(total / HOUR),
      m: two(m % MINUTE),
    });
  return precision === "minutes"
    ? t("minutes", { m })
    : t("minutesSeconds", { m, s: two(total % MINUTE) });
}
