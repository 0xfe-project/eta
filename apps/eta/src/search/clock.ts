export interface Clock {
  now: () => number;
  schedule: (run: () => void, ms: number) => () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  schedule(run, ms) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};
