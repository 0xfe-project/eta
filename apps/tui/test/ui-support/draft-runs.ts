import type { Machine } from "../../src/config/draft-owners";

export function draftRuns() {
  let pid = 700_000;
  const running = new Set<number>();
  let bootedAt = Date.now() - 10 * 60 * 60_000;
  const beside = (): Machine => {
    const own = ++pid;
    running.add(own);
    return {
      pid: own,
      bootedAt: () => bootedAt,
      runs: (asked) => running.has(asked),
    };
  };
  return {
    beside,
    bootedAgo: (ms: number) => {
      bootedAt = Date.now() - ms;
    },
    next: (): Machine => {
      running.clear();
      return beside();
    },
    end: (machine: Machine) => {
      running.delete(machine.pid);
    },
  };
}

export type DraftRuns = ReturnType<typeof draftRuns>;
