import type { TUI } from "@earendil-works/pi-tui";
import type { Driven, Failure } from "./guard-world";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decisionGuard } from "../../src/ui/decision-guard";
import { NOTICE_MS, play } from "./guard-world";

const SEED = 20_261_222;
const ROUNDS = 600;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["performance", "setTimeout", "clearTimeout"],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

function driven(): Driven & {
  heard: (listener: (why: string) => void) => void;
} {
  let listen: (data: string) => unknown = () => undefined;
  const tui = {
    addInputListener: (listener: (data: string) => unknown) => {
      listen = listener;
      return () => {};
    },
  } as unknown as TUI;
  const guard = decisionGuard(tui);
  let notices = 0;
  let listener: (why: string) => void = () => {};
  guard.onHeld((why) => {
    notices += 1;
    listener(why);
    const at = performance.now();
    return () => performance.now() - at < NOTICE_MS;
  });
  return {
    key: (data) => listen(data) !== undefined,
    openedLayer: guard.layered,
    stepped: guard.stepped,
    replaced: guard.replaced,
    appeared: guard.appeared,
    navigated: guard.navigated,
    claim: guard.claim,
    unheard: guard.unheard,
    covered: guard.covered,
    missed: guard.missed,
    uncovered: guard.uncovered,
    decides: guard.takes,
    decidesByLetter: (act) => guard.takesLetter(act, () => {}),
    notices: () => notices,
    heard: (next) => {
      listener = next;
    },
  };
}

async function rounds(onlyOwnChanges: boolean) {
  const failures: Failure[] = [];
  for (let round = 0; round < ROUNDS; round += 1)
    failures.push(...(await play(SEED, round, driven, onlyOwnChanges)));
  const rules = new Map<string, Failure>();
  for (const failure of failures)
    if (!rules.has(failure.rule)) rules.set(failure.rule, failure);
  return [...rules.values()];
}

describe("y and n", () => {
  it("answer every press half a second apart, but the one on an item just shown", async () => {
    const d = driven();
    let answered = 0;
    for (let press = 0; press < 5; press += 1) {
      await vi.advanceTimersByTimeAsync(500);
      d.key("y");
      await Promise.resolve();
      d.decidesByLetter(() => {
        answered += 1;
        d.replaced();
      });
    }
    await vi.advanceTimersByTimeAsync(500);
    expect(answered).toBe(3);
  });
});

describe("a key held back while the user is still typing", () => {
  it("does not put off the next press: Enter every 700 ms gets through", async () => {
    const d = driven();
    await vi.advanceTimersByTimeAsync(2_000);
    d.key("a");
    await Promise.resolve();
    d.replaced();
    const got: boolean[] = [];
    for (let press = 0; press < 3; press += 1) {
      await vi.advanceTimersByTimeAsync(700);
      got.push(!d.key("\r"));
      await Promise.resolve();
    }
    expect(got).toEqual([false, true, true]);
  });
});

describe("enter pressed again and again", () => {
  it("says to pause, and gets through once the user has", async () => {
    const d = driven();
    const said: string[] = [];
    d.heard((why) => said.push(why));
    await vi.advanceTimersByTimeAsync(2_000);
    d.replaced();
    await Promise.resolve();
    for (let press = 0; press < 8; press += 1) {
      await vi.advanceTimersByTimeAsync(250);
      if (!d.key("\r")) d.decides();
      await Promise.resolve();
    }
    expect(said.at(-1)).toBe("wait");
    expect(said.slice(-5)).toEqual(Array.from({ length: 5 }).fill("wait"));
    await vi.advanceTimersByTimeAsync(400);
    expect(d.key("\r")).toBe(false);
    expect(d.decides()).toBe(true);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(200);
    expect(d.key("\r")).toBe(false);
    expect(d.decides()).toBe(false);
    expect(said.at(-1)).toBe("wait");
  });
});

describe("a key the screen used", () => {
  it("is not also said to be unheard", async () => {
    const d = driven();
    const said: string[] = [];
    d.heard((why) => said.push(why));
    await vi.advanceTimersByTimeAsync(2_000);
    d.key("\r");
    expect(d.decides()).toBe(true);
    d.unheard("\r");
    d.key("a");
    d.claim();
    d.unheard("a");
    expect(said).toEqual([]);
  });
});

describe("typing on long after the notice has gone", () => {
  it("is said again", async () => {
    const d = driven();
    const said: string[] = [];
    d.heard((why) => said.push(why));
    await vi.advanceTimersByTimeAsync(2_000);
    d.replaced();
    await Promise.resolve();
    for (let letter = 0; letter < 120; letter += 1) {
      await vi.advanceTimersByTimeAsync(100);
      d.key("a");
      await Promise.resolve();
    }
    expect(said).toEqual(["lost", "lost"]);
  });
});

describe("a sending key held down after being dropped", () => {
  it("does not get through once the screen could be read", async () => {
    const d = driven();
    await vi.advanceTimersByTimeAsync(2_000);
    d.replaced();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(500);
    expect(d.key("\r")).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(d.key("\r")).toBe(true);
  });
});

describe("a run of keys acts only on the screen it started on", () => {
  it("holds whatever the host, the network and the user do", async () => {
    expect(await rounds(false)).toEqual([]);
  });

  it("loses nothing when only the user changes screens", async () => {
    expect(await rounds(true)).toEqual([]);
  });
});
