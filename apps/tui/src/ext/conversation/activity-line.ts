import type { Locale } from "../../config/types";
import type { Activity, RunningReply } from "./model/activity";
import { visibleWidth } from "@earendil-works/pi-tui";
import { translatorFor } from "../../i18n/messages";
import { oneLine, truncateToWidth } from "../../ui/text-width";
import { elapsed } from "./elapsed";
import { conversationMessages } from "./messages";

export interface ActivityLineOptions {
  now: number;
  width: number;
  locale: Locale;
  stopKey: string | undefined;
  steerKey: string | undefined;
  whole?: boolean;
}

const SEPARATOR = " · ";
const MOST_DOING = 48;
const LEAST_DOING = 8;

export function activityLine(
  activity: Activity,
  options: ActivityLineOptions,
): string | undefined {
  const { running, waits, background } = activity;
  const { now, width, locale, stopKey, steerKey } = options;
  const t = translatorFor(conversationMessages, locale);
  const since = (from: number, precision: "seconds" | "minutes") =>
    elapsed(now - from, locale, precision);

  const phrase = (reply: RunningReply, name: string) =>
    reply.state === "waiting"
      ? t("waitsAnswer", { name })
      : reply.state === "stopping"
        ? t("isStopping", { name })
        : t("replyingOne", { names: name });

  const repliers = (time: boolean, doing: number): string[] => {
    const [first, ...others] = running;
    if (first === undefined) return [];
    const done = (reply: RunningReply) =>
      doing > 0 && reply.doing !== undefined
        ? truncateToWidth(reply.doing, doing)
        : undefined;
    if (others.length === 0) {
      const head = phrase(first, first.name);
      const shown = done(first);
      return [
        time ? `${head} ${since(first.since, "seconds")}` : head,
        ...(shown === undefined ? [] : [shown]),
      ];
    }
    if (!time)
      return [
        t("replyingMany", {
          names: [...new Set(running.map((reply) => reply.name))].join(
            t("nameSeparator"),
          ),
        }),
      ];
    return [
      running
        .map((reply) => {
          const shown =
            reply.state === "waiting"
              ? t("yourAnswer")
              : reply.state === "stopping"
                ? t("stoppingShort")
                : done(reply);
          const head = `${reply.name} ${since(reply.since, "seconds")}`;
          return shown === undefined ? head : `${head} (${shown})`;
        })
        .join(t("nameSeparator")),
    ];
  };

  const waiting = waits.map((wait) =>
    t("waitsFor", {
      name: wait.name,
      summary: wait.summary,
      time: since(wait.since, "minutes"),
    }),
  );
  const behind =
    background.length === 0
      ? []
      : [
          background.length === 1
            ? t("backgroundOne")
            : t("backgroundMany", { count: background.length }),
        ];
  const stoppable = running.some((reply) => reply.state !== "stopping");
  const stop =
    stopKey === undefined || !stoppable ? [] : [t("stopKey", { key: stopKey })];
  const steer =
    steerKey === undefined ? [] : [t("steerKey", { key: steerKey })];
  const join = (parts: readonly string[]) => oneLine(parts.join(SEPARATOR));
  const fits = (line: string) => visibleWidth(line) <= width;

  const candidates: string[][] = [];
  if (running.length > 0) {
    const keys = [...stop, ...steer];
    const full = repliers(true, MOST_DOING);
    candidates.push(
      [...full, ...waiting, ...behind, ...keys],
      [...full, ...waiting, ...keys],
      [...full, ...keys],
    );
    const doings = running.filter((reply) => reply.doing !== undefined).length;
    if (doings > 0) {
      const bare = visibleWidth(join([...repliers(true, 0), ...keys]));
      const spare = Math.floor((width - bare) / doings) - SEPARATOR.length;
      if (spare >= LEAST_DOING)
        candidates.push([...repliers(true, spare), ...keys]);
    }
    candidates.push(
      [...repliers(true, 0), ...keys],
      [...repliers(false, 0), ...keys],
      [...repliers(false, 0), ...stop],
      repliers(false, 0),
    );
  } else if (waiting.length > 0 || behind.length > 0) {
    candidates.push(
      [...waiting, ...behind, t("jobsHint")],
      [...waiting, ...behind],
      waiting.length > 0 ? waiting : behind,
    );
  }
  const last = candidates.at(-1);
  if (last === undefined) return undefined;
  const found = candidates.map(join).find(fits);
  return (
    found ?? (options.whole ? undefined : truncateToWidth(join(last), width))
  );
}
