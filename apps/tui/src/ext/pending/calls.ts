/**
 * The calls the pending feature makes for an item, kept per connection rather than per layer: an
 * item opened again while its call is on its way shows that call and does not send a second one,
 * and a call that settles after its layer closed still reaches the user.
 */
import type { StoreApi } from "zustand/vanilla";
import type { WireClient } from "../../connection/types";
import { createStore } from "zustand/vanilla";

/** Every field is by item key. */
export interface CallsState {
  /** An item with a call on its way. */
  sending: Readonly<Record<string, true>>;
  ours: Readonly<Record<string, number>>;
  /** How many calls for the item landed; a layer showing the item closes when this grows. */
  landed: Readonly<Record<string, number>>;
  refusals: Readonly<Record<string, string>>;
  receipts: Readonly<Record<string, string>>;
  /** The item's last failure and its number in `failures`, until its next call starts. */
  errors: Readonly<Record<string, { error: unknown; number: number }>>;
  /** How many calls failed on this connection: a layer shows only the failures after it opened. */
  failures: number;
  /** How many layers show the item now. */
  shown: Readonly<Record<string, number>>;
}

const stores = new WeakMap<WireClient, StoreApi<CallsState>>();

export function callsFor(wire: WireClient): StoreApi<CallsState> {
  let store = stores.get(wire);
  if (store === undefined) {
    store = createStore<CallsState>(() => ({
      sending: {},
      ours: {},
      landed: {},
      refusals: {},
      receipts: {},
      errors: {},
      failures: 0,
      shown: {},
    }));
    stores.set(wire, store);
  }
  return store;
}

function without<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): Record<string, T> {
  const { [key]: _gone, ...rest } = record;
  return rest;
}

/** Counts a layer showing the item; returns the count's release. */
export function showItem(store: StoreApi<CallsState>, key: string): () => void {
  const by = (step: number) =>
    store.setState((s) => ({
      shown: { ...s.shown, [key]: (s.shown[key] ?? 0) + step },
    }));
  by(1);
  return () => by(-1);
}

export interface CallRequest {
  wire: WireClient;
  key: string;
  target: string;
  action: string;
  args: unknown;
  since: number | undefined;
  leaves: boolean;
  refusal: (result: unknown) => string | undefined;
  receipt: (result: unknown) => string | undefined;
  /** After the call landed, whether or not a layer shows the item. */
  onLanded: (result: unknown) => void;
  /**
   * After the call failed. `shown` says whether a layer shows the item, to tell the user there
   * when none does.
   */
  onFailed: (error: unknown, shown: boolean) => void;
}

function recordFailure(
  store: StoreApi<CallsState>,
  key: string,
  error: unknown,
): void {
  store.setState((s) => ({
    sending: without(s.sending, key),
    errors: { ...s.errors, [key]: { error, number: s.failures + 1 } },
    failures: s.failures + 1,
  }));
}

export function startAsk(
  request: Pick<CallRequest, "wire" | "key" | "target" | "action" | "args">,
  answered: (result: unknown) => void,
): void {
  const { wire, key } = request;
  const store = callsFor(wire);
  if (store.getState().sending[key]) return;
  store.setState((s) => ({
    sending: { ...s.sending, [key]: true },
    errors: without(s.errors, key),
  }));
  wire.call(request.target, request.action, request.args).then(
    (result) => {
      store.setState((s) => ({ sending: without(s.sending, key) }));
      answered(result);
    },
    (failure: unknown) => {
      recordFailure(store, key, failure);
      answered(undefined);
    },
  );
}

/** Starts the item's call unless one is on its way already; returns whether it started. */
export function startCall(request: CallRequest): boolean {
  const { wire, key } = request;
  const store = callsFor(wire);
  if (store.getState().sending[key]) return false;
  store.setState((s) => ({
    sending: { ...s.sending, [key]: true },
    errors: without(s.errors, key),
  }));
  wire.call(request.target, request.action, request.args).then(
    (result) => {
      const refused = request.refusal(result);
      const receipt =
        refused === undefined ? request.receipt(result) : undefined;
      store.setState((s) => ({
        sending: without(s.sending, key),
        refusals:
          refused === undefined
            ? without(s.refusals, key)
            : { ...s.refusals, [key]: refused },
        receipts:
          receipt === undefined
            ? without(s.receipts, key)
            : { ...s.receipts, [key]: receipt },
        ours:
          request.leaves && request.since !== undefined
            ? { ...s.ours, [key]: request.since }
            : s.ours,
        landed: { ...s.landed, [key]: (s.landed[key] ?? 0) + 1 },
      }));
      request.onLanded(result);
    },
    (failure: unknown) => {
      recordFailure(store, key, failure);
      request.onFailed(failure, (store.getState().shown[key] ?? 0) > 0);
    },
  );
  return true;
}
