import type {
  DefaultError,
  MutateOptions,
  MutationFunctionContext,
  MutationObserverOptions,
  MutationObserverResult,
  QueryKey,
} from "@tanstack/query-core";
import type { ErrorPolicy } from "./client";
import { MutationObserver } from "@tanstack/query-core";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { useQueryClient } from "./client";

export interface EtaMutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
> extends MutationObserverOptions<TData, TError, TVariables, TContext> {
  /** Query keys invalidated automatically on success. */
  invalidates?:
    | readonly QueryKey[]
    | ((data: TData, variables: TVariables) => readonly QueryKey[]);
  /** Optional live-row optimistic patch applied through `host.optimistic`. */
  optimisticRow?: (
    variables: TVariables,
  ) => { id: string; fields: Record<string, unknown> } | undefined;
  errorPolicy?: ErrorPolicy;
}

/**
 * Reactive write-operation hook enforcing `retry: false` and `networkMode: "always"`
 * so offline writes fail immediately and roll back instead of queuing silently.
 */
export function useMutation<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TContext = unknown,
>(options: () => EtaMutationOptions<TData, TError, TVariables, TContext>) {
  const host = useHost();
  const getClient = useQueryClient();

  function buildOptions(
    raw: EtaMutationOptions<TData, TError, TVariables, TContext>,
    client: ReturnType<typeof getClient>,
  ): MutationObserverOptions<TData, TError, TVariables, TContext> {
    const baseFn = raw.mutationFn;
    return {
      ...raw,
      // Safety rule: mutations must never auto-retry or queue across reconnects.
      retry: false,
      networkMode: "always",
      meta: { ...raw.meta, errorPolicy: raw.errorPolicy ?? "global" },
      mutationFn: baseFn
        ? async (variables: TVariables, ctx: MutationFunctionContext) => {
            const patch = raw.optimisticRow?.(variables);
            if (!patch) return baseFn(variables, ctx);
            return host.optimistic(patch.id, patch.fields, () =>
              baseFn(variables, ctx),
            );
          }
        : undefined,
      onSuccess: async (
        data: TData,
        variables: TVariables,
        onMutateResult: TContext,
        ctx: MutationFunctionContext,
      ) => {
        await raw.onSuccess?.(data, variables, onMutateResult, ctx);
        const keys =
          typeof raw.invalidates === "function"
            ? raw.invalidates(data, variables)
            : raw.invalidates;
        if (keys?.length) {
          await Promise.all(
            keys.map((queryKey) => client.invalidateQueries({ queryKey })),
          );
        }
      },
    };
  }

  let lastClient = untracked(getClient);
  let observer = new MutationObserver<TData, TError, TVariables, TContext>(
    lastClient,
    buildOptions(untracked(options), lastClient),
  );
  const snapshot = signal<
    MutationObserverResult<TData, TError, TVariables, TContext>
  >(observer.getCurrentResult());
  let unsub: (() => void) | undefined;

  effect(() => {
    const client = getClient();
    const resolved = buildOptions(options(), client);
    if (client !== lastClient) {
      unsub?.();
      lastClient = client;
      observer = new MutationObserver(client, resolved);
      unsub = observer.subscribe((next) => snapshot.set(next));
      snapshot.set(observer.getCurrentResult());
      return;
    }
    if (!unsub) {
      unsub = observer.subscribe((next) => snapshot.set(next));
    }
    observer.setOptions(resolved);
  });

  cleanup(() => unsub?.());

  return {
    mutate: (
      variables: TVariables,
      opts?: MutateOptions<TData, TError, TVariables, TContext>,
    ) => {
      void observer.mutate(variables, opts).catch(() => {});
    },
    mutateAsync: (
      variables: TVariables,
      opts?: MutateOptions<TData, TError, TVariables, TContext>,
    ) => observer.mutate(variables, opts),
    reset: () => observer.reset(),
    status: computed(() => snapshot().status),
    isPending: computed(() => snapshot().isPending),
    isError: computed(() => snapshot().isError),
    isSuccess: computed(() => snapshot().isSuccess),
    data: computed(() => snapshot().data),
    error: computed(() => snapshot().error),
    errorText: computed(() =>
      snapshot().error ? problemText(snapshot().error) : "",
    ),
  };
}
