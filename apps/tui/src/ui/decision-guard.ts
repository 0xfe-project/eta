import type { TUI } from "@earendil-works/pi-tui";
import {
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  parseKey,
} from "@earendil-works/pi-tui";
import { isTyping } from "./typing";

const READING_MS = 600;
const REPEAT_MS = 300;
const AUTO_REPEAT_MS = 80;
const BURST_PAUSE_MS = 1_000;
const WORD_GAP_MS = 250;
const SELF_CLOSED_MS = 2_000;

export type Refusal = "lost" | "wait" | "again";

export interface DecisionGuard {
  layered: () => () => void;
  appeared: () => void;
  stepped: () => void;
  replaced: () => void;
  replacedForTypingOnly: () => void;
  typingOnly: () => boolean;
  navigated: () => void;
  claim: () => void;
  decline: () => void;
  takes: () => boolean;
  takesLetter: (act: () => void, over: () => void) => boolean;
  stopsAtOnce: () => boolean;
  unheard: (data: string) => void;
  covered: () => void;
  missed: (data: string) => void;
  ranPast: (data: string) => void;
  uncovered: () => boolean;
  alsoSends: (predicate: (data: string) => boolean) => void;
  alsoActs: (predicate: (data: string) => boolean) => void;
  onHeld: (listener: HeldListener) => void;
  readyIn: () => number;
}

export type HeldListener = (why: Refusal, key: string) => () => boolean;

interface Burst {
  screen: number | undefined;
  until: number;
  unused: Set<Key>;
  stillSaid: (() => boolean) | undefined;
  repress?: { name: string; from: number } | undefined;
}

interface Key {
  name: string;
  repeated: boolean;
  steady: boolean;
  tooSoon: boolean;
  quick: boolean;
  unusedBefore: readonly string[];
  claimed: boolean;
}

interface Waiting {
  timer: ReturnType<typeof setTimeout>;
  act: () => void;
  over: () => void;
  key: Key;
}

const guards = new WeakMap<TUI, DecisionGuard>();

export function decisionGuard(tui: TUI): DecisionGuard {
  let guard = guards.get(tui);
  if (guard === undefined) {
    guard = createGuard(tui);
    guards.set(tui, guard);
  }
  return guard;
}

const leaves = (data: string) =>
  matchesKey(data, "escape") ||
  matchesKey(data, "up") ||
  matchesKey(data, "down") ||
  matchesKey(data, "pageUp") ||
  matchesKey(data, "pageDown");

const movesAway = (data: string) =>
  matchesKey(data, "escape") ||
  matchesKey(data, "up") ||
  matchesKey(data, "down");

const isLetterChoice = (name: string) => name === "y" || name === "n";

function createGuard(tui: TUI): DecisionGuard {
  let surface = 0;
  let shownAt = Number.NEGATIVE_INFINITY;
  let swappedAt = Number.NEGATIVE_INFINITY;
  let textAt = Number.NEGATIVE_INFINITY;
  let burst: Burst | undefined;
  let key: Key = {
    name: "",
    repeated: false,
    steady: false,
    tooSoon: false,
    quick: false,
    unusedBefore: [],
    claimed: false,
  };
  let waiting: Waiting | undefined;
  let handlingKey = false;
  let openLayers = 0;
  let selfClosedAt = Number.NEGATIVE_INFINITY;
  let stopAsked = false;
  let covering = false;
  let lost = false;
  const pressed = new Map<string, number>();
  const refusedAt = new Map<string, number>();
  let sendsToo: (data: string) => boolean = () => false;
  let acts: (data: string) => boolean = () => false;
  let forTypingOnly = false;
  let held: HeldListener = () => () => false;

  const isSend = (data: string) =>
    matchesKey(data, "enter") || matchesKey(data, "tab") || sendsToo(data);

  const keyed = () => {
    handlingKey = true;
    queueMicrotask(() => {
      handlingKey = false;
    });
  };

  const stopWaiting = () => {
    if (waiting === undefined) return undefined;
    const stopped = waiting;
    waiting = undefined;
    clearTimeout(stopped.timer);
    stopped.over();
    return stopped;
  };

  const cancelWaiting = () => {
    const stopped = stopWaiting();
    if (stopped === undefined) return undefined;
    burst?.unused.add(stopped.key);
    return stopped;
  };

  const dropWaiting = () => {
    const stopped = cancelWaiting();
    if (stopped !== undefined) held("again", stopped.key.name);
  };

  const justClosedItself = () =>
    performance.now() - selfClosedAt < SELF_CLOSED_MS;

  const changed = (another: boolean) => {
    const now = performance.now();
    surface += 1;
    shownAt = now;
    forTypingOnly = false;
    dropWaiting();
    if (handlingKey) {
      burst = undefined;
      swappedAt = Number.NEGATIVE_INFINITY;
    } else if (another) swappedAt = now;
  };

  const typingOnly = () => {
    if (!forTypingOnly) return false;
    const now = performance.now();
    const runsOn =
      burst !== undefined && now < burst.until && burst.screen !== surface;
    return now - swappedAt < READING_MS || runsOn;
  };

  const navigated = () => {
    keyed();
    burst = undefined;
  };

  const drop = (
    { name, quick }: Key,
    text: boolean,
    stale: boolean,
    now: number,
  ) => {
    if (text) {
      const alone =
        isLetterChoice(name) &&
        !quick &&
        (burst === undefined || burst.repress?.name === name);
      burst = {
        screen: undefined,
        until: now + BURST_PAUSE_MS,
        unused: burst?.unused ?? new Set(),
        stillSaid: burst?.stillSaid,
        repress: alone ? { name, from: now + WORD_GAP_MS } : undefined,
      };
      if (!burst.stillSaid?.()) burst.stillSaid = held("lost", name);
    } else held(stale ? "wait" : "again", name);
  };

  const confirmWaiting = () => {
    const confirmed = stopWaiting();
    burst = undefined;
    confirmed?.act();
  };

  const ofRun = (data: string, name: string, now: number) => {
    const send = isSend(data);
    const text = !send && isTyping(data);
    const gap = now - (pressed.get(name) ?? Number.NEGATIVE_INFINITY);
    pressed.set(name, now);
    const pressedAgain =
      burst?.repress?.name === name && now >= burst.repress.from;
    if (burst !== undefined && (now >= burst.until || pressedAgain))
      burst = undefined;
    key = {
      name,
      repeated: isKeyRepeat(data) || gap < AUTO_REPEAT_MS,
      steady: !isKeyRepeat(data) && gap >= REPEAT_MS,
      tooSoon: gap < REPEAT_MS,
      quick: now - textAt < WORD_GAP_MS,
      unusedBefore: [],
      claimed: false,
    };
    if (text) textAt = now;
    return { send, text };
  };

  tui.addInputListener((data) => {
    if (isKeyRelease(data)) return undefined;
    keyed();
    const now = performance.now();
    const name = parseKey(data) ?? data;
    const typingPasses = typingOnly();
    const { send, text } = ofRun(data, name, now);
    if (waiting && matchesKey(data, "enter") && !key.repeated) {
      confirmWaiting();
      return { consume: true };
    }
    const early = now - swappedAt < READING_MS;
    if (!text && !send) {
      if (!leaves(data)) return undefined;
      const toStop =
        openLayers === 0 && justClosedItself() && matchesKey(data, "escape");
      if (early && movesAway(data) && !toStop) {
        if (!key.repeated) held("wait", name);
        return { consume: true };
      }
      dropWaiting();
      burst = undefined;
      return undefined;
    }
    const interrupted = cancelWaiting();
    if (interrupted !== undefined && send) held("again", interrupted.key.name);
    key.unusedBefore = [...(burst?.unused ?? [])].map((one) => one.name);
    const stale = burst !== undefined && burst.screen !== surface;
    const carried =
      send &&
      now - (refusedAt.get(name) ?? Number.NEGATIVE_INFINITY) < REPEAT_MS;
    const passes = typingPasses && text && !acts(data);
    if (!passes && (stale || early || carried)) {
      if (send) refusedAt.set(name, now);
      if (!key.repeated || text) drop(key, text, stale || key.tooSoon, now);
      return { consume: true };
    }
    if (send && key.unusedBefore.length > 0) return undefined;
    burst = {
      screen: passes && stale ? burst?.screen : surface,
      until: now + BURST_PAUSE_MS,
      unused: burst?.unused ?? new Set(),
      stillSaid: burst?.stillSaid,
    };
    if (text) burst.unused.add(key);
    if (matchesKey(data, "enter") && openLayers > 0) burst = undefined;
    return undefined;
  });

  const appeared = () => {
    dropWaiting();
    shownAt = performance.now();
  };

  const claim = () => {
    key.claimed = true;
    burst?.unused.delete(key);
  };

  const refuse = (why: Refusal) => {
    if (!key.repeated) held(why, key.name);
    return false;
  };

  const refusal = (afterUnused: boolean): Refusal | undefined => {
    if (afterUnused || key.tooSoon) return "wait";
    const readable = performance.now() - shownAt >= READING_MS;
    return key.steady && readable ? undefined : "again";
  };

  return {
    layered: () => {
      openLayers += 1;
      appeared();
      return () => {
        openLayers -= 1;
        if (handlingKey && key.name === "escape") return;
        selfClosedAt = performance.now();
        stopAsked = false;
      };
    },
    appeared,
    stepped: () => changed(false),
    replaced: () => changed(true),
    replacedForTypingOnly: () => {
      changed(true);
      forTypingOnly = true;
    },
    typingOnly,
    navigated,
    claim,
    decline: () => void refuse("wait"),
    takes: () => {
      claim();
      const why = refusal(key.unusedBefore.length > 0);
      if (why !== undefined) return refuse(why);
      burst = undefined;
      return true;
    },
    takesLetter: (act, over) => {
      const why = refusal(key.unusedBefore.some((name) => name !== key.name));
      if (why !== undefined) return refuse(why);
      claim();
      stopWaiting();
      waiting = {
        act,
        over,
        key,
        timer: setTimeout(() => {
          waiting = undefined;
          burst = undefined;
          over();
          act();
        }, WORD_GAP_MS),
      };
      return true;
    },
    stopsAtOnce: () => {
      if (justClosedItself() && !stopAsked) {
        stopAsked = true;
        return false;
      }
      selfClosedAt = Number.NEGATIVE_INFINITY;
      return true;
    },
    unheard: (data) => {
      if (key.claimed) return;
      if (isKeyRelease(data) || !(isSend(data) || isTyping(data))) return;
      if (isSend(data)) held("wait", key.name);
      else if (burst === undefined) held("lost", key.name);
      else if (burst.unused.has(key) && !burst.stillSaid?.())
        burst.stillSaid = held("lost", key.name);
    },
    covered: () => {
      covering = true;
    },
    missed: (data) => {
      covering = true;
      if (isKeyRelease(data)) return;
      const send = isSend(data);
      if (!send && !isTyping(data)) return;
      lost = true;
      if (send) return;
      burst = {
        screen: burst ? burst.screen : surface,
        until: performance.now() + BURST_PAUSE_MS,
        unused: burst?.unused ?? new Set(),
        stillSaid: burst?.stillSaid,
      };
    },
    ranPast: (data) => {
      if (isKeyRelease(data) || isSend(data) || !isTyping(data)) return;
      burst = {
        screen: burst ? burst.screen : surface,
        until: performance.now() + BURST_PAUSE_MS,
        unused: burst?.unused ?? new Set(),
        stillSaid: burst?.stillSaid,
      };
    },
    uncovered: () => {
      if (!covering) return false;
      covering = false;
      changed(true);
      const dropped = lost;
      lost = false;
      return dropped;
    },
    alsoSends: (predicate) => {
      sendsToo = predicate;
    },
    alsoActs: (predicate) => {
      acts = predicate;
    },
    onHeld: (listener) => {
      held = listener;
    },
    readyIn: () => {
      const now = performance.now();
      const stale =
        burst !== undefined && burst.screen !== surface ? burst.until - now : 0;
      return Math.max(0, shownAt + READING_MS - now, stale);
    },
  };
}
