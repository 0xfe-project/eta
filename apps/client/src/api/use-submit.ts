import type { DefaultError, MutationOptions } from "tanstack-query-nsh";
import type { ErrorPolicy, EtaMutationMeta } from "./eta-query";
import type { ApiTransport } from "./transport";
import { TRPCClientError } from "@trpc/client";
import { batch, signal, untracked } from "nsh";
import { useQueryClientAccessor } from "tanstack-query-nsh";
import { useHost } from "../services/host";
import { createTransport } from "./transport";

function createInFlight() {
  const entries = signal<readonly { key: unknown }[]>([]);
  return {
    has: (key?: unknown) =>
      entries().some((entry) => key === undefined || entry.key === key),
    add(key: unknown) {
      const entry = { key };
      entries.update((all) => [...all, entry]);
      return () => entries.update((all) => all.filter((one) => one !== entry));
    },
  };
}

/** Admits one submit at a time, or with a `key` one per key, across every `useSubmit` given it. */
export interface SubmitLock {
  pending: () => boolean;
  /** Returns the release, or nothing when the slot is taken. */
  acquire: (key?: unknown) => (() => void) | undefined;
}

export function createSubmitLock(): SubmitLock {
  const held = createInFlight();
  return {
    pending: () => held.has(),
    acquire: (key) =>
      untracked(() => (held.has(key) ? undefined : held.add(key))),
  };
}

interface SubmitHandlers<TData> {
  onSuccess?: (data: TData) => void;
  onError?: (error: unknown) => void;
  onSettled?: () => void;
}

export interface Submit<TData, TVariables, TKey extends PropertyKey> {
  /**
   * Resolves `true` on success, `false` when the submit failed or the lock turned it away. A run
   * turned away calls no handler. An accepted one calls its handlers even after the component is
   * gone, `onSettled` last.
   */
  run: (vars: TVariables, handlers?: SubmitHandlers<TData>) => Promise<boolean>;
  pending: (key?: TKey) => boolean;
  error: () => unknown;
  clearError: () => void;
}

export type SubmitOptions<TVariables, TKey extends PropertyKey> = {
  errorPolicy: ErrorPolicy;
} & (
  | { lock?: "one" | SubmitLock; key?: (vars: TVariables) => TKey }
  | { lock: "open"; key?: never }
  | { lock: "each"; key: (vars: TVariables) => TKey }
);

/** The object `host.call` threw, from inside the tRPC error around it. */
export function thrownBy(problem: unknown): unknown {
  return problem instanceof TRPCClientError && problem.cause
    ? problem.cause
    : problem;
}

/**
 * Runs a mutation from a user action over `/ws`, with a lock taken in the same tick as the call.
 */
export function useSubmit<
  TData,
  TVariables,
  TOnMutateResult,
  TKey extends PropertyKey = never,
>(
  factory: (
    transport: ApiTransport,
  ) => MutationOptions<TData, DefaultError, TVariables, TOnMutateResult>,
  options: SubmitOptions<TVariables, TKey>,
): Submit<TData, TVariables, TKey> {
  const transport = createTransport(useHost(), { preferWs: true });
  const lock =
    typeof options.lock === "object" ? options.lock : createSubmitLock();
  const own = createInFlight();
  const failure = signal<unknown>(undefined);
  const client = useQueryClientAccessor();

  async function send(vars: TVariables): Promise<TData> {
    const current = untracked(client);
    const cache = current.getMutationCache();
    const mutation = untracked(() => {
      const built = factory(transport);
      return cache.build(current, {
        ...built,
        gcTime: Infinity,
        meta: {
          ...built.meta,
          ...({
            errorPolicy: options.errorPolicy,
            wireBound: true,
          } satisfies EtaMutationMeta),
        },
      });
    });
    try {
      return await mutation.execute(vars);
    } finally {
      cache.remove(mutation);
    }
  }

  async function submit(
    vars: TVariables,
    handlers?: SubmitHandlers<TData>,
  ): Promise<boolean> {
    const key = options.key?.(vars);
    const release =
      options.lock === "open"
        ? () => {}
        : lock.acquire(options.lock === "each" ? key : undefined);
    if (!release) return false;
    const done = own.add(key);
    const settle = () => {
      release();
      done();
    };
    failure.set(undefined);

    let data: TData;
    try {
      data = await send(vars);
    } catch (problem) {
      const error = thrownBy(problem);
      batch(() => {
        failure.set(error);
        settle();
      });
      try {
        handlers?.onError?.(error);
      } finally {
        handlers?.onSettled?.();
      }
      return false;
    }
    batch(settle);
    try {
      handlers?.onSuccess?.(data);
    } finally {
      handlers?.onSettled?.();
    }
    return true;
  }

  return {
    run: submit,
    pending: (key) => own.has(key),
    error: () => failure(),
    clearError: () => failure.set(undefined),
  };
}
