import type { TabRef } from "../../config/types";
import type { Styles } from "../styles";
import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { oneLine, truncateToWidth } from "../text-width";

export type Subject = TabRef | undefined;

export interface AboveInputParts {
  activity: (width: number, whole: boolean) => string | undefined;
  hint: string | undefined;
}

interface Failure {
  id: number;
  subject: Subject;
  text: string;
  layer: number | undefined;
  justRaised: boolean;
}

interface Underway {
  id: number;
  subject: Subject;
  label: string;
  over: (() => boolean) | undefined;
  due: boolean;
  timer: ReturnType<typeof setTimeout>;
}

const UNDERWAY_AFTER_MS = 150;
const HINT_GAP = 2;
const MOST_ROWS = 3;
const ERROR_MARK = "✗ ";

function folded(text: string, width: number): string[] {
  const lines = wrapTextWithAnsi(text, width);
  if (lines.length <= MOST_ROWS) return lines;
  const rest = lines.slice(MOST_ROWS - 1).join(" ");
  return [...lines.slice(0, MOST_ROWS - 1), truncateToWidth(rest, width)];
}

export const subjectKey = (subject: Subject): string =>
  subject === undefined ? "" : JSON.stringify([subject.kind, subject.id]);

export function createAboveInput() {
  const failures = new Map<string, Failure>();
  const underway = new Map<number, Underway>();
  const listeners = new Set<() => void>();
  let nextId = 1;
  let lost: string | undefined;
  const changed = () => {
    for (const listener of listeners) listener();
  };

  const failureText = (subject: Subject): string | undefined => {
    const failure = failures.get(subjectKey(subject));
    return failure && `${ERROR_MARK}${oneLine(failure.text).trim()}`;
  };

  const underwayText = (subject: Subject): string | undefined => {
    const key = subjectKey(subject);
    return [...underway.values()]
      .filter(
        (each) =>
          each.due && !each.over?.() && subjectKey(each.subject) === key,
      )
      .at(-1)?.label;
  };

  return {
    failureText,
    underwayText,
    lostText: () => lost,

    foldedRows: (subject: Subject, width: number): number => {
      const standing = lost ?? failureText(subject);
      return standing === undefined || visibleWidth(standing) <= width
        ? 0
        : folded(standing, width).length - 1;
    },

    lost: (text: string | undefined) => {
      if (text === lost) return;
      lost = text;
      changed();
    },

    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    fail: (text: string, subject: Subject, layer?: number) => {
      const failure: Failure = {
        id: nextId++,
        subject,
        text,
        layer,
        justRaised: true,
      };
      queueMicrotask(() => {
        failure.justRaised = false;
      });
      failures.set(subjectKey(subject), failure);
      changed();
    },

    failureId: (subject: Subject): number | undefined =>
      failures.get(subjectKey(subject))?.id,

    failureLayer: (subject: Subject): number | undefined =>
      failures.get(subjectKey(subject))?.layer,

    dismiss: (subject: Subject, id?: number) => {
      const key = subjectKey(subject);
      const failure = failures.get(key);
      if (failure === undefined || (id !== undefined && failure.id !== id))
        return;
      failures.delete(key);
      changed();
    },

    layerClosed: (layer: number) => {
      for (const [key, failure] of failures) {
        if (failure.layer !== layer) continue;
        if (failure.justRaised) failure.layer = undefined;
        else failures.delete(key);
      }
      changed();
    },

    underway: (
      label: string,
      subject: Subject,
      over?: () => boolean,
    ): (() => void) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        const entry = underway.get(id);
        if (!entry) return;
        entry.due = true;
        changed();
      }, UNDERWAY_AFTER_MS);
      underway.set(id, { id, subject, label, over, due: false, timer });
      return () => {
        const entry = underway.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        underway.delete(id);
        if (entry.due) changed();
      };
    },

    occupied: (subject: Subject): boolean =>
      (lost ?? failureText(subject) ?? underwayText(subject)) !== undefined,

    draw: (
      subject: Subject,
      { activity, hint }: AboveInputParts,
      width: number,
      styles: Styles,
    ): string[] => {
      let right = truncateToWidth(hint ?? "", width);
      const room = () =>
        right === "" ? width : width - visibleWidth(right) - HINT_GAP;
      const failure = failureText(subject);
      const standing = lost ?? failure ?? underwayText(subject);
      const paint =
        lost !== undefined
          ? styles.warning
          : failure === undefined
            ? styles.muted
            : styles.error;
      let left: string;
      if (standing !== undefined) {
        if (visibleWidth(standing) > room()) right = "";
        if (visibleWidth(standing) > width && (lost ?? failure) !== undefined)
          return folded(standing, width).map((line) => paint(line));
        left = truncateToWidth(standing, room());
      } else {
        const whole = right === "" ? undefined : activity(room(), true);
        left = whole ?? activity(width, false) ?? "";
        if (whole === undefined && left !== "") right = "";
      }
      if (right === "") return [paint(left)];
      const gap = width - visibleWidth(left) - visibleWidth(right);
      return [
        `${paint(left)}${" ".repeat(Math.max(0, gap))}${styles.muted(right)}`,
      ];
    },
  };
}

export type AboveInput = ReturnType<typeof createAboveInput>;
