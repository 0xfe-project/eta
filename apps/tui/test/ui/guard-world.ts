/**
 * A random user in front of a random host, and what must hold whatever they do. The judgements
 * here come from the rule alone: they read the keys pressed, the screens shown and what arrived,
 * never anything the guard remembers.
 */
import { vi } from "vitest";

const READING_MS = 600;
const PAUSE_MS = 1_000;
const WORD_GAP_MS = 250;
const REPEAT_MS = 300;
const HELD_KEY_MS = 80;
export const NOTICE_MS = 8_000;

export interface Driven {
  /** True when the key is swallowed before the screen sees it. */
  key: (data: string) => boolean;
  openedLayer: () => () => void;
  stepped: () => void;
  replaced: () => void;
  appeared: () => void;
  navigated: () => void;
  claim: () => void;
  unheard: (data: string) => void;
  covered: () => void;
  missed: (data: string) => void;
  uncovered: () => boolean;
  decides: () => boolean;
  decidesByLetter: (act: () => void) => boolean;
  notices: () => number;
}

interface Screen {
  id: number;
  kind: "input" | "decision";
  reads: "nothing" | "ticks" | "everything";
  layer: boolean;
  shownAt: number;
  readyAt: number;
  release?: (() => void) | undefined;
}

interface Pressed {
  at: number;
  data: string;
  screen: number;
  arrived: boolean;
  send: boolean;
  lone: boolean;
  chainStart: number;
}

interface Run {
  start: number;
  until: number;
  noticed: boolean;
  unread: Set<string>;
  onlyAgain?: { data: string; from: number } | undefined;
}

const ENTER = "\r";
const TAB = "\t";
const ESCAPE = "\u001B";
const UP = "\u001B[A";
const HELD_ENTER = "\u001B[13;1:2u";
const HOTKEY = "\u0012";
const WORDS = "abcdeghoy n";

export interface Failure {
  rule: string;
  seed: number;
  round: number;
  detail: string;
}

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export async function play(
  seed: number,
  round: number,
  drive: () => Driven,
  onlyOwnChanges: boolean,
): Promise<Failure[]> {
  const next = random(seed * 7_919 + round);
  const between = (low: number, high: number) =>
    Math.floor(low + next() * (high - low + 1));
  const driven = drive();
  const failures: Failure[] = [];
  const log: string[] = [];
  const fail = (rule: string, detail: string) =>
    failures.push({
      rule,
      seed,
      round,
      detail: `${detail} | ${log.slice(-12).join(" ")}`,
    });
  let ids = 0;
  let covering = false;
  let missedUnderCover = false;
  let chain: Run | undefined;
  let otherAt = Number.NEGATIVE_INFINITY;
  let waiting: { key: string; on: number; answered: boolean } | undefined;
  const pressedAt = new Map<string, number>();
  const history: Pressed[] = [];
  const due: { at: number; run: () => void }[] = [];
  const open = (
    how: "own" | "step" | "object",
    layer: boolean,
  ): Omit<Screen, "release"> => {
    const at = performance.now();
    const kind = next() < 0.5 ? "input" : "decision";
    const roll = next();
    return {
      id: (ids += 1),
      kind,
      reads:
        kind === "input" || roll < 0.2
          ? "everything"
          : roll < 0.5
            ? "ticks"
            : "nothing",
      layer,
      shownAt: at,
      readyAt: how === "object" ? at + READING_MS : at,
    };
  };
  let screen: Screen = { ...open("own", false), readyAt: 0 };

  const cancelled = (what: string, run: () => void) => {
    const before = driven.notices();
    const lost = waiting !== undefined && !waiting.answered;
    waiting = undefined;
    run();
    if (lost && driven.notices() === before)
      fail("let a letter go without a word", what);
  };

  const show = (
    how: "own" | "step" | "object",
    layer: boolean,
    told = true,
  ) => {
    cancelled(how, () => {
      screen.release?.();
      screen = open(how, layer);
      log.push(`[${how}${layer ? " layer" : ""} ${screen.kind}]`);
      if (layer) screen.release = driven.openedLayer();
      if (how === "step") driven.stepped();
      else if (told) driven.replaced();
    });
    if (how === "own") {
      chain = undefined;
      otherAt = Number.NEGATIVE_INFINITY;
    } else if (how === "object") otherAt = performance.now();
  };

  const pass = async (ms: number) => {
    const end = performance.now() + ms;
    for (;;) {
      due.sort((a, b) => a.at - b.at);
      const first = due[0];
      if (first === undefined || first.at > end) break;
      due.shift();
      await vi.advanceTimersByTimeAsync(
        Math.max(0, first.at - performance.now()),
      );
      first.run();
    }
    await vi.advanceTimersByTimeAsync(Math.max(0, end - performance.now()));
  };

  const decided = (what: string, on: Screen, pressed: Pressed) => {
    if (screen.id !== on.id)
      fail("decided another screen", `${what} of ${on.id} on ${screen.id}`);
    if (pressed.chainStart < on.readyAt)
      fail("decided before it could be read", what);
  };

  const moveAway = async (data: string) => {
    const acts = !driven.key(data);
    if (acts && performance.now() - otherAt < READING_MS)
      fail("acted on a screen just changed under the user", data);
    if (acts) chain = undefined;
    await Promise.resolve();
  };

  const press = async (data: string, opens = false) => {
    const at = performance.now();
    const repeat = data === HELD_ENTER;
    const enter = data === ENTER || repeat;
    const send = enter || data === TAB;
    log.push(`${JSON.stringify(data)}@${Math.round(at)}`);
    if (data === ESCAPE || data === UP) {
      if (covering) return;
      let moved = Promise.resolve();
      cancelled(data, () => {
        moved = moveAway(data);
      });
      await moved;
      return;
    }
    if (data === HOTKEY) {
      if (covering) return;
      driven.navigated();
      show("own", next() < 0.5);
      await Promise.resolve();
      return;
    }
    const text = !send;
    const idle = history.every((key) => at - key.at >= PAUSE_MS);
    const named = repeat ? ENTER : data;
    const gap = at - (pressedAt.get(named) ?? -PAUSE_MS);
    pressedAt.set(named, at);
    const sameLetterAgain =
      chain?.onlyAgain?.data === data && at >= chain.onlyAgain.from;
    if (chain !== undefined && (at >= chain.until || sameLetterAgain))
      chain = undefined;
    const quick = history.some((key) => !key.send && at - key.at < WORD_GAP_MS);
    const pressed: Pressed = {
      at,
      data,
      screen: screen.id,
      arrived: false,
      send,
      lone: (data === "y" || data === "n") && !quick,
      chainStart: chain?.start ?? at,
    };
    history.push(pressed);
    if (covering) {
      missedUnderCover = true;
      driven.missed(data);
      if (text)
        chain = {
          start: pressed.chainStart,
          until: at + PAUSE_MS,
          noticed: true,
          unread: chain?.unread ?? new Set(),
        };
      return;
    }
    const before = driven.notices();
    const on = screen;
    const awaited =
      waiting !== undefined && !waiting.answered && waiting.on === on.id
        ? waiting
        : undefined;
    pressed.arrived = !driven.key(data);
    if (enter && !repeat && awaited !== undefined) {
      if (!awaited.answered)
        fail("did not take Enter as confirming the letter", awaited.key);
      waiting = undefined;
      chain = undefined;
      await Promise.resolve();
      return;
    }
    if (send && waiting !== undefined && !waiting.answered) {
      if (driven.notices() === before)
        fail("let a letter go without a word", data);
      chain?.unread.add(waiting.key);
      waiting = undefined;
    }
    if (text && waiting !== undefined && !waiting.answered) {
      chain?.unread.add(waiting.key);
      waiting = undefined;
    }
    const unread = new Set(chain?.unread);
    const usedAll = unread.size === 0;
    const extends_ = text || (pressed.arrived && usedAll);
    if (extends_)
      chain = {
        start: pressed.chainStart,
        until: at + PAUSE_MS,
        noticed: chain?.noticed ?? false,
        unread: chain?.unread ?? new Set(),
        onlyAgain:
          !pressed.arrived &&
          pressed.lone &&
          (chain === undefined || chain.onlyAgain?.data === data)
            ? { data, from: at + WORD_GAP_MS }
            : undefined,
      };
    if (pressed.arrived) {
      if (pressed.chainStart < on.readyAt)
        fail(
          "took a key of a run that began before the screen could be read",
          `screen ${on.id} ready ${Math.round(on.readyAt)} run ${Math.round(pressed.chainStart)}`,
        );
      const fresh =
        at - on.shownAt >= READING_MS && gap >= REPEAT_MS && !repeat;
      if (text && on.reads === "everything") driven.claim();
      else if (text && on.reads === "ticks" && data === " ") driven.claim();
      else if (on.kind === "decision" && (data === "y" || data === "n")) {
        const mine: { key: string; on: number; answered: boolean } = {
          key: data,
          on: on.id,
          answered: false,
        };
        const others = [...unread].some((key) => key !== data);
        const waits = driven.decidesByLetter(() => {
          mine.answered = true;
          decided(data, on, pressed);
          if (!fresh) fail("decided too early", data);
          if (others) fail("decided after a word nobody read", data);
          const followed = history.some(
            (key) => !key.send && key.at > at && key.at - at < WORD_GAP_MS,
          );
          if (followed) fail("took the first letter of a word", data);
          chain = undefined;
        });
        if (waits) {
          waiting = mine;
          due.push({
            at: at + WORD_GAP_MS + 1,
            run: () => {
              if (waiting === mine && !mine.answered)
                fail("showed a letter as received and never took it", data);
            },
          });
        } else {
          chain?.unread.add(data);
          if (driven.notices() === before && gap >= HELD_KEY_MS)
            fail("refused without a word", data);
          if (fresh && idle) fail("refused after a pause", data);
        }
      } else if (text) {
        driven.unheard(data);
        chain?.unread.add(data);
        const shown = driven.notices() > before || chain?.noticed === true;
        if (!shown) fail("dropped a key without a word", JSON.stringify(data));
      } else if (on.kind === "decision" && enter) {
        if (driven.decides()) {
          decided("Enter", on, pressed);
          if (!fresh) fail("decided too early", "Enter");
          if (!usedAll) fail("decided after a word nobody read", "Enter");
          chain = undefined;
        } else {
          if (driven.notices() === before && gap >= HELD_KEY_MS && !repeat)
            fail("refused without a word", "Enter");
          if (fresh && usedAll)
            fail("refused Enter though every character was used", "Enter");
        }
      }
      if (on.layer && enter && usedAll) {
        chain = undefined;
        if (!onlyOwnChanges && next() < 0.6)
          due.push({
            at: at + between(0, 900),
            run: () => {
              if (screen.id === on.id && !covering) show("step", true);
            },
          });
      }
    } else {
      if (idle && at >= on.readyAt && gap >= REPEAT_MS && !repeat)
        fail("dropped a key pressed after a pause", JSON.stringify(data));
      if (onlyOwnChanges && !repeat)
        fail("dropped a key after own changes", data);
      const told = driven.notices() > before || chain?.noticed === true;
      if (!told && gap >= HELD_KEY_MS && !repeat)
        fail("dropped a key without a word", JSON.stringify(data));
    }
    if (driven.notices() > before && chain !== undefined) chain.noticed = true;
    if (opens && pressed.arrived) show("own", next() < 0.5);
    await Promise.resolve();
  };

  await pass(2_000);
  for (let step = 0; step < 40; step += 1) {
    const roll = next();
    if (roll < 0.3) {
      const length = between(1, 6);
      for (let i = 0; i < length; i += 1) {
        await pass(between(40, 220));
        await press(WORDS[between(0, WORDS.length - 1)]!);
      }
    } else if (roll < 0.42) await press(ENTER);
    else if (roll < 0.47) await press(TAB);
    else if (roll < 0.55) await press(next() < 0.5 ? "y" : "n");
    else if (roll < 0.56) await press(next() < 0.5 ? ESCAPE : UP);
    else if (roll < 0.57) await press(HELD_ENTER);
    else if (roll < 0.58) await press("a", true);
    else if (roll < 0.64) await press(HOTKEY);
    else if (roll < 0.7 && !onlyOwnChanges) {
      if (!covering) show("object", next() < 0.4);
    } else if (roll < 0.74 && !onlyOwnChanges) {
      due.push({
        at: performance.now() + between(0, 1_200),
        run: () => {
          if (!covering) show("object", true);
        },
      });
    } else if (roll < 0.76 && !onlyOwnChanges) {
      cancelled("content replaced", () => {
        log.push("[replaced under]");
        screen.shownAt = performance.now();
        driven.appeared();
      });
    } else if (roll < 0.8 && !onlyOwnChanges) {
      if (covering) {
        covering = false;
        log.push("[uncovered]");
        const lost = missedUnderCover;
        missedUnderCover = false;
        const said = driven.uncovered();
        show("object", screen.layer, false);
        if (lost && !said) fail("dropped a key without a word", "covered");
      } else {
        covering = true;
        log.push("[covered]");
        cancelled("covered", () => {
          driven.covered();
          driven.replaced();
        });
      }
    }
    const pause = next();
    await pass(
      pause < 0.4
        ? between(0, 200)
        : pause < 0.75
          ? between(200, 900)
          : between(900, 2_000),
    );
  }
  screen.release?.();
  return failures;
}
