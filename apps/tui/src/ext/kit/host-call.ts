import type { Locale } from "../../config/types";
import { callErrorText } from "./errors";

export interface HostCall {
  busy: boolean;
  error: string | undefined;
  readonly left: boolean;
  leave: () => void;
  setError: (error: string | undefined) => void;
  run: <T>(task: () => Promise<T>, onDone?: (value: T) => void) => boolean;
}

export function createHostCall(
  locale: () => Locale,
  changed: () => void,
  failedAfterLeave: (error: string) => void,
): HostCall {
  let busy = false;
  let left = false;
  let error: string | undefined;

  const set = (next: { busy?: boolean; error: string | undefined }) => {
    busy = next.busy ?? busy;
    error = next.error;
    changed();
  };

  const run = <T>(task: () => Promise<T>, onDone?: (value: T) => void) => {
    if (busy) return false;
    left = false;
    set({ busy: true, error: undefined });
    let answer: Promise<T>;
    try {
      answer = task();
    } catch (failure) {
      answer = Promise.reject(failure);
    }
    answer.then(
      (value) => {
        set({ busy: false, error });
        onDone?.(value);
      },
      (failure: unknown) => {
        const text = callErrorText(failure, locale());
        set({ busy: false, error: left ? error : text });
        if (left) failedAfterLeave(text);
      },
    );
    return true;
  };

  return {
    get busy() {
      return busy;
    },
    get error() {
      return error;
    },
    get left() {
      return left;
    },
    leave: () => {
      if (busy) left = true;
    },
    setError: (next) => set({ error: next }),
    run,
  };
}
